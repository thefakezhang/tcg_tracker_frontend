import { describe, expect, it } from "vitest";

import {
  CK_BID_HOLD,
  CK_CONDITION_KEEP,
  CK_MAX_BID_AGE_HOURS,
  CK_MAX_BID_OVER_US,
  CK_POSTAGE_PER_COPY_USD,
  FAST_SUPPLY_DAYS,
  JP_DEAL_BUILD_COLS,
  JP_DEAL_BUILD_COLS_V2,
  JP_DEAL_COLS,
  JP_DEAL_COLS_V2,
  JP_DEAL_COLS_V3,
  JP_DEAL_HOLD_COLS,
  LIST_ESTIMATE_FLOOR,
  NEW_WINDOW_HOURS,
  PLAYSET_COPIES,
  STALE_BUILD_HOURS,
  STALE_READ_HOURS,
  STALE_US_LISTING_HOURS,
  TCGPLAYER_FLOOR_USD,
  TCGPLAYER_REALIZATION,
  cardKingdomWording,
  ckNote,
  copiesByCard,
  dealExit,
  filterDeals,
  filterHolds,
  hasV3Columns,
  hasV4Columns,
  isFastSupply,
  isMissingSchema,
  isNewDeal,
  isStaleBuild,
  isStaleRead,
  isStaleUsListing,
  listPriceOf,
  playsetUnderFloor,
  safeListingUrl,
  shopSummaries,
  chainOf,
  splitExitProfit,
  stageOf,
  supplyOf,
  tcgplayerSellsAt,
  usesListingDepth,
  utcIso,
  variantWords,
  type JpDealHoldRow,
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

// A trip6-v3 TCGplayer line with a checked Card Kingdom bid under its net.
function v3(over: Partial<JpDealRow>): JpDealRow {
  return row({
    exit_channel: "tcgplayer",
    tcgplayer_net_usd: 36.35,
    tcgplayer_gap: null,
    cardkingdom_bid_usd: 30,
    cardkingdom_qty_buying: 4,
    cardkingdom_bid_at: "2026-12-14T03:02:10.5",
    cardkingdom_url: "https://cardkingdom.example/purchasing/1",
    cardkingdom_net_usd: 23.95,
    cardkingdom_check: "ok",
    cardkingdom_profit_usd: 14.65,
    cardkingdom_over_tcgplayer_usd: -12.4,
    us_low_ask_usd: 49.5,
    cardkingdom_over_us_low: false,
    us_listing_read_at: "2026-12-14T22:00:00",
    held_qty: 0,
    us_supply_qty: 11,
    us_days_of_supply: 220,
    identity_basis: "numbered",
    ...over,
  });
}

// The same line as a Card Kingdom exit: its net and profit are Card Kingdom's.
function ckExit(over: Partial<JpDealRow>): JpDealRow {
  return v3({
    exit_channel: "cardkingdom",
    cardkingdom_bid_usd: 60,
    cardkingdom_net_usd: 48.25,
    cardkingdom_profit_usd: 38.95,
    cardkingdom_over_tcgplayer_usd: 11.9,
    net_usd: 48.25,
    profit_usd: 38.95,
    ...over,
  });
}

describe("the column lists", () => {
  // The list a build before migration 000720 is read with. It is pinned whole:
  // one added name breaks the page on today's database with a 42703.
  it("keeps the pre-000720 list exactly", () => {
    expect(JP_DEAL_COLS_V2).toBe(
      "build_id,built_at,card_id,name,set_code,card_number,language,is_foil,foil_type,art_type,misc_info,"
      + "location_id,shop,condition_id,condition_code,listing_url,price_jpy,ask_usd,ask_observed_at,"
      + "available_quantity,anchor_usd,anchor_source,anchor_window_days,anchor_last_sale,net_usd,profit_usd,"
      + "copies,copy_cap,sales_60d,sell_through_60d,japan_exclusive,first_seen_at,rechecked_at",
    );
    expect(JP_DEAL_BUILD_COLS_V2).toBe(
      "build_id,built_at,rules_version,fx_jpy_usd,lines,copies,cost_jpy,profit_usd,shop_oldest_read,counts",
    );
  });
  it("reads a trip6-v1 or trip6-v2 build with the old lists", () => {
    expect(hasV3Columns("trip6-v1")).toBe(false);
    expect(hasV3Columns("trip6-v2")).toBe(false);
  });
  it("reads a trip6-v3 build, and any later one, with the 000720 columns", () => {
    expect(hasV3Columns("trip6-v3")).toBe(true);
    expect(hasV3Columns("trip6-v4")).toBe(true);
    expect(hasV3Columns("rules-v9")).toBe(true);
    const added = JP_DEAL_COLS_V3.split(",").filter((c) => !JP_DEAL_COLS_V2.split(",").includes(c));
    expect(added).toEqual([
      "exit_channel", "tcgplayer_net_usd", "tcgplayer_gap", "cardkingdom_bid_usd", "cardkingdom_qty_buying",
      "cardkingdom_bid_at", "cardkingdom_url", "cardkingdom_net_usd", "cardkingdom_check",
      "cardkingdom_profit_usd", "cardkingdom_over_tcgplayer_usd", "us_low_ask_usd", "cardkingdom_over_us_low",
      "us_listing_read_at", "held_qty", "us_supply_qty", "us_days_of_supply", "identity_basis",
    ]);
    expect(JP_DEAL_COLS_V3.startsWith(`${JP_DEAL_COLS_V2},`)).toBe(true);
    expect(JP_DEAL_BUILD_COLS).toBe(
      `${JP_DEAL_BUILD_COLS_V2},cardkingdom_lines,cardkingdom_copies,cardkingdom_cost_jpy,cardkingdom_profit_usd`,
    );
  });
  it("reads a trip6-v4 build, and any later one, with the 000726 columns", () => {
    for (const older of ["trip6-v1", "trip6-v2", "trip6-v3"]) expect(hasV4Columns(older)).toBe(false);
    expect(hasV4Columns("trip6-v4")).toBe(true);
    expect(hasV4Columns("trip6-v5")).toBe(true);
    expect(hasV3Columns("trip6-v5")).toBe(true);
    expect(hasV4Columns("rules-v9")).toBe(true);
    expect(JP_DEAL_COLS.startsWith(`${JP_DEAL_COLS_V3},`)).toBe(true);
    expect(JP_DEAL_COLS.split(",").filter((c) => !JP_DEAL_COLS_V3.split(",").includes(c))).toEqual([
      "tcgplayer_list_usd", "tcgplayer_list_basis", "tcgplayer_list_binds", "tcgplayer_sales_estimate_usd",
      "tcgplayer_exit_usd", "tcgplayer_realized_usd",
    ]);
  });
  it("words a trip6-v5 build's list prices from the competing listings, with no new column", () => {
    for (const older of ["trip6-v1", "trip6-v2", "trip6-v3", "trip6-v4"]) expect(usesListingDepth(older)).toBe(false);
    expect(usesListingDepth("trip6-v5")).toBe(true);
    expect(usesListingDepth("rules-v9")).toBe(true);
    expect(usesListingDepth(null)).toBe(false);
    expect(usesListingDepth("")).toBe(false);
  });
  it("falls back to the old lists when the version is missing", () => {
    expect(hasV3Columns(null)).toBe(false);
    expect(hasV3Columns(undefined)).toBe(false);
    expect(hasV3Columns("")).toBe(false);
    expect(hasV4Columns(null)).toBe(false);
    expect(hasV4Columns(undefined)).toBe(false);
    expect(hasV4Columns("")).toBe(false);
  });
  it("names the holds view's columns", () => {
    expect(JP_DEAL_HOLD_COLS.split(",")).toEqual([
      "build_id", "card_id", "name", "set_code", "card_number", "language", "is_foil", "foil_type",
      "art_type", "misc_info", "location_id", "shop", "condition_id", "condition_code", "listing_url",
      "price_jpy", "ask_usd", "ask_observed_at", "reason", "exit_channel", "net_usd", "profit_usd",
      "cardkingdom_bid_usd", "cardkingdom_url", "us_reference_usd",
    ]);
  });
});

describe("the thresholds and the figures the wording quotes", () => {
  it("pins every threshold", () => {
    expect(NEW_WINDOW_HOURS).toBe(24);
    expect(STALE_READ_HOURS).toBe(36);
    expect(STALE_BUILD_HOURS).toBe(30);
    expect(STALE_US_LISTING_HOURS).toBe(36);
    expect(FAST_SUPPLY_DAYS).toBe(90);
  });
  // These mirror internal/mtgjpdeals/rules.go for trip6-v3. A change there
  // must change the wording here in the same release.
  it("quotes the backend's trip6-v3 constants", () => {
    expect(CK_BID_HOLD).toBe(0.9);
    expect(CK_CONDITION_KEEP).toBe(0.9);
    expect(CK_POSTAGE_PER_COPY_USD).toBe(0.35);
    expect(CK_MAX_BID_OVER_US).toBe(1.5);
    expect(CK_MAX_BID_AGE_HOURS).toBe(36);
    expect(TCGPLAYER_FLOOR_USD).toBe(5);
    expect(cardKingdomWording()).toEqual({ keepPct: 81, bidLossPct: 10, gradingPct: 10 });
  });
});

describe("utcIso", () => {
  it("reads a timestamp with no zone as UTC", () => {
    expect(utcIso("2026-01-02T03:04:05.678901")).toBe("2026-01-02T03:04:05.678901Z");
    expect(Date.parse(utcIso("2026-01-02T03:04:05"))).toBe(Date.UTC(2026, 0, 2, 3, 4, 5));
  });
  it("leaves a zoned timestamp and a bare date alone", () => {
    expect(utcIso("2026-01-02T03:04:05.678901+00:00")).toBe("2026-01-02T03:04:05.678901+00:00");
    expect(utcIso("2026-01-02T03:04:05Z")).toBe("2026-01-02T03:04:05Z");
    expect(utcIso("2026-01-02T12:04:05+0900")).toBe("2026-01-02T12:04:05+0900");
    expect(utcIso("2026-01-02")).toBe("2026-01-02");
  });
});

describe("isMissingSchema", () => {
  it("knows PostgREST's answers for a column or a relation the database lacks", () => {
    for (const code of ["42703", "42P01", "PGRST204", "PGRST205"]) {
      expect(isMissingSchema({ code, message: "missing" })).toBe(true);
    }
  });
  it("is false for any other failure, which the page must not read as an older database", () => {
    for (const error of [{ code: "57014" }, { code: "PGRST301" }, { code: 42703 }, { message: "42703" }, new Error("network"), null, undefined, "42703"]) {
      expect(isMissingSchema(error)).toBe(false);
    }
  });
});

describe("splitExitProfit", () => {
  // Each part rounded on its own can disagree with the total beside it:
  // 100.4 and 50.7 would read $100, $50 and $51.
  it("shows two parts that add up to the whole-dollar total", () => {
    expect(splitExitProfit(100.4, 50.7)).toEqual({ total: 100, tcgplayer: 49, cardKingdom: 51 });
    expect(splitExitProfit(100.6, 50.4)).toEqual({ total: 101, tcgplayer: 51, cardKingdom: 50 });
    for (const [total, ck] of [[0, 0], [12.5, 12.5], [999.49, 0.51], [1234.5, 1000.5]]) {
      const split = splitExitProfit(total, ck);
      expect(split.tcgplayer + split.cardKingdom).toBe(split.total);
    }
  });
  it("is the total alone when nothing goes to Card Kingdom", () => {
    expect(splitExitProfit(87.3, 0)).toEqual({ total: 87, tcgplayer: 87, cardKingdom: 0 });
  });
});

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
  // ask_observed_at is a zone-less UTC timestamp: its age must not move with
  // the machine's time zone (it was read as local time before).
  it("measures a zone-less read time as UTC", () => {
    expect(isStaleRead("2026-12-13T13:59:00", BUILT)).toBe(true);
    expect(isStaleRead("2026-12-13T14:01:00", BUILT)).toBe(false);
    expect(isStaleRead("2026-12-13T14:01:00", "2026-12-15T02:00:00+00:00")).toBe(false);
  });
  it("marks US listing figures read more than 36 hours before the build", () => {
    expect(isStaleUsListing("2026-12-13T13:59:00", BUILT)).toBe(true);
    expect(isStaleUsListing("2026-12-13T14:00:00", BUILT)).toBe(false);
    expect(isStaleUsListing(null, BUILT)).toBe(false);
    expect(isStaleUsListing(undefined, BUILT)).toBe(false);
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
  const base = { shop: null, search: "", newOnly: false, fastOnly: false, ckOnly: false, sort: "profit" as const };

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
  it("sorts by days of supply, fewest first, a line with no figure last", () => {
    const supply = [
      row({ card_id: 1, us_days_of_supply: null, profit_usd: 9 }),
      row({ card_id: 2, us_days_of_supply: 216, profit_usd: 1 }),
      row({ card_id: 3, profit_usd: 8 }), // a build before trip6-v3 has no column
      row({ card_id: 4, us_days_of_supply: 44, profit_usd: 2 }),
      row({ card_id: 5, us_days_of_supply: 0, profit_usd: 3 }),
    ];
    expect(ids(filterDeals(supply, { ...base, sort: "supply" }))).toEqual([5, 4, 2, 1, 3]);
  });
  it("breaks a days-of-supply tie by profit, then by the line key, whatever the input order", () => {
    const tied = [
      row({ card_id: 7, us_days_of_supply: 90, profit_usd: 2 }),
      row({ card_id: 6, us_days_of_supply: 90, profit_usd: 2 }),
      row({ card_id: 6, location_id: 4, us_days_of_supply: 90, profit_usd: 2 }),
      row({ card_id: 8, us_days_of_supply: 90, profit_usd: 5 }),
    ];
    const want = [[8, 10], [6, 4], [6, 10], [7, 10]];
    const key = (out: JpDealRow[]) => out.map((r) => [r.card_id, r.location_id]);
    expect(key(filterDeals(tied, { ...base, sort: "supply" }))).toEqual(want);
    expect(key(filterDeals([...tied].reverse(), { ...base, sort: "supply" }))).toEqual(want);
  });
  it("keeps 90 days of supply, and drops 91 and a line with no figure", () => {
    const supply = [
      row({ card_id: 1, us_days_of_supply: FAST_SUPPLY_DAYS }),
      row({ card_id: 2, us_days_of_supply: FAST_SUPPLY_DAYS + 1 }),
      row({ card_id: 3, us_days_of_supply: null }),
      row({ card_id: 4 }),
      row({ card_id: 5, us_days_of_supply: 0 }),
    ];
    expect(ids(filterDeals(supply, { ...base, fastOnly: true }))).toEqual([1, 5]);
    expect(supply.map(isFastSupply)).toEqual([true, false, false, false, true]);
  });
  it("filters to Card Kingdom exits", () => {
    const exits = [
      row({ card_id: 1 }), // before trip6-v3: one exit, TCGplayer
      row({ card_id: 2, exit_channel: "tcgplayer" }),
      row({ card_id: 3, exit_channel: "cardkingdom" }),
    ];
    expect(ids(filterDeals(exits, { ...base, ckOnly: true }))).toEqual([3]);
    expect(exits.map(dealExit)).toEqual(["tcgplayer", "tcgplayer", "cardkingdom"]);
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

describe("supplyOf", () => {
  it("carries the days figure with the two numbers behind it", () => {
    expect(supplyOf(row({ us_days_of_supply: 180, us_supply_qty: 150, sales_60d: 50 }))).toEqual({ kind: "days", days: 180, supply: 150, sales: 50 });
  });
  it("says no sale when there is supply and no days figure", () => {
    expect(supplyOf(row({ us_days_of_supply: null, us_supply_qty: 9, sales_60d: 0 }))).toEqual({ kind: "no_sales", supply: 9 });
  });
  it("is unknown with no supply figure, as on a build before trip6-v3", () => {
    expect(supplyOf(row({ us_days_of_supply: null, us_supply_qty: null }))).toEqual({ kind: "unknown" });
    expect(supplyOf(row({}))).toEqual({ kind: "unknown" });
  });
});

describe("ckNote", () => {
  it("says nothing on a build before trip6-v3 or with no fresh bid", () => {
    expect(ckNote(row({}))).toEqual({ kind: "none" });
    expect(ckNote(v3({ cardkingdom_bid_usd: null, cardkingdom_net_usd: null, cardkingdom_check: null }))).toEqual({ kind: "none" });
  });
  // A bid bound to another printing. Never a profit, on a TCGplayer line or
  // with the exit column saying Card Kingdom.
  it("names a conflicting bid and never reads it as money", () => {
    const conflict = { cardkingdom_bid_usd: 95, cardkingdom_net_usd: 76.6, cardkingdom_check: "conflict" as const, cardkingdom_profit_usd: null, cardkingdom_over_tcgplayer_usd: null };
    expect(ckNote(v3(conflict))).toEqual({ kind: "conflict", bid: 95 });
    expect(ckNote(v3({ ...conflict, exit_channel: "cardkingdom" }))).toEqual({ kind: "conflict", bid: 95 });
    expect(ckNote(v3({ ...conflict, tcgplayer_net_usd: 1 }))).toEqual({ kind: "conflict", bid: 95 });
  });
  it("names a bid with no US price to check it against", () => {
    expect(ckNote(v3({ cardkingdom_check: "unchecked", cardkingdom_profit_usd: null, cardkingdom_over_tcgplayer_usd: null }))).toEqual({ kind: "unchecked", bid: 30 });
  });
  it("says by how much Card Kingdom beats TCGplayer on a Card Kingdom line", () => {
    expect(ckNote(ckExit({}))).toEqual({ kind: "exit_beats", by: 11.9 });
  });
  it("takes the beats figure from the two per-copy nets when the view sends none", () => {
    expect(ckNote(ckExit({ cardkingdom_over_tcgplayer_usd: undefined }))).toEqual({ kind: "exit_beats", by: 11.9 });
  });
  it("prints no beats sentence on a Card Kingdom line that does not net more", () => {
    expect(ckNote(ckExit({ cardkingdom_over_tcgplayer_usd: 0 }))).toEqual({ kind: "none" });
    expect(ckNote(ckExit({ cardkingdom_over_tcgplayer_usd: -1 }))).toEqual({ kind: "none" });
  });
  // A card that sells often on TCGplayer, but under the marketplace floor.
  it("says the true reason when TCGplayer sells the card under the floor", () => {
    const note = ckNote(ckExit({
      tcgplayer_gap: "under_floor", anchor_usd: 3.8, tcgplayer_net_usd: 2.21,
      cardkingdom_net_usd: 3.38, cardkingdom_over_tcgplayer_usd: 1.17,
    }));
    expect(note).toEqual({ kind: "exit_under_floor", tcgplayerNet: 2.21, anchor: 3.8, cardkingdomNet: 3.38, listUsed: false });
  });
  it("names a binding list price, not the anchor, beside a capped net under the floor", () => {
    const note = ckNote(ckExit({
      tcgplayer_gap: "under_floor", anchor_usd: 4.6, tcgplayer_list_usd: 3.8, tcgplayer_list_binds: true, tcgplayer_net_usd: 2.21,
      cardkingdom_net_usd: 3.38, cardkingdom_over_tcgplayer_usd: 1.17,
    }));
    expect(note).toEqual({ kind: "exit_under_floor", tcgplayerNet: 2.21, anchor: 3.8, cardkingdomNet: 3.38, listUsed: true });
  });
  it("carries the gap when no TCGplayer listing was read, beside an anchor", () => {
    const note = ckNote(ckExit({ tcgplayer_gap: "no_live_ask", anchor_usd: 20, tcgplayer_net_usd: 13.24 }));
    expect(note).toEqual({ kind: "exit_only", gap: "no_live_ask" });
  });
  it("carries the gap when Card Kingdom is the only exit", () => {
    for (const gap of ["stale_sale", "thin_sales", "no_sale_30d", "no_price"] as const) {
      const note = ckNote(ckExit({ tcgplayer_gap: gap, anchor_usd: null, anchor_source: null, tcgplayer_net_usd: null, cardkingdom_over_tcgplayer_usd: null }));
      expect(note).toEqual({ kind: "exit_only", gap });
    }
  });
  it("says so when a TCGplayer line nets less a copy than Card Kingdom", () => {
    const line = v3({ cardkingdom_bid_usd: 48, cardkingdom_net_usd: 38.53, cardkingdom_over_tcgplayer_usd: 2.18, cardkingdom_qty_buying: 1, copies: 2 });
    expect(ckNote(line)).toEqual({ kind: "beats_fewer_copies", by: 2.18, qtyBuying: 1, copies: 2 });
    // The cap and Card Kingdom's quantity are per card: the copies are the card's, across shops.
    expect(ckNote(line, 5)).toEqual({ kind: "beats_fewer_copies", by: 2.18, qtyBuying: 1, copies: 5 });
    expect(ckNote(v3({ cardkingdom_over_tcgplayer_usd: 2.18, cardkingdom_qty_buying: null }))).toMatchObject({ kind: "beats_fewer_copies", qtyBuying: null });
  });
  it("says whether Card Kingdom covers the ask on a TCGplayer line", () => {
    expect(ckNote(v3({}))).toEqual({ kind: "covers_ask", by: 14.65 });
    expect(ckNote(v3({ cardkingdom_profit_usd: 0 }))).toEqual({ kind: "covers_ask", by: 0 });
    expect(ckNote(v3({ cardkingdom_bid_usd: 10, cardkingdom_net_usd: 7.75, cardkingdom_profit_usd: -1.55, cardkingdom_over_tcgplayer_usd: -28.6 }))).toEqual({ kind: "under_ask", by: 1.55 });
  });
  it("computes the ask figure from the net when the view sends none", () => {
    expect(ckNote(v3({ cardkingdom_profit_usd: undefined }))).toEqual({ kind: "covers_ask", by: 14.65 });
  });
});

describe("copiesByCard", () => {
  it("adds a card's copies across its shops", () => {
    const out = copiesByCard([row({ card_id: 1, copies: 2 }), row({ card_id: 1, location_id: 4, copies: 3 }), row({ card_id: 2, copies: 1 })]);
    expect([...out.entries()]).toEqual([[1, 5], [2, 1]]);
  });
});

describe("filterHolds", () => {
  function hold(over: Partial<JpDealHoldRow>): JpDealHoldRow {
    return {
      build_id: 9, card_id: 1, name: "ASHEN COURIER", set_code: "TSA", card_number: "121★", language: "en", is_foil: true,
      foil_type: "STANDARD", art_type: "NON_FULL_ART", misc_info: "UNKNOWN", location_id: 17, shop: "johnny",
      condition_id: 45, condition_code: "NM", listing_url: null, price_jpy: 800, ask_usd: 5.12,
      ask_observed_at: "2026-12-14T21:00:00", reason: "other_finish", exit_channel: "cardkingdom", net_usd: 36.32,
      profit_usd: 31.2, cardkingdom_bid_usd: 45, cardkingdom_url: null, us_reference_usd: 50,
      ...over,
    };
  }
  const holds = [
    hold({ card_id: 1 }),
    hold({ card_id: 2, name: "MIRRORED STRATAGEM", set_code: "TSC", shop: "bigweb", profit_usd: 18.9 }),
    hold({ card_id: 3, name: "SKYLIGHT FORGER", set_code: "TSE", shop: "enndal", profit_usd: 31.2 }),
  ];
  it("puts the largest would-be profit first and breaks a tie by the key", () => {
    expect(filterHolds(holds, { shop: null, search: "" }).map((h) => h.card_id)).toEqual([1, 3, 2]);
    expect(filterHolds([...holds].reverse(), { shop: null, search: "" }).map((h) => h.card_id)).toEqual([1, 3, 2]);
  });
  it("follows the shop and the search, and leaves the input alone", () => {
    expect(filterHolds(holds, { shop: "bigweb", search: "" }).map((h) => h.card_id)).toEqual([2]);
    expect(filterHolds(holds, { shop: null, search: " tse " }).map((h) => h.card_id)).toEqual([3]);
    expect(holds.map((h) => h.card_id)).toEqual([1, 2, 3]);
  });
});

describe("listPriceOf", () => {
  it("says nothing when the line carries no list price", () => {
    expect(listPriceOf({})).toEqual({ kind: "none" });
    expect(listPriceOf({ tcgplayer_list_usd: null, tcgplayer_list_binds: null })).toEqual({ kind: "none" });
    expect(listPriceOf({ tcgplayer_list_usd: 12.34, tcgplayer_list_binds: null })).toEqual({ kind: "none" });
  });
  it("reads a list price under the anchor as the exit", () => {
    expect(listPriceOf({ tcgplayer_list_usd: 12.34, tcgplayer_list_basis: "cheapest", tcgplayer_list_binds: true })).toEqual({
      kind: "binds", list: 12.34, basis: "cheapest", estimate: null,
    });
    expect(listPriceOf({
      tcgplayer_list_usd: 18, tcgplayer_list_basis: "estimate_floor", tcgplayer_list_binds: true, tcgplayer_sales_estimate_usd: 20,
    })).toEqual({ kind: "binds", list: 18, basis: "estimate_floor", estimate: 20 });
  });
  it("reads a list price over the anchor as shown beside it", () => {
    expect(listPriceOf({ tcgplayer_list_usd: 50.01, tcgplayer_list_basis: "cheapest", tcgplayer_list_binds: false })).toEqual({
      kind: "above", list: 50.01, basis: "cheapest", estimate: null,
    });
  });
  it("reads the two bases a trip6-v5 build adds", () => {
    expect(listPriceOf({ tcgplayer_list_usd: 21.49, tcgplayer_list_basis: "playset", tcgplayer_list_binds: true })).toEqual({
      kind: "binds", list: 21.49, basis: "playset", estimate: null,
    });
    expect(listPriceOf({
      tcgplayer_list_usd: 24, tcgplayer_list_basis: "estimate", tcgplayer_list_binds: false, tcgplayer_sales_estimate_usd: 24,
    })).toEqual({ kind: "above", list: 24, basis: "estimate", estimate: 24 });
  });
  it("reads a basis it does not know as the cheapest copy", () => {
    const row = { tcgplayer_list_usd: 9.99, tcgplayer_list_basis: "guessed", tcgplayer_list_binds: true };
    expect(listPriceOf(row as unknown as Parameters<typeof listPriceOf>[0])).toEqual({
      kind: "binds", list: 9.99, basis: "cheapest", estimate: null,
    });
  });
  it("quotes the backend's floor and playset", () => {
    expect(LIST_ESTIMATE_FLOOR).toBe(0.9);
    expect(TCGPLAYER_REALIZATION).toBe(0.85);
    expect(PLAYSET_COPIES).toBe(4);
  });
});

describe("playsetUnderFloor", () => {
  const playset = (list: number, estimate: number | null) => ({ kind: "binds" as const, list, basis: "playset" as const, estimate });
  it("is true where the playset price sits under the estimate's floor, rounded up to the cent", () => {
    // 90% of $12.75 is $11.475, a floor of $11.48.
    expect(playsetUnderFloor(playset(10.49, 12.75))).toBe(true);
    expect(playsetUnderFloor(playset(11.47, 12.75))).toBe(true);
    expect(playsetUnderFloor(playset(11.48, 12.75))).toBe(false);
    // 90% of $20 is $18.00 exactly, never a cent more for binary error.
    expect(playsetUnderFloor(playset(17.99, 20))).toBe(true);
    expect(playsetUnderFloor(playset(18, 20))).toBe(false);
  });
  it("is false with no estimate and for any other basis", () => {
    expect(playsetUnderFloor(playset(10.49, null))).toBe(false);
    expect(playsetUnderFloor({ kind: "binds", list: 10.49, basis: "cheapest", estimate: 12.75 })).toBe(false);
  });
});

describe("tcgplayerSellsAt", () => {
  it("is the list price where it binds, else the sold anchor", () => {
    expect(tcgplayerSellsAt({ anchor_usd: 20, tcgplayer_list_usd: 15.2, tcgplayer_list_binds: true })).toBe(15.2);
    expect(tcgplayerSellsAt({ anchor_usd: 20, tcgplayer_list_usd: 18.99, tcgplayer_list_binds: false })).toBe(20);
    expect(tcgplayerSellsAt({ anchor_usd: 20 })).toBe(20);
    expect(tcgplayerSellsAt({ anchor_usd: null, tcgplayer_list_usd: null, tcgplayer_list_binds: null })).toBeNull();
  });
});

describe("stageOf and chainOf", () => {
  it("says which figures had the 85% taken off", () => {
    expect(stageOf({})).toBe("after_85");
    expect(stageOf({ tcgplayer_list_binds: false })).toBe("after_85");
    expect(stageOf({ tcgplayer_list_binds: true })).toBe("after_list");
    expect(stageOf({ exit_channel: "cardkingdom", tcgplayer_list_binds: true })).toBe("cardkingdom");
  });
  it("takes every figure of the chain from the stored columns", () => {
    const capped = chainOf(v3({
      anchor_usd: 20, tcgplayer_realized_usd: 17, tcgplayer_exit_usd: 15.2, tcgplayer_net_usd: 11.93,
      tcgplayer_list_usd: 15.2, tcgplayer_list_basis: "cheapest", tcgplayer_list_binds: true,
    }));
    expect(capped).toMatchObject({ sold: 20, realized: 17, used: 15.2, usedIs: "list", net: 11.93, stage: "after_list" });
    expect(capped.list).toEqual({ kind: "binds", list: 15.2, basis: "cheapest", estimate: null });
    const between = chainOf(v3({
      anchor_usd: 20, tcgplayer_realized_usd: 17, tcgplayer_exit_usd: 17, tcgplayer_net_usd: 13.49,
      tcgplayer_list_usd: 18.99, tcgplayer_list_basis: "cheapest", tcgplayer_list_binds: false,
    }));
    expect(between).toMatchObject({ used: 17, usedIs: "realized", stage: "after_85" });
  });
  it("carries only the sold price and the net on a build before trip6-v4", () => {
    expect(chainOf(row({}))).toMatchObject({ sold: 51, realized: null, used: null, usedIs: null, net: 36.35, list: { kind: "none" } });
  });
});
