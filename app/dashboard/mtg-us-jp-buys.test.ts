import { describe, expect, it } from "vitest";

import en from "@/lib/i18n/en";
import ja from "@/lib/i18n/ja";
import {
  DEFAULT_US_JP_FILTER,
  HELD_REASONS,
  NEW_WINDOW_HOURS,
  STALE_BID_HOURS,
  STALE_BUILD_HOURS,
  STALE_INPUT_HOURS,
  US_JP_BUILD_COLS,
  US_JP_BUY_COLS,
  US_JP_LABELS,
  ageAtBuild,
  bidAgeHours,
  bidChange,
  bidHeld,
  countOf,
  displayCardNumber,
  entryAgeHours,
  filterBuys,
  formatSignedCount,
  formatStoredPercent,
  heldBanners,
  heldGroups,
  heldRowsOf,
  hoursBetween,
  impliedRetention,
  isKnownHeldReason,
  isKnownLabel,
  isMissingRelation,
  isNewBuy,
  isStaleBid,
  isStaleBuild,
  isStaleInput,
  isStaleOtherBid,
  parseSeries,
  partitionBuys,
  percentOf,
  seriesChange,
  seriesGroups,
  shopCounts,
  sumBuys,
  taxPercent,
  tcgplayerProductUrl,
  type UsJpBuyRow,
} from "./mtg-us-jp-buys";
import {
  ALL_ROWS,
  BIG_CARD_OLD_BID,
  BUILD_COLUMNS_000717,
  BUILT_AT,
  CENSORED_ROW,
  CHEAP_ROW,
  HELD_ROWS,
  LISTED_ROWS,
  NO_SALE_ROW,
  SERIES,
  TAX_EXEMPT_BUILD,
  TAX_EXEMPT_ROW,
  VIEW_COLUMNS_000717,
  buildRow,
  buyRow,
} from "./mtg-us-jp-buys.test-fixtures";

const HOUR_MS = 3_600_000;
const BUILT_MS = Date.parse(BUILT_AT);
const ids = (rows: UsJpBuyRow[]) => rows.map((r) => r.card_id);
// An instant `hours` before the build, with the offset PostgREST writes.
const before = (hours: number) => new Date(BUILT_MS - hours * HOUR_MS).toISOString().replace("Z", "+00:00");

describe("column lists", () => {
  it("names every column a row and a build are typed with, once", () => {
    const rowCols = US_JP_BUY_COLS.split(",");
    expect(new Set(rowCols).size).toBe(rowCols.length);
    expect([...rowCols].sort()).toEqual(Object.keys(buyRow()).sort());
    const buildCols = US_JP_BUILD_COLS.split(",");
    expect(new Set(buildCols).size).toBe(buildCols.length);
    expect([...buildCols].sort()).toEqual(Object.keys(buildRow()).sort());
  });
  it("selects only columns backend migration 000717 gives the view and the builds table", () => {
    const view: readonly string[] = VIEW_COLUMNS_000717;
    const rowCols = US_JP_BUY_COLS.split(",");
    expect(rowCols.filter((c) => !view.includes(c))).toEqual([]);
    // What the view has and the page leaves unread: the two location ids
    // (the shop names are read) and the SKU (the product id makes the link).
    expect(view.filter((c) => !rowCols.includes(c))).toEqual(["exit_location_id", "other_location_id", "tcgplayer_sku"]);
    expect(US_JP_BUILD_COLS.split(",").sort()).toEqual([...BUILD_COLUMNS_000717].sort());
  });
});

describe("isMissingRelation", () => {
  it("reads a relation PostgREST or Postgres does not know as missing", () => {
    // What the API answers today, before migration 000717 (HTTP 404).
    expect(isMissingRelation({
      code: "PGRST205",
      details: null,
      hint: "Perhaps you meant the table 'public.mtg_jp_shop_deal_builds'",
      message: "Could not find the table 'public.mtg_us_jp_buy_builds' in the schema cache",
    })).toBe(true);
    expect(isMissingRelation({ code: "42P01", message: 'relation "public.mtg_us_jp_buy_builds" does not exist' })).toBe(true);
  });
  it("keeps every other failure an error", () => {
    expect(isMissingRelation({ code: "42703", message: "column mtg_us_jp_buys_v.multiple does not exist" })).toBe(false);
    expect(isMissingRelation({ code: "42501", message: "permission denied for table mtg_us_jp_buy_builds" })).toBe(false);
    expect(isMissingRelation({ code: "57014", message: "canceling statement due to statement timeout" })).toBe(false);
    expect(isMissingRelation(new Error("Failed to fetch"))).toBe(false);
    expect(isMissingRelation(null)).toBe(false);
  });
});

