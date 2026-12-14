import { describe, expect, it } from "vitest";

import {
  filterDeals,
  isNewDeal,
  isStaleBuild,
  isStaleRead,
  safeListingUrl,
  shopSummaries,
  variantWords,
  type JpDealRow,
} from "./mtg-jp-deals";

const BUILT = "2026-12-15T02:00:00Z";

function row(over: Partial<JpDealRow>): JpDealRow {
  return {
    build_id: 9,
    built_at: BUILT,
    card_id: 1,
    name: "BOSK BANNERET",
    set_code: "MOR",
    card_number: "114",
    language: "en",
    is_foil: true,
    foil_type: "STANDARD",
    art_type: "NON_FULL_ART",
    misc_info: "UNKNOWN",
    location_id: 10,
    shop: "hareruya_mtg",
    condition_id: 45,
    condition_code: "NM",
    listing_url: "https://www.hareruyamtg.com/ja/products/detail/1",
    price_jpy: 1500,
    ask_usd: 9.3,
    ask_observed_at: "2026-12-14T21:00:00Z",
    available_quantity: null,
    anchor_usd: 51,
    anchor_source: "tcgplayer_sold",
    anchor_window_days: 14,
    anchor_last_sale: "2026-12-12",
    net_usd: 36.35,
    profit_usd: 27.05,
    copies: 1,
    copy_cap: 1,
    sales_60d: 3,
    sell_through_60d: 0.2,
    japan_exclusive: false,
    first_seen_at: "2026-12-10T02:00:00Z",
    rechecked_at: null,
    ...over,
  };
}

describe("isNewDeal", () => {
  it("is new within a day of the build and old after it", () => {
    expect(isNewDeal(row({ first_seen_at: BUILT }))).toBe(true);
    expect(isNewDeal(row({ first_seen_at: "2026-12-14T03:00:00Z" }))).toBe(true);
    expect(isNewDeal(row({ first_seen_at: "2026-12-14T02:00:00Z" }))).toBe(false);
  });
});

describe("staleness", () => {
  it("marks a shop read more than 36 hours before the build", () => {
    expect(isStaleRead("2026-12-13T13:00:00Z", BUILT)).toBe(true);
    expect(isStaleRead("2026-12-13T15:00:00Z", BUILT)).toBe(false);
    expect(isStaleRead(null, BUILT)).toBe(false);
  });
  it("marks a build more than 30 hours old", () => {
    const now = Date.parse(BUILT);
    expect(isStaleBuild(BUILT, now + 29 * 3_600_000)).toBe(false);
    expect(isStaleBuild(BUILT, now + 31 * 3_600_000)).toBe(true);
  });
});

describe("filterDeals", () => {
  const rows = [
    row({ card_id: 1, name: "BOSK BANNERET", profit_usd: 27, copies: 1, price_jpy: 1500 }),
    row({ card_id: 2, name: "CABAL RITUAL", set_code: "TOR", shop: "serra", profit_usd: 3, copies: 25, price_jpy: 1200, first_seen_at: BUILT }),
    row({ card_id: 3, name: "SMOKE", set_code: "4ED", shop: "serra", profit_usd: 3.5, copies: 2, price_jpy: 400 }),
  ];
  const ids = (out: JpDealRow[]) => out.map((r) => r.card_id);
  const base = { shop: null, search: "", newOnly: false, sort: "profit" as const };

  it("sorts by profit per copy by default", () => {
    expect(ids(filterDeals(rows, base))).toEqual([1, 3, 2]);
  });
  it("sorts by total profit across the copies worth buying", () => {
    expect(ids(filterDeals(rows, { ...base, sort: "total" }))).toEqual([2, 1, 3]);
  });
  it("sorts by the cheapest ask and by the newest line", () => {
    expect(ids(filterDeals(rows, { ...base, sort: "ask" }))).toEqual([3, 2, 1]);
    expect(ids(filterDeals(rows, { ...base, sort: "newest" }))[0]).toBe(2);
  });
  it("filters by shop, by name or set, and to new lines", () => {
    expect(ids(filterDeals(rows, { ...base, shop: "serra" }))).toEqual([3, 2]);
    expect(ids(filterDeals(rows, { ...base, search: "tor" }))).toEqual([2]);
    expect(ids(filterDeals(rows, { ...base, search: " smoke " }))).toEqual([3]);
    expect(ids(filterDeals(rows, { ...base, newOnly: true }))).toEqual([2]);
  });
  it("does not reorder the input", () => {
    filterDeals(rows, { ...base, sort: "ask" });
    expect(ids(rows)).toEqual([1, 2, 3]);
  });
});

describe("shopSummaries", () => {
  it("counts lines per shop and flags a stale read from the build row", () => {
    const rows = [row({ shop: "serra" }), row({ shop: "serra", card_id: 2 }), row({ shop: "surugaya", card_id: 3 })];
    const out = shopSummaries(rows, {
      built_at: BUILT,
      shop_oldest_read: { serra: "2026-12-14T21:00:00Z", surugaya: "2026-12-10T22:00:00Z" },
    });
    expect(out).toEqual([
      { shop: "serra", lines: 2, oldestRead: "2026-12-14T21:00:00Z", stale: false },
      { shop: "surugaya", lines: 1, oldestRead: "2026-12-10T22:00:00Z", stale: true },
    ]);
  });
});

describe("variantWords and links", () => {
  it("names full art and the misc word, never UNKNOWN", () => {
    expect(variantWords(row({}))).toEqual([]);
    expect(variantWords(row({ art_type: "FULL_ART", misc_info: "旧枠仕様" }))).toEqual(["full art", "旧枠仕様"]);
  });
  it("links only https listings", () => {
    expect(safeListingUrl("https://dorasuta.jp/mtg/product?pid=1")).toBe("https://dorasuta.jp/mtg/product?pid=1");
    expect(safeListingUrl("javascript:alert(1)")).toBeNull();
    expect(safeListingUrl(null)).toBeNull();
  });
});
