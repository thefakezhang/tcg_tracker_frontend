// Suruga-ya shops: more cards at this shop (backend #3642, migration 000746).
//
// Suruga-ya's marketplace is about 90 separate shops, each with its own
// shipping, so a one-card order from a shop that charges ¥980 to post it is not
// worth placing. The backend keeps every copy the nightly offer pass reads,
// grouped by shop and valued against the Card Browser's own exits; this module
// is the pure half of the view that fills an order at one shop: the per-copy
// net, the worth-buying test, the shipping a shop charges to a prefecture, and
// the running order total. Docs: docs/surugaya_shops.md.

import { readLocalStorage, writeLocalStorage } from "@/lib/local-storage";
import { parseSurugayaShopParam } from "./url-params";

/** The bases the backend values a copy on (surugaya_store_copies.value_basis). */
export const VALUE_BASES = ["near_mint", "rank_c", "skipped", "no_exit"] as const;
export type ValueBasis = (typeof VALUE_BASES)[number];

/** Defaults the backend's RPCs also use: a 3% agent fee and the 30% / $2 bar. */
export const DEFAULT_AGENT_FEE_PCT = 3;
export const DEFAULT_MIN_ROI_PCT = 30;
export const DEFAULT_MIN_NET_USD = 2;

/** Suruga-ya's own online stock is filed as this shop code. */
export const ONLINE_SHOP = "online";

/** A shop code from a link or the URL: digits, or `online`; anything else is null. */
export const parseShopCode = parseSurugayaShopParam;

// --- shipping ----------------------------------------------------------------

/**
 * A shop's shipping table as the evening stores job stores it
 * (surugaya_stores.shipping, backend docs/surugaya_store_orders.md):
 * - flat: one fee to anywhere (Suruga-ya's 全国一律);
 * - prefecture: one fee per prefecture, keyed by the prefecture's Japanese name;
 * - tiered: a fee by order subtotal (Suruga-ya's own online shop);
 * - unset: the shop has set no shipping.
 * `postcode_overrides` says the shop also charges by postcode, which this does
 * not model, so a quote from it is marked approximate.
 */
export interface ShopShipping {
  basis: "flat" | "prefecture" | "tiered" | "unset";
  fee_jpy?: number;
  prefecture_fees?: Record<string, number>;
  tiers?: { below_jpy: number | null; fee_jpy: number }[];
  postcode_overrides?: boolean;
  extra_fees?: { label: string; below_jpy: number | null; fee_jpy: number }[];
}

/** A shop's free-shipping campaign: free from a subtotal, between two dates. */
export interface ShopCampaign {
  text: string;
  free_from_jpy: number | null;
  starts_on: string | null;
  ends_on: string | null;
}

const isFee = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isBelow = (v: unknown): v is number | null => v === null || isFee(v);
const isDay = (v: unknown): v is string | null => v === null || (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v));

/** Parses the stored shipping fail closed: a shape this does not know is no shipping. */
export function parseShipping(raw: unknown): ShopShipping | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const extra = r.extra_fees;
  let extra_fees: ShopShipping["extra_fees"];
  if (extra !== undefined) {
    if (!Array.isArray(extra)) return null;
    extra_fees = [];
    for (const e of extra) {
      const x = e as Record<string, unknown> | null;
      if (!x || typeof x.label !== "string" || !isBelow(x.below_jpy) || !isFee(x.fee_jpy)) return null;
      extra_fees.push({ label: x.label, below_jpy: x.below_jpy, fee_jpy: x.fee_jpy });
    }
  }
  const postcode_overrides = r.postcode_overrides === true;
  switch (r.basis) {
    case "unset":
      return { basis: "unset" };
    case "flat":
      return isFee(r.fee_jpy) ? { basis: "flat", fee_jpy: r.fee_jpy, postcode_overrides, extra_fees } : null;
    case "prefecture": {
      const fees = r.prefecture_fees;
      if (!fees || typeof fees !== "object" || Array.isArray(fees)) return null;
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(fees)) {
        if (!isFee(v)) return null;
        out[k] = v;
      }
      if (Object.keys(out).length === 0) return null;
      return { basis: "prefecture", prefecture_fees: out, postcode_overrides, extra_fees };
    }
    case "tiered": {
      const tiers = r.tiers;
      if (!Array.isArray(tiers) || tiers.length === 0) return null;
      const out: { below_jpy: number | null; fee_jpy: number }[] = [];
      for (const t of tiers) {
        const x = t as Record<string, unknown> | null;
        if (!x || !isBelow(x.below_jpy) || !isFee(x.fee_jpy)) return null;
        out.push({ below_jpy: x.below_jpy, fee_jpy: x.fee_jpy });
      }
      return { basis: "tiered", tiers: out, postcode_overrides, extra_fees };
    }
    default:
      return null;
  }
}