describe("ages", () => {
  it("pins the thresholds", () => {
    expect(STALE_BUILD_HOURS).toBe(30);
    expect(STALE_BID_HOURS).toBe(36);
    expect(STALE_INPUT_HOURS).toBe(48);
    expect(NEW_WINDOW_HOURS).toBe(12);
  });
  it("measures hours across PostgREST offsets and Go's Z", () => {
    expect(hoursBetween("2026-06-09T03:00:00.400000+00:00", BUILT_AT)).toBe(24);
    expect(hoursBetween("2026-06-09T12:00:00.400000+09:00", BUILT_AT)).toBe(24);
    expect(hoursBetween("2026-06-10T02:00:00Z", BUILT_AT)).toBeCloseTo(1, 2);
    expect(hoursBetween(null, BUILT_AT)).toBeNull();
    expect(hoursBetween("not a time", BUILT_AT)).toBeNull();
  });
  it("marks a build more than 30 hours old", () => {
    expect(isStaleBuild(BUILT_AT, BUILT_MS + 29.9 * HOUR_MS)).toBe(false);
    expect(isStaleBuild(BUILT_AT, BUILT_MS + 30 * HOUR_MS)).toBe(false);
    expect(isStaleBuild(BUILT_AT, BUILT_MS + 30.1 * HOUR_MS)).toBe(true);
  });
  it("marks a US price or a rate read more than 48 hours before the build", () => {
    expect(isStaleInput(before(47.9), BUILT_AT)).toBe(false);
    expect(isStaleInput(before(48), BUILT_AT)).toBe(false);
    expect(isStaleInput(before(48.1), BUILT_AT)).toBe(true);
    expect(isStaleInput(null, BUILT_AT)).toBe(false);
  });
  it("sets a bid's read against the build and marks one more than 36 hours old", () => {
    expect(bidAgeHours(buyRow({ bid_observed_at: before(26) }))).toBeCloseTo(26, 6);
    expect(bidAgeHours(buyRow({ bid_observed_at: "not a time" }))).toBeNull();
    // A read stamped after the build is no age at all, never a negative one.
    expect(bidAgeHours(buyRow({ bid_observed_at: "2026-06-10T04:00:00+00:00" }))).toBe(0);
    expect(isStaleBid(buyRow({ bid_observed_at: before(35.9) }))).toBe(false);
    expect(isStaleBid(buyRow({ bid_observed_at: before(36) }))).toBe(false);
    expect(isStaleBid(buyRow({ bid_observed_at: before(36.1) }))).toBe(true);
    expect(isStaleBid(buyRow({ bid_observed_at: "not a time" }))).toBe(false);
  });
  it("marks an old bid on a held big card, which no held_reason or label does", () => {
    expect(BIG_CARD_OLD_BID.held_reason).toBe("big_card");
    expect(BIG_CARD_OLD_BID.labels).toEqual([]);
    expect(bidAgeHours(BIG_CARD_OLD_BID)).toBeCloseTo(50.4, 1);
    expect(isStaleBid(BIG_CARD_OLD_BID)).toBe(true);
    // The same card on a fresh bid is not marked.
    expect(isStaleBid(HELD_ROWS[3])).toBe(false);
    // No listed row of the fixture is past the line: the backend holds those.
    expect(LISTED_ROWS.filter(isStaleBid)).toEqual([]);
  });
  it("sets the US entry's read and the other shop's bid against the build the same way", () => {
    expect(ageAtBuild(before(3), BUILT_AT)).toBeCloseTo(3, 6);
    expect(ageAtBuild(null, BUILT_AT)).toBeNull();
    expect(ageAtBuild("2026-06-10T04:00:00+00:00", BUILT_AT)).toBe(0);
    // The fixture's entry was read 18 hours and a little before the build.
    expect(entryAgeHours(buyRow())).toBeCloseTo(18.04, 2);
    expect(entryAgeHours(buyRow({ entry_observed_at: before(96) }))).toBeCloseTo(96, 6);
    expect(entryAgeHours(buyRow({ entry_observed_at: "not a time" }))).toBeNull();
    expect(isStaleOtherBid(buyRow({ other_bid_observed_at: before(36) }))).toBe(false);
    expect(isStaleOtherBid(buyRow({ other_bid_observed_at: before(36.1) }))).toBe(true);
    expect(isStaleOtherBid(buyRow({ other_bid_observed_at: null }))).toBe(false);
  });
  it("calls a row new only when it was first stored in this build", () => {
    expect(isNewBuy(buyRow({ first_seen_at: BUILT_AT }))).toBe(true);
    expect(isNewBuy(buyRow({ first_seen_at: before(11.9) }))).toBe(true);
    expect(isNewBuy(buyRow({ first_seen_at: before(12) }))).toBe(false);
    // Yesterday's build, a few minutes less than a day ago: not new.
    expect(isNewBuy(buyRow({ first_seen_at: before(23.9) }))).toBe(false);
  });
  it("never calls a held row new, though the backend stamps first_seen_at on it too", () => {
    for (const held_reason of HELD_REASONS) {
      expect(isNewBuy(buyRow({ held_reason, first_seen_at: BUILT_AT }))).toBe(false);
    }
    expect(isNewBuy(buyRow({ held_reason: "something_new", first_seen_at: BUILT_AT }))).toBe(false);
  });
});

