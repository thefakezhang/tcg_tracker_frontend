// Rows shaped exactly as PostgREST returns mtg_us_jp_buy_builds and
// mtg_us_jp_buys_v (backend migration 000717): numeric columns as JSON
// numbers, timestamptz with microseconds and a "+00:00" offset, date as
// "YYYY-MM-DD", text[] as an array. The build's series entries are the Go
// job's JSON, so their times are RFC 3339 with a "Z".
//
// Everything here is invented: the card names, set codes, card and product
// ids, links, prices, counts, read times, the exchange rate and the rules
// version. None of it was read from a build. This repository is public, so a
// fixture must never be copied from real rows (docs/us_japan_buys.md).
//
// The figures are kept consistent with each other so the totals and the
// read-back retention can be tested: a yen is $0.0065, the taxed build adds
// 5% to the entry, the paid shares are 0.95 at Hareruya and 0.9 at Cardrush,
// and the four-week retention is 0.8. Those shares and that retention are
// invented too; the real ones are the backend's, and the page reads them from
// the rows.
//
// One build of four listed rows and four held rows. TAX_EXEMPT_BUILD and
// TAX_EXEMPT_ROW are a build that stores a rate of zero. The Hareruya Japanese
// series missed its pass and was read 50.4 hours before the build, so its two
// clearing rows are held as bid_stale.
import type { UsJpBuildRow, UsJpBuyRow } from "./mtg-us-jp-buys";

export const BUILT_AT = "2026-06-10T03:00:00.400000+00:00";

// When each shop's bids were read, before the build.
const CARDRUSH_READ = "2026-06-10T00:18:00.000000+00:00"; // 2.7 hours
const HARERUYA_EN_READ = "2026-06-09T01:30:00.000000+00:00"; // 25.5 hours
const STALE_READ = "2026-06-08T00:36:00.000000+00:00"; // 50.4 hours, Hareruya Japanese
const ENTRY_READ = "2026-06-09T08:57:36.000000+00:00"; // 18.04 hours

export function buyRow(over: Partial<UsJpBuyRow> = {}): UsJpBuyRow {
  return {
    build_id: 7,
    built_at: BUILT_AT,
    card_id: 1001,
    held_reason: null,
    name: "AMBER CLOCKWORK SAGE",
    set_code: "ZZA",
    card_number: "212",
    language: "en",
    is_foil: false,
    foil_type: "STANDARD",
    art_type: "FULL_ART",
    misc_info: "UNKNOWN",
    exit_shop: "cardrush",
    bid_jpy: 15000,
    bid_usd: 97.5,
    bid_observed_at: CARDRUSH_READ,
    bid_listing_url: "https://cardrush.example/buying_prices?name=Amber+Clockwork+Sage&pack_code=ZZA",
    bid_held_since: "2026-06-04T00:30:00.000000+00:00",
    bid_held_censored: false,
    bid_changed_at: "2026-06-04T00:30:00.000000+00:00",
    bid_prev_jpy: 12000,
    other_shop: "hareruya_mtg",
    other_bid_jpy: 11000,
    other_bid_observed_at: HARERUYA_EN_READ,
    tcgplayer_product_id: "100001",
    entry_usd: 50,
    entry_source: "sold_median",
    sold_median_usd: 50,
    sold_window_days: 7,
    last_sale: "2026-06-08",
    latest_sold_usd: 51.75,
    lowest_listing_usd: 48.5,
    lowest_shipped_usd: 51.2,
    median_listing_usd: 54.1,
    entry_observed_at: ENTRY_READ,
    listing_count: 38,
    copies_listed: 57,
    sales_60d: 21,
    landed_usd: 52.5,
    landed_alone_usd: 53.76,
    clears_alone: true,
    spread_usd: 45,
    cushion_pct: 19.23,
    paid_share: 0.9,
    expected_today_usd: 35.25,
    expected_trip_usd: 17.7,
    labels: ["new_bid"],
    first_seen_at: BUILT_AT,
    multiple: 1.86,
    ...over,
  };
}

