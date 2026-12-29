import { describe, expect, it } from "vitest";

import {
  basketTotals,
  impliedJpyRate,
  isWorthBuying,
  netUsd,
  parseCampaigns,
  parseShipping,
  parseShopCode,
  parseShopOffer,
  parseShopSummary,
  quoteShipping,
  roiPct,
  surugayaUrl,
  type ShopOffer,
} from "./surugaya-shops";

const offer = (over: Partial<ShopOffer> = {}): ShopOffer => ({
  product_id: "G1",
  branch_number: "0077",
  source: "offer_pass",
  card_id: 1,
  card_name: "Card",
  regional_name: "カード",
  set_code: "S1",
  card_number: "001",
  image_url: null,
  price_jpy: 1000,
  price_usd: 6.4,
  stock: 1,
  condition_code: "B",
  condition_text: "中古Bランク",
  listing_url: "/product/detail/G1?tenpo_cd=400458&branch_number=0077",
  observed_at: "2026-12-28T15:00:00Z",
  value_basis: "near_mint",
  value_usd: 12,
  exit_location: "tcgplayer",
  exit_usd: 14,
  exit_evidence: "sale_measured",
  exit_sale_count: 6,
  exit_window_days: 30,
  exit_thin: false,
  ...over,
});

const BAR = { feePct: 3, minRoiPct: 30, minNetUsd: 2 };

describe("a copy's net", () => {
  it("takes the agent's fee on the price", () => {
    const o = offer();
    expect(netUsd(o, 3)).toBeCloseTo(12 - 6.4 * 1.03, 6);
    expect(roiPct(o, 3)).toBeCloseTo(((12 - 6.592) / 6.592) * 100, 6);
  });

  it("is unknown without a value or a price", () => {
    expect(netUsd(offer({ value_usd: null }), 3)).toBeNull();
    expect(roiPct(offer({ price_usd: null }), 3)).toBeNull();
  });

  it("is worth buying only on a valued basis that clears both bars", () => {
    expect(isWorthBuying(offer(), BAR)).toBe(true);
    expect(isWorthBuying(offer({ value_basis: "no_exit", value_usd: null }), BAR)).toBe(false);
    expect(isWorthBuying(offer({ value_basis: "skipped" }), BAR)).toBe(false);
    // $8.00 value on $6.59 cost: $1.41 net, under $2.
    expect(isWorthBuying(offer({ value_usd: 8 }), BAR)).toBe(false);
    // $60 value on $52.74 cost: $7.26 net but 14%.
    expect(isWorthBuying(offer({ price_jpy: 8000, price_usd: 51.2, value_usd: 60 }), BAR)).toBe(false);
    expect(isWorthBuying(offer({ value_basis: "rank_c" }), BAR)).toBe(true);
  });
});

describe("shipping", () => {
  const day = "2026-12-29";
  const byPref = parseShipping({
    basis: "prefecture",
    prefecture_fees: { 北海道: 1280, 東京都: 980, 沖縄県: 2200 },
  });

  it("asks for a prefecture before quoting a by-prefecture shop, and gives the range", () => {
    expect(quoteShipping({ shipping: byPref, campaigns: [], prefecture: null, subtotalJpy: 500, typedJpy: null, day }))
      .toEqual({ status: "needs_prefecture", minJpy: 980, maxJpy: 2200 });
    expect(quoteShipping({ shipping: byPref, campaigns: [], prefecture: "沖縄県", subtotalJpy: 500, typedJpy: null, day }))
      .toMatchObject({ status: "known", feeJpy: 2200, source: "read" });
  });

  it("prefers a typed fee to a read one", () => {
    expect(quoteShipping({ shipping: byPref, campaigns: [], prefecture: "東京都", subtotalJpy: 500, typedJpy: 700, day }))
      .toMatchObject({ status: "known", feeJpy: 700, source: "typed" });
  });

  it("makes postage free once a running campaign's threshold is reached, keeping other fees", () => {
    const tiered = parseShipping({
      basis: "tiered",
      tiers: [{ below_jpy: 1000, fee_jpy: 440 }, { below_jpy: 1500, fee_jpy: 385 }, { below_jpy: null, fee_jpy: 0 }],
      extra_fees: [{ label: "通信販売手数料", below_jpy: 5000, fee_jpy: 240 }],
    });
    expect(quoteShipping({ shipping: tiered, campaigns: [], prefecture: null, subtotalJpy: 900, typedJpy: null, day }))
      .toMatchObject({ feeJpy: 680 });
    expect(quoteShipping({ shipping: tiered, campaigns: [], prefecture: null, subtotalJpy: 1200, typedJpy: null, day }))
      .toMatchObject({ feeJpy: 625 });
    expect(quoteShipping({ shipping: tiered, campaigns: [], prefecture: null, subtotalJpy: 6000, typedJpy: null, day }))
      .toMatchObject({ feeJpy: 0 });

    const campaigns = parseCampaigns([
      { text: "税込3,500円以上ご購入で送料無料", free_from_jpy: 3500, starts_on: "2026-12-01", ends_on: "2026-12-31" },
    ]);
    const flat = parseShipping({ basis: "flat", fee_jpy: 500, extra_fees: [{ label: "fee", below_jpy: null, fee_jpy: 100 }] });
    expect(quoteShipping({ shipping: flat, campaigns, prefecture: null, subtotalJpy: 3400, typedJpy: null, day }))
      .toMatchObject({ feeJpy: 600, campaign: null });
    expect(quoteShipping({ shipping: flat, campaigns, prefecture: null, subtotalJpy: 3500, typedJpy: null, day }))
      .toMatchObject({ feeJpy: 100, campaign: { free_from_jpy: 3500 } });
    expect(quoteShipping({ shipping: flat, campaigns, prefecture: null, subtotalJpy: 3500, typedJpy: null, day: "2027-01-01" }))
      .toMatchObject({ feeJpy: 600, campaign: null });
  });

  it("is unknown for a shop with no shipping read, an unset shop or an unknown shape", () => {
    const q = (shipping: ReturnType<typeof parseShipping>) =>
      quoteShipping({ shipping, campaigns: [], prefecture: "東京都", subtotalJpy: 500, typedJpy: null, day });
    expect(q(null)).toEqual({ status: "unknown" });
    expect(q(parseShipping({ basis: "unset" }))).toEqual({ status: "unknown" });
    expect(parseShipping({ basis: "flat", fee_jpy: "980" })).toBeNull();
    expect(parseShipping({ basis: "zip" })).toBeNull();
    expect(parseShipping({ basis: "prefecture", prefecture_fees: {} })).toBeNull();
  });

  it("marks a shop that also charges by postcode approximate", () => {
    const flat = parseShipping({ basis: "flat", fee_jpy: 980, postcode_overrides: true });
    expect(quoteShipping({ shipping: flat, campaigns: [], prefecture: null, subtotalJpy: 1, typedJpy: null, day }))
      .toMatchObject({ approximate: true });
  });
});