describe("bidHeld", () => {
  it("counts whole days to the build", () => {
    expect(bidHeld(buyRow({ bid_held_since: before(24 * 12 + 5), bid_held_censored: false }))).toEqual({ days: 12, minimum: false });
    expect(bidHeld(buyRow({ bid_held_since: before(23), bid_held_censored: false }))).toEqual({ days: 0, minimum: false });
  });
  it("marks a censored run as a minimum", () => {
    // History starts 2026-04-12T03:30Z; the build is 58 days and 23.5 hours later.
    expect(bidHeld(CENSORED_ROW)).toEqual({ days: 58, minimum: true });
  });
  it("has nothing to say without history, and never goes negative", () => {
    expect(bidHeld(NO_SALE_ROW)).toBeNull();
    expect(bidHeld(buyRow({ bid_held_since: "2026-06-10T04:00:00+00:00" }))).toEqual({ days: 0, minimum: false });
  });
});

describe("bidChange", () => {
  it("reads a cut, a raise and a posting", () => {
    expect(bidChange(CHEAP_ROW)).toEqual({ kind: "cut", prevJpy: 900, days: 2 });
    expect(bidChange(buyRow())).toEqual({ kind: "raised", prevJpy: 12000, days: 6 });
    // No price before it and a known start: the shop posted the bid then.
    expect(bidChange(buyRow({ bid_prev_jpy: null, bid_held_censored: false }))).toEqual({ kind: "posted", prevJpy: null, days: 6 });
  });
  it("says nothing of a change when the bid has stood at one price since the archive began", () => {
    // The shape the backend writes for such a run: the change time is the
    // start of the run, there is no previous price, and the run is censored.
    expect(CENSORED_ROW.bid_changed_at).toBe(CENSORED_ROW.bid_held_since);
    expect(CENSORED_ROW.bid_prev_jpy).toBeNull();
    expect(CENSORED_ROW.bid_held_censored).toBe(true);
    // "Posted 58 days ago" would state as fact what "58+ days" says is unknown.
    expect(bidChange(CENSORED_ROW)).toBeNull();
    expect(bidHeld(CENSORED_ROW)).toEqual({ days: 58, minimum: true });
  });
  it("still reads a known change on a censored run", () => {
    // Cut two days ago from a higher price, and at or above today's price all
    // the way back to the start of the archive.
    const cut = { ...CENSORED_ROW, bid_changed_at: before(50), bid_prev_jpy: 30000 };
    expect(bidChange(cut)).toEqual({ kind: "cut", prevJpy: 30000, days: 2 });
  });
  it("is silent with no change time or an unchanged price", () => {
    expect(bidChange(NO_SALE_ROW)).toBeNull();
    expect(bidChange(buyRow({ bid_changed_at: null, bid_prev_jpy: null }))).toBeNull();
    expect(bidChange(buyRow({ bid_prev_jpy: 15000 }))).toBeNull();
  });
});