/** Parses the stored campaigns, keeping only the entries this can read. */
export function parseCampaigns(raw: unknown): ShopCampaign[] {
  if (!Array.isArray(raw)) return [];
  const out: ShopCampaign[] = [];
  for (const c of raw) {
    const x = c as Record<string, unknown> | null;
    if (!x || typeof x.text !== "string") continue;
    const free = x.free_from_jpy ?? null;
    const starts = x.starts_on ?? null;
    const ends = x.ends_on ?? null;
    if (!isBelow(free) || !isDay(starts) || !isDay(ends)) continue;
    out.push({ text: x.text, free_from_jpy: free, starts_on: starts, ends_on: ends });
  }
  return out;
}

/** Whether a campaign runs on a day (YYYY-MM-DD, Tokyo), both ends inclusive. */
export function campaignRunsOn(c: ShopCampaign, day: string): boolean {
  return (c.starts_on === null || c.starts_on <= day) && (c.ends_on === null || day <= c.ends_on);
}

/** Today in Tokyo, which is the calendar Suruga-ya's campaign dates are in. */
export function tokyoDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export type ShippingQuote =
  /** The fee is known. `source` says where it came from. */
  | { status: "known"; feeJpy: number; source: "typed" | "read"; approximate: boolean; campaign: ShopCampaign | null }
  /** The shop charges by prefecture and none is chosen: the range across them. */
  | { status: "needs_prefecture"; minJpy: number; maxJpy: number }
  /** The shop has set no shipping, or it has not been read yet. */
  | { status: "unknown" };

/**
 * What a shop charges to post an order of `subtotalJpy` (card prices only) to
 * `prefecture`. A fee the operator typed wins over a read one; a campaign whose
 * threshold the subtotal reaches makes the postage free, the shop's other fees
 * still apply.
 */
export function quoteShipping(args: {
  shipping: ShopShipping | null;
  campaigns: readonly ShopCampaign[];
  prefecture: string | null;
  subtotalJpy: number;
  typedJpy: number | null;
  day: string;
}): ShippingQuote {
  const { shipping, campaigns, prefecture, subtotalJpy, typedJpy, day } = args;
  if (typedJpy !== null) return { status: "known", feeJpy: typedJpy, source: "typed", approximate: false, campaign: null };
  if (!shipping || shipping.basis === "unset") return { status: "unknown" };
  let postage: number | null = null;
  if (shipping.basis === "flat") postage = shipping.fee_jpy ?? null;
  else if (shipping.basis === "tiered") {
    const tier = (shipping.tiers ?? []).find((t) => t.below_jpy === null || subtotalJpy < t.below_jpy);
    postage = tier ? tier.fee_jpy : null;
  } else {
    const fees = shipping.prefecture_fees ?? {};
    if (!prefecture) {
      const all = Object.values(fees);
      return { status: "needs_prefecture", minJpy: Math.min(...all), maxJpy: Math.max(...all) };
    }
    postage = fees[prefecture] ?? null;
  }
  if (postage === null) return { status: "unknown" };
  const campaign = campaigns.find(
    (c) => c.free_from_jpy !== null && subtotalJpy >= c.free_from_jpy && campaignRunsOn(c, day),
  ) ?? null;
  if (campaign) postage = 0;
  const extra = (shipping.extra_fees ?? [])
    .filter((e) => e.below_jpy === null || subtotalJpy < e.below_jpy)
    .reduce((sum, e) => sum + e.fee_jpy, 0);
  return {
    status: "known",
    feeJpy: postage + extra,
    source: "read",
    approximate: shipping.postcode_overrides === true,
    campaign,
  };
}