// A $1.20 entry on a 500 yen bid: the kind of row an entry-price floor would
// remove, and the reason there is none.
export const CHEAP_ROW = buyRow({
  card_id: 1002,
  name: "MOSSGLASS SPRITE",
  set_code: "ZZB",
  card_number: "045",
  art_type: "NON_FULL_ART",
  exit_shop: "hareruya_mtg",
  bid_jpy: 500,
  bid_usd: 3.25,
  bid_observed_at: HARERUYA_EN_READ,
  bid_listing_url: "https://hareruya.example/purchase/detail/9002?lang=EN",
  bid_held_since: "2026-05-13T22:00:00.000000+00:00",
  bid_held_censored: false,
  bid_changed_at: "2026-06-07T22:30:00.000000+00:00",
  bid_prev_jpy: 900,
  other_shop: "cardrush",
  other_bid_jpy: 300,
  other_bid_observed_at: CARDRUSH_READ,
  tcgplayer_product_id: "100002",
  entry_usd: 1.2,
  sold_median_usd: 1.2,
  latest_sold_usd: 1.15,
  lowest_listing_usd: 1.05,
  lowest_shipped_usd: 2.59,
  median_listing_usd: 1.35,
  listing_count: 30,
  copies_listed: 55,
  sales_60d: 14,
  landed_usd: 1.26,
  landed_alone_usd: 2.72,
  clears_alone: false,
  spread_usd: 1.99,
  cushion_pct: 41.84,
  paid_share: 0.95,
  expected_today_usd: 1.83,
  expected_trip_usd: 1.21,
  labels: ["needs_basket", "wide_cushion", "bid_cut"],
  first_seen_at: "2026-05-22T03:00:02.000000+00:00",
  multiple: 2.58,
});

// A foil whose bid has stood at one price since the shop's bid archive began
// (2026-04-12T03:30Z): held at least that long. The backend writes such a run
// with bid_changed_at equal to bid_held_since and no previous price, because
// the earliest read at today's price is the archive's first. Its entry is the
// lowest listing, above the sold median.
export const CENSORED_ROW = buyRow({
  card_id: 1003,
  name: "LANTERN TYRANT",
  set_code: "ZZC",
  card_number: "007",
  is_foil: true,
  art_type: "NON_FULL_ART",
  exit_shop: "hareruya_mtg",
  bid_jpy: 24000,
  bid_usd: 156,
  bid_observed_at: HARERUYA_EN_READ,
  bid_listing_url: "https://hareruya.example/purchase/detail/9003?lang=EN",
  bid_held_since: "2026-04-12T03:30:00.000000+00:00",
  bid_held_censored: true,
  bid_changed_at: "2026-04-12T03:30:00.000000+00:00",
  bid_prev_jpy: null,
  other_shop: null,
  other_bid_jpy: null,
  other_bid_observed_at: null,
  tcgplayer_product_id: "100003",
  entry_usd: 98,
  entry_source: "lowest_listing",
  sold_median_usd: 95,
  sold_window_days: 14,
  last_sale: "2026-06-05",
  latest_sold_usd: 96.5,
  lowest_listing_usd: 98,
  lowest_shipped_usd: null,
  median_listing_usd: null,
  listing_count: 9,
  copies_listed: 11,
  sales_60d: 5,
  landed_usd: 102.9,
  landed_alone_usd: null,
  clears_alone: false,
  spread_usd: 53.1,
  cushion_pct: 1.06,
  paid_share: 0.95,
  expected_today_usd: 45.3,
  expected_trip_usd: 15.66,
  labels: ["needs_basket", "thin_cushion"],
  first_seen_at: "2026-05-31T03:00:03.000000+00:00",
  multiple: 1.52,
});