describe("filterBuys", () => {
  it("hides no listed row by default, the $1.20 entry included", () => {
    const { listed } = partitionBuys(ALL_ROWS);
    const out = filterBuys(listed, DEFAULT_US_JP_FILTER);
    expect(out).toHaveLength(LISTED_ROWS.length);
    expect(out.find((r) => r.card_id === CHEAP_ROW.card_id)?.entry_usd).toBe(1.2);
  });
  it("defaults to no shop, any finish, every clearing row and the spread sort", () => {
    expect(DEFAULT_US_JP_FILTER).toEqual({ shop: null, finish: "all", clearsAloneOnly: false, search: "", sort: "spread" });
  });
  it("has no entry-price floor: a one-cent entry lists", () => {
    const penny = buyRow({ card_id: 1, entry_usd: 0.01, landed_usd: 0.01, spread_usd: 3.08 });
    for (const sort of ["spread", "multiple", "trip", "newest", "held"] as const) {
      expect(ids(filterBuys([penny], { ...DEFAULT_US_JP_FILTER, sort }))).toEqual([1]);
    }
  });
  it("narrows to rows that clear bought alone only when asked", () => {
    expect(ids(filterBuys(LISTED_ROWS, { ...DEFAULT_US_JP_FILTER, clearsAloneOnly: true }))).toEqual([1001, 1004]);
  });
  it("filters by exit shop, finish and card, set or number", () => {
    expect(ids(filterBuys(LISTED_ROWS, { ...DEFAULT_US_JP_FILTER, shop: "hareruya_mtg" }))).toEqual([1003, 1002]);
    expect(ids(filterBuys(LISTED_ROWS, { ...DEFAULT_US_JP_FILTER, finish: "foil" }))).toEqual([1003, 1004]);
    expect(ids(filterBuys(LISTED_ROWS, { ...DEFAULT_US_JP_FILTER, finish: "nonfoil" }))).toEqual([1001, 1002]);
    expect(ids(filterBuys(LISTED_ROWS, { ...DEFAULT_US_JP_FILTER, search: " lantern tyrant " }))).toEqual([1003, 1004]);
    expect(ids(filterBuys(LISTED_ROWS, { ...DEFAULT_US_JP_FILTER, search: "zzd" }))).toEqual([1004]);
    expect(ids(filterBuys(LISTED_ROWS, { ...DEFAULT_US_JP_FILTER, search: "045" }))).toEqual([1002]);
    expect(filterBuys([buyRow({ card_number: null })], { ...DEFAULT_US_JP_FILTER, search: "null" })).toEqual([]);
  });
  it("sorts by spread, multiple, the four-week expectation and the newest row", () => {
    expect(ids(filterBuys(LISTED_ROWS, DEFAULT_US_JP_FILTER))).toEqual([1003, 1001, 1004, 1002]);
    expect(ids(filterBuys(LISTED_ROWS, { ...DEFAULT_US_JP_FILTER, sort: "multiple" }))).toEqual([1002, 1004, 1001, 1003]);
    expect(ids(filterBuys(LISTED_ROWS, { ...DEFAULT_US_JP_FILTER, sort: "trip" }))).toEqual([1001, 1003, 1004, 1002]);
    expect(ids(filterBuys(LISTED_ROWS, { ...DEFAULT_US_JP_FILTER, sort: "newest" }))).toEqual([1001, 1004, 1003, 1002]);
  });
  it("sorts by the bid held longest, a censored run first on a tie and no history last", () => {
    expect(ids(filterBuys(LISTED_ROWS, { ...DEFAULT_US_JP_FILTER, sort: "held" }))).toEqual([1003, 1002, 1001, 1004]);
    const sameStart = [
      buyRow({ card_id: 1, bid_held_since: CENSORED_ROW.bid_held_since, bid_held_censored: false, spread_usd: 99 }),
      buyRow({ card_id: 2, bid_held_since: CENSORED_ROW.bid_held_since, bid_held_censored: true, spread_usd: 1 }),
    ];
    expect(ids(filterBuys(sameStart, { ...DEFAULT_US_JP_FILTER, sort: "held" }))).toEqual([2, 1]);
  });
  it("breaks ties by card id and does not reorder its input", () => {
    const tied = [buyRow({ card_id: 9 }), buyRow({ card_id: 3 })];
    expect(ids(filterBuys(tied, DEFAULT_US_JP_FILTER))).toEqual([3, 9]);
    expect(ids(tied)).toEqual([9, 3]);
  });
});