/** The 47 prefectures, keyed by the Japanese name the shipping tables use. */
export const PREFECTURES: readonly { ja: string; en: string }[] = [
  { ja: "北海道", en: "Hokkaido" }, { ja: "青森県", en: "Aomori" }, { ja: "岩手県", en: "Iwate" },
  { ja: "宮城県", en: "Miyagi" }, { ja: "秋田県", en: "Akita" }, { ja: "山形県", en: "Yamagata" },
  { ja: "福島県", en: "Fukushima" }, { ja: "茨城県", en: "Ibaraki" }, { ja: "栃木県", en: "Tochigi" },
  { ja: "群馬県", en: "Gunma" }, { ja: "埼玉県", en: "Saitama" }, { ja: "千葉県", en: "Chiba" },
  { ja: "東京都", en: "Tokyo" }, { ja: "神奈川県", en: "Kanagawa" }, { ja: "新潟県", en: "Niigata" },
  { ja: "富山県", en: "Toyama" }, { ja: "石川県", en: "Ishikawa" }, { ja: "福井県", en: "Fukui" },
  { ja: "山梨県", en: "Yamanashi" }, { ja: "長野県", en: "Nagano" }, { ja: "岐阜県", en: "Gifu" },
  { ja: "静岡県", en: "Shizuoka" }, { ja: "愛知県", en: "Aichi" }, { ja: "三重県", en: "Mie" },
  { ja: "滋賀県", en: "Shiga" }, { ja: "京都府", en: "Kyoto" }, { ja: "大阪府", en: "Osaka" },
  { ja: "兵庫県", en: "Hyogo" }, { ja: "奈良県", en: "Nara" }, { ja: "和歌山県", en: "Wakayama" },
  { ja: "鳥取県", en: "Tottori" }, { ja: "島根県", en: "Shimane" }, { ja: "岡山県", en: "Okayama" },
  { ja: "広島県", en: "Hiroshima" }, { ja: "山口県", en: "Yamaguchi" }, { ja: "徳島県", en: "Tokushima" },
  { ja: "香川県", en: "Kagawa" }, { ja: "愛媛県", en: "Ehime" }, { ja: "高知県", en: "Kochi" },
  { ja: "福岡県", en: "Fukuoka" }, { ja: "佐賀県", en: "Saga" }, { ja: "長崎県", en: "Nagasaki" },
  { ja: "熊本県", en: "Kumamoto" }, { ja: "大分県", en: "Oita" }, { ja: "宮崎県", en: "Miyazaki" },
  { ja: "鹿児島県", en: "Kagoshima" }, { ja: "沖縄県", en: "Okinawa" },
];

const PREFECTURE_NAMES = new Set(PREFECTURES.map((p) => p.ja));

// --- rows ----------------------------------------------------------------------

/** One shop in the list (RPC surugaya_store_summaries). */
export interface ShopSummary {
  store_code: string;
  store_name: string;
  worth_cards: number;
  worth_asks_jpy: number;
  worth_net_usd: number;
  copies_read: number;
  newest_observed_at: string | null;
  shipping: ShopShipping | null;
  shipping_read_at: string | null;
  campaigns: ShopCampaign[];
  listing_read_at: string | null;
  read_request_state: "pending" | "reading" | "done" | "failed" | null;
  read_requested_at: string | null;
}

