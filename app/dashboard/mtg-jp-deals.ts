// Shaping for the Japan shop deals view (backend #3200, migration 000711).
//
// The backend job build-mtg-jp-deals writes one build twice a day: Near Mint
// asks at the twelve Japanese MTG shops we read that clear a US exit, under
// the rules the operator bought from on Trip 6 (backend
// docs/mtg_jp_shop_deals.md). Every number here is the backend's; this module
// only filters, sorts and labels.

export type JpDealAnchorSource =
  | "tcgplayer_sold"
  | "tcgplayer_sold_exclusive"
  | "ebay_sold_130point"
  | "manapool_sold";

// One row of mtg_jp_shop_deals_current_v. numeric columns arrive from
// PostgREST as JSON numbers.
export interface JpDealRow {
  build_id: number;
  built_at: string;
  card_id: number;
  name: string;
  set_code: string;
  card_number: string;
  language: string;
  is_foil: boolean;
  foil_type: string | null;
  art_type: string | null;
  misc_info: string | null;
  location_id: number;
  shop: string;
  condition_id: number;
  condition_code: string;
  listing_url: string | null;
  price_jpy: number;
  ask_usd: number;
  ask_observed_at: string;
  available_quantity: number | null;
  anchor_usd: number;
  anchor_source: JpDealAnchorSource;
  anchor_window_days: number | null;
  anchor_last_sale: string | null;
  net_usd: number;
  profit_usd: number;
  copies: number;
  copy_cap: number;
  sales_60d: number | null;
  sell_through_60d: number | null;
  japan_exclusive: boolean;
  first_seen_at: string;
  // When the ask was re-checked on the shop's product page (backend #3201,
  // migration 000712), null when it is the nightly crawl's.
  rechecked_at: string | null;
}

export const JP_DEAL_COLS = [
  "build_id", "built_at", "card_id", "name", "set_code", "card_number", "language", "is_foil",
  "foil_type", "art_type", "misc_info", "location_id", "shop", "condition_id", "condition_code",
  "listing_url", "price_jpy", "ask_usd", "ask_observed_at", "available_quantity", "anchor_usd",
  "anchor_source", "anchor_window_days", "anchor_last_sale", "net_usd", "profit_usd", "copies",
  "copy_cap", "sales_60d", "sell_through_60d", "japan_exclusive", "first_seen_at", "rechecked_at",
].join(",");

// One row of mtg_jp_shop_deal_builds.
export interface JpDealBuildRow {
  build_id: number;
  built_at: string;
  rules_version: string;
  fx_jpy_usd: number;
  lines: number;
  copies: number;
  cost_jpy: number;
  profit_usd: number;
  shop_oldest_read: Record<string, string>;
  counts: Record<string, number>;
}

export const JP_DEAL_BUILD_COLS =
  "build_id,built_at,rules_version,fx_jpy_usd,lines,copies,cost_jpy,profit_usd,shop_oldest_read,counts";

// A line is "new" when it first appeared within this window before the build:
// the list is rebuilt twice a day, so a day covers both builds since the last
// look.
export const NEW_WINDOW_HOURS = 24;

// A shop's part of the list is stale when its oldest line was read this long
// before the build. Suruga-ya reads a tenth of its catalogue a night and
// Hareruya reads each language every other night, so they cross it routinely
// (backend #3201 re-checks them).
export const STALE_READ_HOURS = 36;

// The build itself is stale past this: the job runs every 12 hours or so.
export const STALE_BUILD_HOURS = 30;

const HOUR_MS = 3_600_000;

function hoursBetween(earlier: string, later: string): number {
  return (Date.parse(later) - Date.parse(earlier)) / HOUR_MS;
}

export function isNewDeal(row: Pick<JpDealRow, "first_seen_at" | "built_at">): boolean {
  return hoursBetween(row.first_seen_at, row.built_at) < NEW_WINDOW_HOURS;
}

export function isStaleRead(readAt: string | null | undefined, builtAt: string): boolean {
  return !!readAt && hoursBetween(readAt, builtAt) > STALE_READ_HOURS;
}

export function isStaleBuild(builtAt: string, now: number = Date.now()): boolean {
  return (now - Date.parse(builtAt)) / HOUR_MS > STALE_BUILD_HOURS;
}

export type JpDealSort = "profit" | "total" | "newest" | "ask";

export interface JpDealFilter {
  shop: string | null;
  search: string;
  newOnly: boolean;
  sort: JpDealSort;
}

export function filterDeals(rows: readonly JpDealRow[], f: JpDealFilter): JpDealRow[] {
  const q = f.search.trim().toLowerCase();
  const kept = rows.filter((r) => {
    if (f.shop && r.shop !== f.shop) return false;
    if (f.newOnly && !isNewDeal(r)) return false;
    if (q) {
      const hay = `${r.name} ${r.set_code} ${r.card_number}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const byProfit = (a: JpDealRow, b: JpDealRow) => b.profit_usd - a.profit_usd;
  const tie = (a: JpDealRow, b: JpDealRow) =>
    a.card_id - b.card_id || a.location_id - b.location_id || a.condition_id - b.condition_id;
  const order: Record<JpDealSort, (a: JpDealRow, b: JpDealRow) => number> = {
    profit: (a, b) => byProfit(a, b) || tie(a, b),
    total: (a, b) => b.profit_usd * b.copies - a.profit_usd * a.copies || byProfit(a, b) || tie(a, b),
    newest: (a, b) => Date.parse(b.first_seen_at) - Date.parse(a.first_seen_at) || byProfit(a, b) || tie(a, b),
    ask: (a, b) => a.price_jpy - b.price_jpy || byProfit(a, b) || tie(a, b),
  };
  return kept.sort(order[f.sort]);
}

export interface JpDealShop {
  shop: string;
  lines: number;
  oldestRead: string | null;
  stale: boolean;
}

// Each shop on the list, with its line count and its oldest read from the
// build row, most lines first.
export function shopSummaries(rows: readonly JpDealRow[], build: Pick<JpDealBuildRow, "built_at" | "shop_oldest_read"> | null): JpDealShop[] {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.shop, (counts.get(r.shop) ?? 0) + 1);
  return [...counts.entries()]
    .map(([shop, lines]) => {
      const oldestRead = build?.shop_oldest_read?.[shop] ?? null;
      return { shop, lines, oldestRead, stale: !!build && isStaleRead(oldestRead, build.built_at) };
    })
    .sort((a, b) => b.lines - a.lines || a.shop.localeCompare(b.shop));
}

// The printing words the language and foil badges do not already say: full
// art and the catalog's misc word. "UNKNOWN" is the catalog's null.
export function variantWords(row: Pick<JpDealRow, "art_type" | "misc_info">): string[] {
  const words: string[] = [];
  if (row.art_type === "FULL_ART") words.push("full art");
  const misc = row.misc_info?.trim();
  if (misc && misc !== "UNKNOWN") words.push(misc);
  return words;
}

// A listing link only when it is an https URL; anything else renders as text.
export function safeListingUrl(url: string | null | undefined): string | null {
  return url && url.startsWith("https://") ? url : null;
}