describe("partitionBuys, heldGroups and totals", () => {
  it("keeps held rows out of the list", () => {
    const { listed, held } = partitionBuys(ALL_ROWS);
    expect(ids(listed)).toEqual(ids(LISTED_ROWS));
    expect(ids(held)).toEqual(ids(HELD_ROWS));
  });
  it("groups held rows by reason in the fixed order, an unknown reason last", () => {
    const groups = heldGroups([...HELD_ROWS, buyRow({ card_id: 7, held_reason: "something_new" })]);
    expect(groups.map((g) => [g.reason, ids(g.rows)])).toEqual([
      ["bid_stale", [1201, 1202]],
      ["bid_over_3x", [1101]],
      ["big_card", [1301]],
      ["something_new", [7]],
    ]);
    expect(HELD_REASONS).toEqual(["bid_stale", "bid_over_3x", "bid_over_own_ask", "big_card"]);
    expect(isKnownHeldReason("bid_over_own_ask")).toBe(true);
    expect(isKnownHeldReason("something_new")).toBe(false);
  });
  it("sums the listed rows to the build header", () => {
    const build = buildRow();
    const totals = sumBuys(LISTED_ROWS);
    expect(totals.rows).toBe(build.lines);
    expect(totals.clearsAlone).toBe(build.lines_alone);
    expect(totals.landedUsd).toBeCloseTo(build.landed_usd, 2);
    expect(totals.postedUsd).toBeCloseTo(build.posted_usd, 2);
    expect(totals.spreadUsd).toBeCloseTo(build.posted_usd - build.landed_usd, 2);
    expect(totals.expectedTodayUsd).toBeCloseTo(build.expected_today_usd, 2);
    expect(totals.expectedTripUsd).toBeCloseTo(build.expected_trip_usd, 2);
    expect(sumBuys([])).toEqual({ rows: 0, clearsAlone: 0, landedUsd: 0, postedUsd: 0, spreadUsd: 0, expectedTodayUsd: 0, expectedTripUsd: 0 });
  });
  it("counts rows per exit shop, most first", () => {
    expect(shopCounts([...LISTED_ROWS, buyRow({ card_id: 2, exit_shop: "hareruya_mtg" })])).toEqual([
      { shop: "hareruya_mtg", rows: 3 },
      { shop: "cardrush", rows: 2 },
    ]);
    expect(shopCounts(LISTED_ROWS)).toEqual([
      { shop: "cardrush", rows: 2 },
      { shop: "hareruya_mtg", rows: 2 },
    ]);
  });
  it("names a shop whose rows are all held, at zero listed rows", () => {
    const cardrushOnly = LISTED_ROWS.filter((r) => r.exit_shop === "cardrush");
    expect(shopCounts(cardrushOnly)).toEqual([{ shop: "cardrush", rows: 2 }]);
    // Every held row of the fixture exits at Hareruya.
    expect(shopCounts(cardrushOnly, HELD_ROWS)).toEqual([
      { shop: "cardrush", rows: 2 },
      { shop: "hareruya_mtg", rows: 0 },
    ]);
    // Held rows never add to a listed count.
    expect(shopCounts(LISTED_ROWS, HELD_ROWS)).toEqual(shopCounts(LISTED_ROWS));
  });
});