/** One copy at a shop (RPC surugaya_store_offers). */
export interface ShopOffer {
  product_id: string;
  branch_number: string;
  source: "offer_pass" | "store_read";
  card_id: number | null;
  card_name: string | null;
  regional_name: string | null;
  set_code: string | null;
  card_number: string | null;
  image_url: string | null;
  price_jpy: number;
  price_usd: number | null;
  stock: number | null;
  condition_code: string;
  condition_text: string;
  listing_url: string;
  observed_at: string;
  value_basis: ValueBasis | null;
  value_usd: number | null;
  exit_location: string | null;
  exit_usd: number | null;
  exit_evidence: string | null;
  exit_sale_count: number | null;
  exit_window_days: number | null;
  exit_thin: boolean | null;
}

/** One shop holding a copy of a card (RPC surugaya_card_stores). */
export interface CardShop {
  store_code: string;
  store_name: string;
  product_id: string;
  price_jpy: number;
  condition_code: string;
  condition_text: string;
  listing_url: string;
  value_usd: number | null;
  price_usd: number | null;
  worth_cards: number;
  worth_net_usd: number;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const READ_STATES = new Set(["pending", "reading", "done", "failed"]);

/** Parses a shop row, or null when a required field is missing. */
export function parseShopSummary(raw: unknown): ShopSummary | null {
  const r = raw as Record<string, unknown> | null;
  if (!r) return null;
  const code = parseShopCode(str(r.store_code));
  const name = str(r.store_name);
  const worthCards = num(r.worth_cards);
  const asks = num(r.worth_asks_jpy);
  const net = num(r.worth_net_usd);
  const read = num(r.copies_read);
  if (!code || name === null || worthCards === null || asks === null || net === null || read === null) return null;
  const state = str(r.read_request_state);
  return {
    store_code: code,
    store_name: name,
    worth_cards: worthCards,
    worth_asks_jpy: asks,
    worth_net_usd: net,
    copies_read: read,
    newest_observed_at: str(r.newest_observed_at),
    shipping: parseShipping(r.shipping),
    shipping_read_at: str(r.shipping_read_at),
    campaigns: parseCampaigns(r.campaigns),
    listing_read_at: str(r.listing_read_at),
    read_request_state: state && READ_STATES.has(state) ? (state as ShopSummary["read_request_state"]) : null,
    read_requested_at: str(r.read_requested_at),
  };
}

/** Parses a copy row, or null when a required field is missing. */
export function parseShopOffer(raw: unknown): ShopOffer | null {
  const r = raw as Record<string, unknown> | null;
  if (!r) return null;
  const product = str(r.product_id);
  const price = num(r.price_jpy);
  const url = str(r.listing_url);
  const source = str(r.source);
  if (!product || price === null || !url || (source !== "offer_pass" && source !== "store_read")) return null;
  const basis = str(r.value_basis);
  return {
    product_id: product,
    branch_number: str(r.branch_number) ?? "",
    source,
    card_id: num(r.card_id),
    card_name: str(r.card_name),
    regional_name: str(r.regional_name),
    set_code: str(r.set_code),
    card_number: str(r.card_number),
    image_url: str(r.image_url),
    price_jpy: price,
    price_usd: num(r.price_usd),
    stock: num(r.stock),
    condition_code: str(r.condition_code) ?? "",
    condition_text: str(r.condition_text) ?? "",
    listing_url: url,
    observed_at: str(r.observed_at) ?? "",
    value_basis: basis && (VALUE_BASES as readonly string[]).includes(basis) ? (basis as ValueBasis) : null,
    value_usd: num(r.value_usd),
    exit_location: str(r.exit_location),
    exit_usd: num(r.exit_usd),
    exit_evidence: str(r.exit_evidence),
    exit_sale_count: num(r.exit_sale_count),
    exit_window_days: num(r.exit_window_days),
    exit_thin: typeof r.exit_thin === "boolean" ? r.exit_thin : null,
  };
}

/** Parses a card's shop row, or null when a required field is missing. */
export function parseCardShop(raw: unknown): CardShop | null {
  const r = raw as Record<string, unknown> | null;
  if (!r) return null;
  const code = parseShopCode(str(r.store_code));
  const name = str(r.store_name);
  const product = str(r.product_id);
  const price = num(r.price_jpy);
  const url = str(r.listing_url);
  if (!code || name === null || !product || price === null || !url) return null;
  return {
    store_code: code,
    store_name: name,
    product_id: product,
    price_jpy: price,
    condition_code: str(r.condition_code) ?? "",
    condition_text: str(r.condition_text) ?? "",
    listing_url: url,
    value_usd: num(r.value_usd),
    price_usd: num(r.price_usd),
    worth_cards: num(r.worth_cards) ?? 0,
    worth_net_usd: num(r.worth_net_usd) ?? 0,
  };
}

// --- the money ---------------------------------------------------------------

/** A copy's key within a shop: one listing, read by one source. */
export function offerKey(o: Pick<ShopOffer, "product_id" | "branch_number" | "source">): string {
  return `${o.product_id}|${o.branch_number}|${o.source}`;
}

/** What a copy costs with the agent's fee, in dollars, or null when unpriced. */
export function costUsd(o: Pick<ShopOffer, "price_usd">, feePct: number): number | null {
  return o.price_usd === null ? null : o.price_usd * (1 + feePct / 100);
}

/** A copy's net after its price and the agent's fee, before shipping. */
export function netUsd(o: Pick<ShopOffer, "price_usd" | "value_usd">, feePct: number): number | null {
  const cost = costUsd(o, feePct);
  return cost === null || o.value_usd === null ? null : o.value_usd - cost;
}

/** A copy's return on its cost, as a percent, before shipping. */
export function roiPct(o: Pick<ShopOffer, "price_usd" | "value_usd">, feePct: number): number | null {
  const cost = costUsd(o, feePct);
  const net = netUsd(o, feePct);
  return cost === null || net === null || cost <= 0 ? null : (net / cost) * 100;
}

export interface Bar {
  feePct: number;
  minRoiPct: number;
  minNetUsd: number;
}

/** The backend's worth-buying test, applied to one copy (surugaya_store_summaries). */
export function isWorthBuying(o: ShopOffer, bar: Bar): boolean {
  if (o.value_basis !== "near_mint" && o.value_basis !== "rank_c") return false;
  const net = netUsd(o, bar.feePct);
  const roi = roiPct(o, bar.feePct);
  return net !== null && roi !== null && net >= bar.minNetUsd && roi >= bar.minRoiPct;
}

/** Yen to dollars at the rate the copies were valued at, or null with no priced copy. */
export function impliedJpyRate(offers: readonly Pick<ShopOffer, "price_jpy" | "price_usd">[]): number | null {
  const priced = offers.find((o) => o.price_usd !== null && o.price_jpy > 0);
  return priced ? priced.price_usd! / priced.price_jpy : null;
}

export interface Basket {
  count: number;
  itemsJpy: number;
  feeJpy: number;
  /** Null when the shipping is not known. */
  shippingJpy: number | null;
  /** Items, fee and shipping; null when the shipping is not known. */
  totalJpy: number | null;
  valueUsd: number;
  /** The copies in the basket with no value (no exit, or skipped). */
  unvalued: number;
  /** Total in dollars, and value less total; null when either is unknown. */
  totalUsd: number | null;
  netUsd: number | null;
  roiPct: number | null;
}

/**
 * The running order: the copies chosen, the agent's fee on their prices (the
 * fee is never charged on shipping), the shop's shipping and what the order
 * is worth after all three.
 */
export function basketTotals(args: {
  chosen: readonly ShopOffer[];
  feePct: number;
  shippingJpy: number | null;
  jpyToUsd: number | null;
}): Basket {
  const { chosen, feePct, shippingJpy, jpyToUsd } = args;
  const itemsJpy = chosen.reduce((s, o) => s + o.price_jpy, 0);
  const feeJpy = Math.round((itemsJpy * feePct) / 100);
  const totalJpy = shippingJpy === null ? null : itemsJpy + feeJpy + shippingJpy;
  const valueUsd = chosen.reduce((s, o) => s + (o.value_usd ?? 0), 0);
  const unvalued = chosen.filter((o) => o.value_usd === null).length;
  const totalUsd = totalJpy === null || jpyToUsd === null ? null : totalJpy * jpyToUsd;
  const net = totalUsd === null ? null : valueUsd - totalUsd;
  return {
    count: chosen.length,
    itemsJpy,
    feeJpy,
    shippingJpy,
    totalJpy,
    valueUsd,
    unvalued,
    totalUsd,
    netUsd: net,
    roiPct: net === null || !totalUsd ? null : (net / totalUsd) * 100,
  };
}

// --- remembered settings ---------------------------------------------------------

const SETTINGS_KEY = "surugayaShops.settings";
const typedShippingKey = (shop: string) => `surugayaShops.shipping.${shop}`;
const basketKey = (shop: string) => `surugayaShops.basket.${shop}`;

export interface ShopSettings extends Bar {
  /** The destination prefecture's Japanese name; kept in this browser only. */
  prefecture: string | null;
}

export const DEFAULT_SETTINGS: ShopSettings = {
  feePct: DEFAULT_AGENT_FEE_PCT,
  minRoiPct: DEFAULT_MIN_ROI_PCT,
  minNetUsd: DEFAULT_MIN_NET_USD,
  prefecture: null,
};

const inRange = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;

export function readSettings(): ShopSettings {
  try {
    const raw = JSON.parse(readLocalStorage(SETTINGS_KEY) ?? "null") as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object") return DEFAULT_SETTINGS;
    return {
      feePct: inRange(raw.feePct, 0, 50) ? raw.feePct : DEFAULT_SETTINGS.feePct,
      minRoiPct: inRange(raw.minRoiPct, 0, 1000) ? raw.minRoiPct : DEFAULT_SETTINGS.minRoiPct,
      minNetUsd: inRange(raw.minNetUsd, 0, 10000) ? raw.minNetUsd : DEFAULT_SETTINGS.minNetUsd,
      prefecture: typeof raw.prefecture === "string" && PREFECTURE_NAMES.has(raw.prefecture) ? raw.prefecture : null,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function writeSettings(s: ShopSettings): void {
  writeLocalStorage(SETTINGS_KEY, JSON.stringify(s));
}

/** The shipping the operator typed for a shop, in yen. */
export function readTypedShipping(shop: string): number | null {
  const raw = readLocalStorage(typedShippingKey(shop));
  if (raw === null || raw === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 100000 ? n : null;
}

export function writeTypedShipping(shop: string, yen: number | null): void {
  writeLocalStorage(typedShippingKey(shop), yen === null ? null : String(yen));
}

/** The copies ticked at a shop, by offerKey. */
export function readBasket(shop: string): Set<string> {
  try {
    const raw = JSON.parse(readLocalStorage(basketKey(shop)) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

export function writeBasket(shop: string, keys: ReadonlySet<string>): void {
  writeLocalStorage(basketKey(shop), keys.size === 0 ? null : JSON.stringify([...keys]));
}

/** A Suruga-ya link made absolute, or null when it is not a Suruga-ya path. */
export function surugayaUrl(path: string): string | null {
  if (/^https:\/\/www\.suruga-ya\.jp\//.test(path)) return path;
  return path.startsWith("/") ? `https://www.suruga-ya.jp${path}` : null;
}

/** A shop's page on Suruga-ya; the online shop has none. */
export function shopUrl(code: string): string | null {
  return code === ONLINE_SHOP ? null : `https://www.suruga-ya.jp/shop/${code}`;
}

/** The shop view's own link, for opening a shop from elsewhere. */
export function shopViewHref(code: string): string {
  return `/dashboard?view=surugaya-shops&shop=${encodeURIComponent(code)}`;
}