// A Cardrush foil with no recent US sale and no bid history at all.
export const NO_SALE_ROW = buyRow({
  card_id: 1004,
  name: "LANTERN TYRANT",
  set_code: "ZZD",
  card_number: "301",
  is_foil: true,
  misc_info: "ショーケース枠",
  bid_jpy: 10000,
  bid_usd: 65,
  bid_listing_url: "https://cardrush.example/buying_prices?name=Lantern+Tyrant&pack_code=ZZD",
  bid_held_since: null,
  bid_held_censored: false,
  bid_changed_at: null,
  bid_prev_jpy: null,
  other_shop: null,
  other_bid_jpy: null,
  other_bid_observed_at: null,
  tcgplayer_product_id: null,
  entry_usd: 30,
  entry_source: "median_listing",
  sold_median_usd: null,
  sold_window_days: null,
  last_sale: null,
  latest_sold_usd: null,
  lowest_listing_usd: 28.5,
  lowest_shipped_usd: 32,
  median_listing_usd: 30,
  listing_count: 6,
  copies_listed: 7,
  sales_60d: 3,
  landed_usd: 31.5,
  landed_alone_usd: 33.6,
  clears_alone: true,
  spread_usd: 33.5,
  cushion_pct: 27.31,
  paid_share: 0.9,
  expected_today_usd: 27,
  expected_trip_usd: 15.3,
  labels: ["cardrush_foil", "wide_cushion", "no_recent_sale"],
  first_seen_at: "2026-06-02T03:00:01.000000+00:00",
  multiple: 2.06,
});

// The base row in a build that adds no sales tax: landed cost is the entry
// price, and every figure that rests on it moves with it.
export const TAX_EXEMPT_ROW = buyRow({
  landed_usd: 50,
  landed_alone_usd: 51.2,
  spread_usd: 47.5,
  cushion_pct: 23.08,
  expected_today_usd: 37.75,
  expected_trip_usd: 20.2,
  multiple: 1.95,
});

export const LISTED_ROWS: UsJpBuyRow[] = [buyRow(), CHEAP_ROW, CENSORED_ROW, NO_SALE_ROW];