describe("series", () => {
  it("reads the build's series and gathers them per shop and language", () => {
    const { series, unreadable } = parseSeries(SERIES);
    expect(unreadable).toBe(0);
    expect(series).toHaveLength(7);
    const groups = seriesGroups(series);
    expect(groups.map((g) => g.key)).toEqual(["cardrush:en", "cardrush:jp", "hareruya_mtg:en", "hareruya_mtg:jp"]);
    const cardrushEn = groups[0];
    expect(cardrushEn.finishes.map((s) => [s.foil, s.bids, seriesChange(s)])).toEqual([
      [false, 4000, -30],
      [true, 5500, 1800],
    ]);
    expect(cardrushEn.stale).toBe(false);
    // No previous build to compare with: no change, not a change of zero.
    expect(seriesChange(groups[1].finishes[0])).toBeNull();
    const hareruyaJp = groups[3];
    expect(hareruyaJp).toMatchObject({ stale: true, ageHours: 50.4, readAt: "2026-06-08T00:36:00Z", staleBids: 8000 });
    expect(cardrushEn.staleBids).toBe(0);
  });
  it("counts the stale bids of a series a pass wrote only part of", () => {
    const groups = seriesGroups(parseSeries([
      { shop: "hareruya_mtg", language: "en", foil: false, bids: 8000, stale: false, stale_bids: 310, read_at: "2026-06-09T01:30:00Z", age_hours: 25.5 },
      { shop: "hareruya_mtg", language: "en", foil: true, bids: 3000, stale: false, stale_bids: 12, read_at: "2026-06-09T01:30:00Z", age_hours: 25.5 },
    ]).series);
    expect(groups[0]).toMatchObject({ stale: false, staleBids: 322 });
  });
  it("marks a group stale when either finish is, at its oldest read", () => {
    const groups = seriesGroups(parseSeries([
      { shop: "cardrush", language: "EN", foil: true, bids: 10, stale: false, read_at: "2026-06-10T00:18:00Z", age_hours: 2.7 },
      { shop: "cardrush", language: "en", foil: false, bids: 10, stale: true, read_at: "2026-06-07T00:18:00Z", age_hours: 74.7 },
    ]).series);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ key: "cardrush:en", stale: true, ageHours: 74.7, readAt: "2026-06-07T00:18:00Z" });
    expect(groups[0].finishes.map((s) => s.foil)).toEqual([false, true]);
  });
  it("counts an entry it cannot read and leaves it out", () => {
    const { series, unreadable } = parseSeries([
      SERIES[0],
      { shop: "cardrush", language: "en", foil: "foil", bids: 10, stale: false },
      { shop: "cardrush", language: "en", foil: true, bids: "10", stale: false },
      { shop: "cardrush", language: "en", foil: true, bids: 10 },
      { language: "en", foil: true, bids: 10, stale: false },
      null,
      "cardrush",
    ]);
    expect(series).toHaveLength(1);
    expect(unreadable).toBe(6);
  });
  it("fills what an entry may leave out", () => {
    const { series } = parseSeries([{ shop: "cardrush", language: "jp", foil: false, bids: 5, stale: false, read_at: "garbage" }]);
    expect(series[0]).toEqual({
      shop: "cardrush", language: "jp", foil: false, bids: 5, previousBids: null, readAt: null, ageHours: null, stale: false, staleBids: 0, listRows: 0, heldStaleRows: 0,
    });
  });
  it("reads an absent or misshapen series column without throwing", () => {
    expect(parseSeries(null)).toEqual({ series: [], unreadable: 0 });
    expect(parseSeries(undefined)).toEqual({ series: [], unreadable: 0 });
    expect(parseSeries([])).toEqual({ series: [], unreadable: 0 });
    expect(parseSeries({ shop: "cardrush" })).toEqual({ series: [], unreadable: 1 });
  });
});

describe("US sales tax", () => {
  const usJpBuys = (dict: Record<string, string>) => Object.entries(dict).filter(([k]) => k.startsWith("usJpBuys."));
  const fill = (text: string, params: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, k) => params[k] ?? `{${k}}`);

  it("reads the rate from the build: a percent for a taxed build, nothing for a zero rate", () => {
    expect(taxPercent(buildRow().us_tax_rate)).toBe("5");
    expect(taxPercent(TAX_EXEMPT_BUILD.us_tax_rate)).toBeNull();
    expect(taxPercent(0.0625)).toBe("6.25");
    expect(taxPercent(0.08875)).toBe("8.875");
    expect(taxPercent(0.1)).toBe("10");
    // A real rate never rounds to "no tax".
    expect(taxPercent(0.00004)).toBe("0.004");
    expect(taxPercent(-0.05)).toBeNull();
    expect(taxPercent(Number.NaN)).toBeNull();
    expect(taxPercent(null)).toBeNull();
    expect(taxPercent(undefined)).toBeNull();
  });
  it("has landed cost equal to the entry in a build that adds no tax", () => {
    expect(TAX_EXEMPT_ROW.landed_usd).toBe(TAX_EXEMPT_ROW.entry_usd);
    expect(TAX_EXEMPT_BUILD.landed_usd).toBe(TAX_EXEMPT_ROW.landed_usd);
  });
  it("says no sales tax is added for a zero rate and never prints 0%, in both languages", () => {
    for (const dict of [en, ja] as Record<string, string>[]) {
      for (const key of ["usJpBuys.rulesNoteNoTax", "usJpBuys.landedTitleNoTax", "usJpBuys.landedAloneTitleNoTax"]) {
        expect(dict[key]).toBeTruthy();
        expect(dict[key]).not.toContain("{tax}");
        expect(dict[key]).not.toMatch(/\d\s?%/);
      }
    }
    expect(en["usJpBuys.rulesNoteNoTax"]).toContain("No sales tax is added, so landed cost is the US entry price");
    expect(en["usJpBuys.landedTitleNoTax"]).toContain("No sales tax is added");
    expect(en["usJpBuys.landedAloneTitleNoTax"]).toContain("No sales tax is added");
    expect(ja["usJpBuys.rulesNoteNoTax"]).toContain("売上税は加えていません");
  });
  it("keeps the percent wording for a build that stores a rate", () => {
    const tax = taxPercent(buildRow().us_tax_rate)!;
    expect(fill(en["usJpBuys.rulesNote"], { tax })).toContain("plus 5% sales tax");
    expect(fill(en["usJpBuys.landedTitle"], { tax })).toContain("plus 5% US sales tax");
    expect(fill(en["usJpBuys.landedAloneTitle"], { tax })).toContain("plus 5% sales tax");
    expect(fill(ja["usJpBuys.rulesNote"], { tax })).toContain("売上税5%");
    for (const dict of [en, ja] as Record<string, string>[]) {
      for (const key of ["usJpBuys.rulesNote", "usJpBuys.landedTitle", "usJpBuys.landedAloneTitle"]) {
        expect(dict[key]).toContain("{tax}%");
      }
    }
  });
  it("states no fixed rate anywhere on the page: every percent is a figure read from the build", () => {
    for (const dict of [en, ja] as Record<string, string>[]) {
      const fixed = usJpBuys(dict).filter(([, text]) => /\d\s?[%％]/.test(text));
      expect(fixed).toEqual([]);
    }
  });
});