describe("the basket", () => {
  it("adds the fee on card prices only, then shipping, and nets the value", () => {
    const chosen = [offer(), offer({ product_id: "G2", price_jpy: 230, price_usd: 1.472, value_usd: 4 })];
    const b = basketTotals({ chosen, feePct: 3, shippingJpy: 980, jpyToUsd: 0.0064 });
    expect(b.itemsJpy).toBe(1230);
    expect(b.feeJpy).toBe(37);
    expect(b.totalJpy).toBe(1230 + 37 + 980);
    expect(b.totalUsd).toBeCloseTo(2247 * 0.0064, 6);
    expect(b.netUsd).toBeCloseTo(16 - 2247 * 0.0064, 6);
  });

  it("leaves the total unknown while the shipping is", () => {
    const b = basketTotals({ chosen: [offer()], feePct: 3, shippingJpy: null, jpyToUsd: 0.0064 });
    expect(b.totalJpy).toBeNull();
    expect(b.netUsd).toBeNull();
  });

  it("counts copies with no value apart", () => {
    const b = basketTotals({ chosen: [offer({ value_usd: null, value_basis: "no_exit" })], feePct: 3, shippingJpy: 0, jpyToUsd: 0.0064 });
    expect(b.unvalued).toBe(1);
    expect(b.valueUsd).toBe(0);
  });

  it("takes the rate the copies were valued at", () => {
    expect(impliedJpyRate([offer({ price_usd: null }), offer()])).toBeCloseTo(0.0064, 8);
    expect(impliedJpyRate([])).toBeNull();
  });
});

describe("parsing", () => {
  it("accepts numbered shops and the online shop only", () => {
    expect(parseShopCode("400515")).toBe("400515");
    expect(parseShopCode("online")).toBe("online");
    expect(parseShopCode("40x")).toBeNull();
    expect(parseShopCode("")).toBeNull();
  });

  it("reads numeric strings PostgREST sends for numeric columns", () => {
    const s = parseShopSummary({
      store_code: "400515", store_name: "shop", worth_cards: 3, worth_asks_jpy: "4500", worth_net_usd: "21.40",
      copies_read: 12, newest_observed_at: "2026-12-28T15:00:00Z", shipping: null, shipping_read_at: null,
      campaigns: null, listing_read_at: null, read_request_state: "pending", read_requested_at: "2026-12-29T01:00:00Z",
    });
    expect(s).toMatchObject({ worth_asks_jpy: 4500, worth_net_usd: 21.4, read_request_state: "pending", campaigns: [] });
    expect(parseShopSummary({ store_code: "x" })).toBeNull();
  });

  it("refuses a copy with no listing or an unknown source", () => {
    expect(parseShopOffer({ ...offer(), source: "other" })).toBeNull();
    expect(parseShopOffer({ ...offer(), listing_url: null })).toBeNull();
    expect(parseShopOffer({ ...offer(), value_basis: "made_up" })).toMatchObject({ value_basis: null });
  });

  it("links only to Suruga-ya", () => {
    expect(surugayaUrl("/product/detail/G1")).toBe("https://www.suruga-ya.jp/product/detail/G1");
    expect(surugayaUrl("https://example.com/x")).toBeNull();
  });
});