export const HELD_ROWS: UsJpBuyRow[] = [
  // What the 3x guard is for: another printing of the base card with a bid
  // hundreds of times its US price, more likely a wrong match than a deal.
  buyRow({
    card_id: 1101,
    held_reason: "bid_over_3x",
    card_number: "099",
    art_type: "NON_FULL_ART",
    exit_shop: "hareruya_mtg",
    bid_jpy: 60000,
    bid_usd: 390,
    bid_observed_at: HARERUYA_EN_READ,
    bid_listing_url: "https://hareruya.example/purchase/detail/9101?lang=EN",
    other_shop: "cardrush",
    other_bid_jpy: 10,
    other_bid_observed_at: CARDRUSH_READ,
    tcgplayer_product_id: "100101",
    entry_usd: 0.8,
    sold_median_usd: 0.8,
    latest_sold_usd: 0.88,
    lowest_listing_usd: 0.75,
    lowest_shipped_usd: 2,
    median_listing_usd: 0.95,
    landed_usd: 0.84,
    landed_alone_usd: 2.1,
    spread_usd: 389.16,
    cushion_pct: 99.68,
    paid_share: 0.95,
    expected_today_usd: 369.66,
    expected_trip_usd: 295.56,
    labels: [],
    first_seen_at: "2026-05-30T03:00:00.000000+00:00",
    multiple: 464.29,
  }),
  buyRow({
    card_id: 1201,
    held_reason: "bid_stale",
    name: "HOLLOW ORACLE",
    set_code: "ZZE",
    card_number: "028",
    language: "jp",
    art_type: "NON_FULL_ART",
    exit_shop: "hareruya_mtg",
    bid_jpy: 14000,
    bid_usd: 91,
    bid_observed_at: STALE_READ,
    bid_listing_url: "https://hareruya.example/purchase/detail/9201?lang=JP",
    other_shop: null,
    other_bid_jpy: null,
    other_bid_observed_at: null,
    tcgplayer_product_id: "100201",
    spread_usd: 38.5,
    cushion_pct: 13.46,
    paid_share: 0.95,
    expected_today_usd: 33.95,
    expected_trip_usd: 16.66,
    labels: [],
    first_seen_at: "2026-05-26T03:00:00.000000+00:00",
    multiple: 1.73,
  }),
  buyRow({
    card_id: 1202,
    held_reason: "bid_stale",
    name: "TIDEBOUND KEEP",
    set_code: "ZZF",
    card_number: "330",
    language: "jp",
    art_type: "NON_FULL_ART",
    exit_shop: "hareruya_mtg",
    bid_jpy: 5200,
    bid_usd: 33.8,
    bid_observed_at: STALE_READ,
    bid_listing_url: "https://hareruya.example/purchase/detail/9202?lang=JP",
    other_shop: null,
    other_bid_jpy: null,
    other_bid_observed_at: null,
    tcgplayer_product_id: "100202",
    entry_usd: 18,
    sold_median_usd: 18,
    latest_sold_usd: 18.4,
    lowest_listing_usd: 17.25,
    lowest_shipped_usd: 19.6,
    median_listing_usd: 19.1,
    landed_usd: 18.9,
    landed_alone_usd: 20.58,
    spread_usd: 14.9,
    cushion_pct: 16.12,
    paid_share: 0.95,
    expected_today_usd: 13.21,
    expected_trip_usd: 6.79,
    labels: [],
    first_seen_at: "2026-05-26T03:00:00.000000+00:00",
    multiple: 1.79,
  }),
  // Under the bar, held for the operator's call on its dollar margin. Its bid
  // is fresh here; BIG_CARD_OLD_BID is the same row resting on an old one.
  buyRow({
    card_id: 1301,
    held_reason: "big_card",
    name: "VOID PEARL",
    set_code: "ZZG",
    card_number: "265",
    art_type: "NON_FULL_ART",
    exit_shop: "hareruya_mtg",
    bid_jpy: 330000,
    bid_usd: 2145,
    bid_observed_at: HARERUYA_EN_READ,
    bid_listing_url: "https://hareruya.example/purchase/detail/9301?lang=EN",
    other_shop: null,
    other_bid_jpy: null,
    other_bid_observed_at: null,
    tcgplayer_product_id: "100301",
    entry_usd: 1500,
    sold_median_usd: 1500,
    latest_sold_usd: 1520,
    lowest_listing_usd: 1480,
    lowest_shipped_usd: 1505,
    median_listing_usd: 1560,
    landed_usd: 1575,
    landed_alone_usd: 1580.25,
    clears_alone: false,
    spread_usd: 570,
    cushion_pct: -10.14,
    paid_share: 0.95,
    expected_today_usd: 462.75,
    expected_trip_usd: 55.2,
    labels: [],
    first_seen_at: "2026-06-07T03:00:00.000000+00:00",
    multiple: 1.36,
  }),
];

export const ALL_ROWS: UsJpBuyRow[] = [...LISTED_ROWS, ...HELD_ROWS];

// A big card whose bid was read 50.4 hours before the build. Its held_reason
// is big_card and it carries no label, so only the read time says the bid is
// old.
export const BIG_CARD_OLD_BID: UsJpBuyRow = { ...HELD_ROWS[3], card_id: 1302, name: "VOID OPAL", card_number: "263", bid_observed_at: STALE_READ };

// The columns of mtg_us_jp_buys_v, in the order backend migration
// 000717_mtg_us_jp_buys.up.sql writes them. Kept here because the frontend
// cannot read the backend repository: a column the page selects that is not in
// this list would answer 400 for the whole page.
export const VIEW_COLUMNS_000717 = [
  "build_id", "built_at", "card_id", "held_reason", "name", "set_code", "card_number", "language",
  "is_foil", "foil_type", "art_type", "misc_info", "exit_location_id", "exit_shop", "bid_jpy",
  "bid_usd", "bid_observed_at", "bid_listing_url", "bid_held_since", "bid_held_censored",
  "bid_changed_at", "bid_prev_jpy", "other_location_id", "other_shop", "other_bid_jpy",
  "other_bid_observed_at", "tcgplayer_sku", "tcgplayer_product_id", "entry_usd", "entry_source",
  "sold_median_usd", "sold_window_days", "last_sale", "latest_sold_usd", "lowest_listing_usd",
  "lowest_shipped_usd", "median_listing_usd", "entry_observed_at", "listing_count", "copies_listed",
  "sales_60d", "landed_usd", "landed_alone_usd", "clears_alone", "spread_usd", "cushion_pct",
  "paid_share", "expected_today_usd", "expected_trip_usd", "multiple", "labels", "first_seen_at",
] as const;