describe("heldBanners", () => {
  const groups = seriesGroups(parseSeries(SERIES).series);
  const staleJp = { key: "hareruya_mtg:jp", shop: "hareruya_mtg", language: "jp", stale: true, seriesStale: true, readAt: "2026-06-08T00:36:00Z", ageHours: 50.4 };
  it("raises one banner per shop and language with held rows, counting stale and guard rows apart", () => {
    expect(heldBanners(groups, HELD_ROWS)).toEqual([
      // The 3x row and the big card both exit at Hareruya in English.
      { key: "hareruya_mtg:en", shop: "hareruya_mtg", language: "en", stale: false, seriesStale: false, readAt: null, ageHours: null, staleRows: 0, guardRows: 2 },
      { ...staleJp, staleRows: 2, guardRows: 0 },
    ]);
  });
  it("counts exactly the rows heldRowsOf gives for the banner", () => {
    const held = [...HELD_ROWS, BIG_CARD_OLD_BID, buyRow({ card_id: 8, held_reason: "bid_over_own_ask", exit_shop: "hareruya_mtg", language: "JP" })];
    const banners = heldBanners(groups, held);
    for (const b of banners) {
      expect(ids(heldRowsOf(held, b.key))).toHaveLength(b.staleRows + b.guardRows);
    }
    expect(ids(heldRowsOf(held, "hareruya_mtg:jp"))).toEqual([1201, 1202, 8]);
    expect(heldRowsOf(held, "cardrush:en")).toEqual([]);
  });
  it("accounts for every held row exactly once", () => {
    const banners = heldBanners(groups, [...HELD_ROWS, BIG_CARD_OLD_BID]);
    expect(banners.reduce((n, b) => n + b.staleRows + b.guardRows, 0)).toBe(HELD_ROWS.length + 1);
  });
  it("puts a guard-held row at a stale shop and language on the same banner", () => {
    const guardAtJp = buyRow({ card_id: 8, held_reason: "bid_over_own_ask", exit_shop: "hareruya_mtg", language: "JP" });
    const out = heldBanners(groups, [...HELD_ROWS.filter((r) => r.held_reason === "bid_stale"), guardAtJp]);
    expect(out).toEqual([{ ...staleJp, staleRows: 2, guardRows: 1 }]);
  });
  it("raises a stale series that holds no row", () => {
    expect(heldBanners(groups, [])).toEqual([{ ...staleJp, staleRows: 0, guardRows: 0 }]);
  });
  it("raises held stale rows even when the build names no stale series", () => {
    const out = heldBanners([], HELD_ROWS.filter((r) => r.held_reason === "bid_stale"));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: "hareruya_mtg:jp", stale: true, seriesStale: false, staleRows: 2, guardRows: 0, readAt: "2026-06-08T00:36:00.000000+00:00" });
    expect(out[0].ageHours).toBeCloseTo(50.4, 1);
  });
  it("tells a series read in time with some old bids from a series that is stale as a whole", () => {
    // A pass wrote only part of Hareruya English: the series' newest read is
    // 25.5 hours before the build, 40 of its bids are older than the line,
    // and one clearing row rests on a bid read 98 hours before the build.
    const partial = seriesGroups(parseSeries(SERIES.filter((s) => !s.stale).map((s) =>
      s.shop === "hareruya_mtg" && s.language === "en" && !s.foil ? { ...s, stale_bids: 40, held_stale_rows: 1 } : s)).series);
    const onOldBid = buyRow({ card_id: 9, held_reason: "bid_stale", exit_shop: "hareruya_mtg", bid_observed_at: before(98) });
    const [banner] = heldBanners(partial, [onOldBid]);
    expect(banner).toMatchObject({ key: "hareruya_mtg:en", stale: true, seriesStale: false, staleRows: 1, guardRows: 0 });
    // The age is the held row's own, not the series' read time.
    expect(banner.ageHours).toBeCloseTo(98, 6);
    expect(partial.find((g) => g.key === "hareruya_mtg:en")).toMatchObject({ stale: false, ageHours: 25.5, staleBids: 40 });
  });
  it("does not call a shop and language stale for a big card resting on an old bid", () => {
    const fresh = seriesGroups(parseSeries(SERIES.filter((s) => !s.stale)).series);
    expect(heldBanners(fresh, [BIG_CARD_OLD_BID])).toEqual([
      { key: "hareruya_mtg:en", shop: "hareruya_mtg", language: "en", stale: false, seriesStale: false, readAt: null, ageHours: null, staleRows: 0, guardRows: 1 },
    ]);
  });
  it("raises nothing when every series is fresh and no row is held", () => {
    const fresh = seriesGroups(parseSeries(SERIES.filter((s) => !s.stale)).series);
    expect(heldBanners(fresh, [])).toEqual([]);
  });
});

describe("build counts and retention", () => {
  it("reads one count and refuses a misshapen column", () => {
    expect(countOf(buildRow().counts, "candidates_read")).toBe(50000);
    expect(countOf(buildRow().counts, "absent")).toBeNull();
    expect(countOf(null, "candidates_read")).toBeNull();
    expect(countOf([1, 2], "0")).toBeNull();
    expect(countOf({ candidates_read: "50000" }, "candidates_read")).toBeNull();
  });
  it("reads the four-week retention back from the rows", () => {
    // The fixtures' own invented retention, at either shop's invented share.
    expect(impliedRetention(ALL_ROWS)).toBe(0.8);
    expect(impliedRetention([CHEAP_ROW])).toBe(0.8);
    expect(impliedRetention([NO_SALE_ROW])).toBe(0.8);
    expect(impliedRetention([])).toBeNull();
    expect(impliedRetention([buyRow({ paid_share: 0 })])).toBeNull();
  });
});

describe("labels", () => {
  it("knows the backend vocabulary and nothing else", () => {
    expect(US_JP_LABELS).toEqual([
      "needs_basket", "cardrush_foil", "cardrush_cut_loses", "thin_cushion", "wide_cushion", "new_bid", "bid_cut", "no_recent_sale",
    ]);
    expect(isKnownLabel("bid_cut")).toBe(true);
    expect(isKnownLabel("untitled_link")).toBe(false);
  });
});

describe("formatting", () => {
  it("signs a count's change", () => {
    expect(formatSignedCount(1800, "en")).toBe("+1,800");
    expect(formatSignedCount(-4321, "en")).toBe("-4,321");
    expect(formatSignedCount(0, "en")).toBe("0");
  });
  it("writes a fraction as a percent", () => {
    expect(percentOf(0.875)).toBe("87.5");
    expect(percentOf(0.9)).toBe("90");
    expect(percentOf(0.2502)).toBe("25");
  });
  it("writes the stored cushion, a percent already, without scaling it again", () => {
    // What the backend stores: CushionPct(0.0611) is 6.11.
    expect(formatStoredPercent(6.11)).toBe("6.1");
    expect(formatStoredPercent(CHEAP_ROW.cushion_pct)).toBe("41.8");
    expect(formatStoredPercent(24.46)).toBe("24.5");
    expect(formatStoredPercent(-3.92)).toBe("-3.9");
    expect(formatStoredPercent(30)).toBe("30");
    expect(formatStoredPercent(-0.04)).toBe("0");
  });
  it("never shows the catalog's UNKNOWN card number", () => {
    expect(displayCardNumber("212")).toBe("212");
    expect(displayCardNumber("UNKNOWN")).toBeNull();
    expect(displayCardNumber(null)).toBeNull();
    expect(displayCardNumber("  ")).toBeNull();
  });
  it("links a TCGplayer product only for a plain numeric id", () => {
    expect(tcgplayerProductUrl("100001")).toBe("https://www.tcgplayer.com/product/100001");
    expect(tcgplayerProductUrl(null)).toBeNull();
    expect(tcgplayerProductUrl("100001/../x")).toBeNull();
    expect(tcgplayerProductUrl("javascript:alert(1)")).toBeNull();
  });
});