// The columns of mtg_us_jp_buy_builds, from the same migration.
export const BUILD_COLUMNS_000717 = [
  "build_id", "built_at", "rules_version", "fx_jpy_usd", "fx_observed_at", "us_tax_rate", "lines",
  "lines_alone", "held", "landed_usd", "posted_usd", "expected_today_usd", "expected_trip_usd",
  "counts", "series", "entry_oldest_read", "history_read",
] as const;

export const SERIES = [
  { shop: "hareruya_mtg", language: "en", foil: false, bids: 8000, previous_bids: 7990, read_at: "2026-06-09T01:30:00Z", age_hours: 25.5, stale: false, stale_bids: 0, list_rows: 1, held_stale_rows: 0 },
  { shop: "hareruya_mtg", language: "en", foil: true, bids: 3000, previous_bids: 3000, read_at: "2026-06-09T01:30:00Z", age_hours: 25.5, stale: false, stale_bids: 0, list_rows: 1, held_stale_rows: 0 },
  { shop: "hareruya_mtg", language: "jp", foil: false, bids: 6000, previous_bids: 6000, read_at: "2026-06-08T00:36:00Z", age_hours: 50.4, stale: true, stale_bids: 6000, list_rows: 0, held_stale_rows: 2 },
  { shop: "hareruya_mtg", language: "jp", foil: true, bids: 2000, previous_bids: 2000, read_at: "2026-06-08T00:37:30Z", age_hours: 50.4, stale: true, stale_bids: 2000, list_rows: 0, held_stale_rows: 0 },
  { shop: "cardrush", language: "en", foil: false, bids: 4000, previous_bids: 4030, read_at: "2026-06-10T00:18:00Z", age_hours: 2.7, stale: false, stale_bids: 0, list_rows: 1, held_stale_rows: 0 },
  { shop: "cardrush", language: "en", foil: true, bids: 5500, previous_bids: 3700, read_at: "2026-06-10T00:18:00Z", age_hours: 2.7, stale: false, stale_bids: 0, list_rows: 1, held_stale_rows: 0 },
  { shop: "cardrush", language: "jp", foil: false, bids: 2500, previous_bids: null, read_at: "2026-06-10T00:18:00Z", age_hours: 2.7, stale: false, stale_bids: 0, list_rows: 0, held_stale_rows: 0 },
];

export function buildRow(over: Partial<UsJpBuildRow> = {}): UsJpBuildRow {
  return {
    build_id: 7,
    built_at: BUILT_AT,
    rules_version: "fixture-v1",
    fx_jpy_usd: 0.0065,
    fx_observed_at: "2026-06-09T12:00:00.000000+00:00",
    us_tax_rate: 0.05,
    lines: 4,
    lines_alone: 2,
    held: 4,
    landed_usd: 188.16,
    posted_usd: 321.75,
    expected_today_usd: 109.38,
    expected_trip_usd: 49.87,
    // Every candidate ends in exactly one reason, so they sum to candidates_read.
    counts: {
      candidates_read: 50000,
      no_exit_bid: 20000,
      no_us_entry: 7000,
      entry_identity_mismatch: 0,
      entry_stale: 500,
      thin_sales: 9000,
      thin_supply: 100,
      below_bar: 13392,
      held_bid_over_3x: 1,
      held_bid_over_own_ask: 0,
      held_bid_stale: 2,
      held_big_card: 1,
      on_list: 4,
    },
    series: SERIES,
    entry_oldest_read: ENTRY_READ,
    history_read: true,
    ...over,
  };
}

// A build that stores a rate of zero: it adds no sales tax.
export const TAX_EXEMPT_BUILD = buildRow({ us_tax_rate: 0, lines: 1, lines_alone: 1, held: 0, landed_usd: 50, posted_usd: 97.5, expected_today_usd: 37.75, expected_trip_usd: 20.2 });
