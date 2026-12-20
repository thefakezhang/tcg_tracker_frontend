// Shaping for the Japan shop deals view (backend #3200, migration 000711;
// rules trip6-v3 with held stock, days of supply and the Card Kingdom exit,
// backend #3272, migration 000720; rules trip6-v4, what a copy realizes on
// TCGplayer capped at the price it would be listed at, backend #3394,
// migration 000726; rules trip6-v5, that price worked from the competing
// TCGplayer listings themselves, backend #3395, migration 000730).
//
// The backend job build-mtg-jp-deals writes one build twice a day: Near Mint
// asks at the twelve Japanese MTG shops we read that clear a US exit, under
// the backend's buying rules (backend
// docs/mtg_jp_shop_deals.md). Every number here is the backend's; this module
// only filters, sorts and labels.

export type JpDealAnchorSource =
  | "tcgplayer_sold"
  | "tcgplayer_sold_exclusive"
  | "ebay_sold_130point"
  | "manapool_sold";

// Where a line is expected to sell. Builds before trip6-v3 had one exit.
export type JpDealExit = "tcgplayer" | "cardkingdom";

// Why TCGplayer is not an exit for a card, null when it is one. no_live_ask
// (trip6-v4): no TCGplayer listing of the card was read recently, so there is
// no price to list the copies at.
export type JpDealTcgplayerGap = "under_floor" | "stale_sale" | "thin_sales" | "no_sale_30d" | "no_price" | "no_live_ask";

// Which rule set a line's TCGplayer list price (trip6-v4): a cent under the
// cheapest TCGplayer copy, or the floor at a share of the sales estimate.
// From trip6-v5 (backend migration 000730) also "playset", a cent under the
// PLAYSET_COPIES-th competing copy counted from the cheapest (the playset rule
// for that many or more of your copies, or the floor yielding to that many
// competing copies listed under it), and "estimate", the sales estimate in
// full where competitors list fewer than PLAYSET_COPIES copies.
export type JpDealListBasis = "cheapest" | "estimate_floor" | "playset" | "estimate";

const LIST_BASES: ReadonlySet<string> = new Set<JpDealListBasis>(["cheapest", "estimate_floor", "playset", "estimate"]);

// Card Kingdom's bid against the card's own US price. Only "ok" can be an exit
// or carry a profit figure.
export type JpDealCardKingdomCheck = "ok" | "conflict" | "unchecked";

// How the shop's listing agrees with the catalog row it is bound to.
export type JpDealIdentityBasis = "numbered" | "single_row" | "variant_settles" | "unread";

// One row of mtg_jp_shop_deals_v. numeric columns arrive from PostgREST as
// JSON numbers. ask_observed_at, cardkingdom_bid_at and us_listing_read_at are
// "timestamp without time zone" columns holding UTC, so they arrive with no
// zone designator: read them through utcIso, never Date.parse directly.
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
  // The TCGplayer sold anchor. Null on a trip6-v3 line whose card has no sold
  // evidence (tcgplayer_gap says why); never null before trip6-v3.
  anchor_usd: number | null;
  anchor_source: JpDealAnchorSource | null;
  anchor_window_days: number | null;
  anchor_last_sale: string | null;
  // What one copy leaves at the line's exit, and that less the ask.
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

  // The columns below exist from migration 000720 on and are selected only for
  // a build whose rules version has them (hasV3Columns), so they are absent on
  // an older build's row.
  exit_channel?: JpDealExit;
  // Stored whenever there is an anchor, also when TCGplayer is not an exit.
  tcgplayer_net_usd?: number | null;
  tcgplayer_gap?: JpDealTcgplayerGap | null;
  // Card Kingdom's cash buylist bid read within 36 hours of the build.
  cardkingdom_bid_usd?: number | null;
  cardkingdom_qty_buying?: number | null;
  cardkingdom_bid_at?: string | null;
  cardkingdom_url?: string | null;
  cardkingdom_net_usd?: number | null;
  cardkingdom_check?: JpDealCardKingdomCheck | null;
  // Both null unless the check is ok: a conflicting bid never reads as profit.
  cardkingdom_profit_usd?: number | null;
  cardkingdom_over_tcgplayer_usd?: number | null;
  // TCGplayer's cheapest delivered listing, kept only when read within 36 hours.
  us_low_ask_usd?: number | null;
  cardkingdom_over_us_low?: boolean | null;
  us_listing_read_at?: string | null;
  held_qty?: number | null;
  us_supply_qty?: number | null;
  us_days_of_supply?: number | null;
  identity_basis?: JpDealIdentityBasis | null;

  // The columns below exist from migration 000726 on (rules trip6-v4) and are
  // selected only for a build whose rules version has them (hasV4Columns).
  // The price the copies would be listed at on TCGplayer, null with no anchor
  // or no recent listing read; whether it is the lower of it and 85% of the
  // anchor, and so what a copy realizes (tcgplayer_net_usd is then its net);
  // and the sales estimate its floor came from.
  tcgplayer_list_usd?: number | null;
  tcgplayer_list_basis?: JpDealListBasis | null;
  tcgplayer_list_binds?: boolean | null;
  tcgplayer_sales_estimate_usd?: number | null;
  // The rest of the price chain, set whenever there is an anchor: 85% of the
  // sold price (the realization discount), and the price used, the lower of
  // that and the list price, whose net tcgplayer_net_usd is.
  tcgplayer_realized_usd?: number | null;
  tcgplayer_exit_usd?: number | null;
}

// The column list of mtg_jp_shop_deals_v before migration 000720. Never add to
// it: it is what a trip6-v1 or trip6-v2 build is read with, on a database that
// may not have the newer columns.
export const JP_DEAL_COLS_V2 = [
  "build_id", "built_at", "card_id", "name", "set_code", "card_number", "language", "is_foil",
  "foil_type", "art_type", "misc_info", "location_id", "shop", "condition_id", "condition_code",
  "listing_url", "price_jpy", "ask_usd", "ask_observed_at", "available_quantity", "anchor_usd",
  "anchor_source", "anchor_window_days", "anchor_last_sale", "net_usd", "profit_usd", "copies",
  "copy_cap", "sales_60d", "sell_through_60d", "japan_exclusive", "first_seen_at", "rechecked_at",
].join(",");

// The view's columns from migration 000720 on (rules trip6-v3). Never add to
// it either: it is what a trip6-v3 build is read with.
export const JP_DEAL_COLS_V3 = [
  JP_DEAL_COLS_V2,
  "exit_channel", "tcgplayer_net_usd", "tcgplayer_gap", "cardkingdom_bid_usd", "cardkingdom_qty_buying",
  "cardkingdom_bid_at", "cardkingdom_url", "cardkingdom_net_usd", "cardkingdom_check",
  "cardkingdom_profit_usd", "cardkingdom_over_tcgplayer_usd", "us_low_ask_usd", "cardkingdom_over_us_low",
  "us_listing_read_at", "held_qty", "us_supply_qty", "us_days_of_supply", "identity_basis",
].join(",");

// The view's columns from migration 000726 on (rules trip6-v4): the price
// chain the page shows, stored by the backend so the page works out no rule.
export const JP_DEAL_COLS = [
  JP_DEAL_COLS_V3,
  "tcgplayer_list_usd", "tcgplayer_list_basis", "tcgplayer_list_binds", "tcgplayer_sales_estimate_usd",
  "tcgplayer_exit_usd", "tcgplayer_realized_usd",
].join(",");

// The rules versions written before migration 000720, and before 000726. A
// build of a later version can only exist after its migration (its INSERT
// names the new columns), so choosing the column lists by the build's rules
// version means the page never names a column the database lacks, and can
// ship before the backend does.
const RULES_BEFORE_000720: ReadonlySet<string> = new Set(["trip6-v1", "trip6-v2"]);
const RULES_BEFORE_000726: ReadonlySet<string> = new Set([...RULES_BEFORE_000720, "trip6-v3"]);
const RULES_BEFORE_DEPTH: ReadonlySet<string> = new Set([...RULES_BEFORE_000726, "trip6-v4"]);

// True when a build of this rules version carries the 000720 columns, its
// Card Kingdom totals and its holds: its lines are read with JP_DEAL_COLS_V3
// or later and its row with JP_DEAL_BUILD_COLS, an older build's with the _V2
// lists.
export function hasV3Columns(rulesVersion: string | null | undefined): boolean {
  return !!rulesVersion && !RULES_BEFORE_000720.has(rulesVersion);
}

// True when a build of this rules version carries the 000726 columns, the
// TCGplayer list price: its lines are read with JP_DEAL_COLS.
export function hasV4Columns(rulesVersion: string | null | undefined): boolean {
  return !!rulesVersion && !RULES_BEFORE_000726.has(rulesVersion);
}

// True when a build of this rules version worked its list prices from the
// competing TCGplayer listings the backend stores (trip6-v5, backend #3395):
// its lines read with the same columns as a trip6-v4 build, and only the
// rules note words the list price differently.
export function usesListingDepth(rulesVersion: string | null | undefined): boolean {
  return !!rulesVersion && !RULES_BEFORE_DEPTH.has(rulesVersion);
}

// What PostgREST answers when a read names a column or a relation the
// database does not have. The page then reads again with the older lists: a
// trip6-v3 build can outlive its columns when migration 000720 is rolled back
// (the down migration keeps every build whose lines all have a sold anchor).
// Narrower than use-query's classifier, which also names functions and embeds.
const MISSING_SCHEMA_CODES: ReadonlySet<string> = new Set([
  "42703", // undefined_column
  "42P01", // undefined_table
  "PGRST204", // column not found in the schema cache
  "PGRST205", // relation not found in the schema cache
]);

export function isMissingSchema(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && MISSING_SCHEMA_CODES.has(code);
}

// How many times the held-back asks are read before the page says the read
// failed. The page resolves with the deals either way, so nothing else
// retries it; the note carries a Retry for what a second attempt cannot fix.
export const HOLDS_READ_ATTEMPTS = 2;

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
  // The part of the totals whose exit is Card Kingdom (migration 000720):
  // absent on a row read with the older column list.
  cardkingdom_lines?: number;
  cardkingdom_copies?: number;
  cardkingdom_cost_jpy?: number;
  cardkingdom_profit_usd?: number;
}

// The builds table's columns before migration 000720. The newest build is
// always read with this list first, because its rules version is not known
// until it has been read.
export const JP_DEAL_BUILD_COLS_V2 =
  "build_id,built_at,rules_version,fx_jpy_usd,lines,copies,cost_jpy,profit_usd,shop_oldest_read,counts";

export const JP_DEAL_BUILD_COLS =
  `${JP_DEAL_BUILD_COLS_V2},cardkingdom_lines,cardkingdom_copies,cardkingdom_cost_jpy,cardkingdom_profit_usd`;

// Why a build held an ask back although it clears the bar.
export type JpDealHoldReason =
  | "other_finish"
  | "foreign_marker"
  | "numberless_ambiguous"
  | "title_unread"
  | "cardkingdom_conflict"
  | "cardkingdom_unchecked";

// One row of mtg_jp_shop_deal_holds_v (migration 000720): an ask that clears
// the bar but that a check stopped. Never in a build's totals.
export interface JpDealHoldRow {
  build_id: number;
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
  reason: JpDealHoldReason;
  // The exit that would carry the ask, and what one copy would show there if
  // the hold did not apply. Mostly false: that is why it is held.
  exit_channel: JpDealExit;
  net_usd: number;
  profit_usd: number;
  cardkingdom_bid_usd: number | null;
  cardkingdom_url: string | null;
  // The US price a Card Kingdom bid was compared with.
  us_reference_usd: number | null;
}

export const JP_DEAL_HOLD_COLS = [
  "build_id", "card_id", "name", "set_code", "card_number", "language", "is_foil", "foil_type",
  "art_type", "misc_info", "location_id", "shop", "condition_id", "condition_code", "listing_url",
  "price_jpy", "ask_usd", "ask_observed_at", "reason", "exit_channel", "net_usd", "profit_usd",
  "cardkingdom_bid_usd", "cardkingdom_url", "us_reference_usd",
].join(",");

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

// TCGplayer's listing figures (supply, and so days of supply) are marked when
// they were read this long before the build. mtg_card_liquidity keeps the
// highest figure it has seen with no date of its own, so the line stores the
// newest metrics read beside it (backend MaxUSListingAge).
export const STALE_US_LISTING_HOURS = 36;

// A line is "fast" when the US supply clears in this many days or less at the
// 60-day sales rate. A filter only: no line is removed for being slow.
export const FAST_SUPPLY_DAYS = 90;

// The backend's trip6-v3 constants that the page's wording quotes
// (internal/mtgjpdeals/rules.go). Wording only: no figure on a line is
// computed from them, every figure is the backend's.
export const CK_BID_HOLD = 0.9; // allowed for the bid falling before the copies arrive
export const CK_CONDITION_KEEP = 0.9; // allowed for Card Kingdom's grading
export const CK_POSTAGE_PER_COPY_USD = 0.35; // postage a copy
export const CK_MAX_BID_OVER_US = 1.5; // a bid above this multiple of the US price is a conflict
export const CK_MAX_BID_AGE_HOURS = 36; // a bid older than this at the build is not read
export const TCGPLAYER_FLOOR_USD = 5; // the marketplace floor under which TCGplayer is not an exit
// The backend's trip6-v4 constants the wording quotes (internal/mtgjpdeals/listprice.go, rules.go).
export const LIST_ESTIMATE_FLOOR = 0.9; // the list price is never under this share of the sales estimate
// The backend's trip6-v5 constant the wording quotes (internal/mtgjpdeals/listprice.go PlaysetCopies).
export const PLAYSET_COPIES = 4; // the copies a playset buyer wants: the playset rule counts competing copies to it
export const TCGPLAYER_REALIZATION = 0.85; // the share of the sold value a copy realizes, unless the list price is lower

// A build's profit as the summary prints it: the total, and its two exits
// apart, in whole dollars. The TCGplayer part is the rounded total less the
// rounded Card Kingdom part, so that the two parts shown beside the total
// always add up to it (100.4 and 50.7 would otherwise read $100, $50, $51).
export function splitExitProfit(totalUsd: number, cardKingdomUsd: number): { total: number; tcgplayer: number; cardKingdom: number } {
  const total = Math.round(totalUsd);
  const cardKingdom = Math.round(cardKingdomUsd);
  return { total, tcgplayer: total - cardKingdom, cardKingdom };
}

// The percentages the rules note prints, derived so that the three cannot
// drift apart: 81% of the bid is kept, after 10% for the bid moving and 10%
// for grading.
export function cardKingdomWording(): { keepPct: number; bidLossPct: number; gradingPct: number } {
  return {
    keepPct: Math.round(CK_BID_HOLD * CK_CONDITION_KEEP * 100),
    bidLossPct: Math.round((1 - CK_BID_HOLD) * 100),
    gradingPct: Math.round((1 - CK_CONDITION_KEEP) * 100),
  };
}

const HOUR_MS = 3_600_000;

// A timestamp as an instant. PostgREST renders a "timestamp without time zone"
// column with no zone designator ("2026-01-02T03:04:05.678901"), and
// Date.parse reads such a string as LOCAL time, which moved every read time on
// this page by the viewer's UTC offset. The backend writes those columns in
// UTC, so a missing zone means UTC.
// A bare date ("2026-01-02") has no time to zone and is returned unchanged.
export function utcIso(ts: string): string {
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(ts)) return ts;
  return /(Z|[+-]\d{2}(:?\d{2})?)$/i.test(ts.slice(10)) ? ts : `${ts}Z`;
}

function hoursBetween(earlier: string, later: string): number {
  return (Date.parse(utcIso(later)) - Date.parse(utcIso(earlier))) / HOUR_MS;
}

export function isNewDeal(row: Pick<JpDealRow, "first_seen_at" | "built_at">): boolean {
  return hoursBetween(row.first_seen_at, row.built_at) < NEW_WINDOW_HOURS;
}

export function isStaleRead(readAt: string | null | undefined, builtAt: string): boolean {
  return !!readAt && hoursBetween(readAt, builtAt) > STALE_READ_HOURS;
}

export function isStaleBuild(builtAt: string, now: number = Date.now()): boolean {
  return (now - Date.parse(utcIso(builtAt))) / HOUR_MS > STALE_BUILD_HOURS;
}

export function isStaleUsListing(readAt: string | null | undefined, builtAt: string): boolean {
  return !!readAt && hoursBetween(readAt, builtAt) > STALE_US_LISTING_HOURS;
}

// What a line says about its TCGplayer list price (trip6-v4). "binds": the
// copies would be listed under 85% of the sold anchor, so the list price is
// what a copy realizes; "above": 85% of the anchor stands, and the list price
// is shown beside it. "none": no list price (a build before trip6-v4, no
// anchor, or no recent listing read).
export type JpDealListPrice =
  | { kind: "none" }
  | { kind: "binds" | "above"; list: number; basis: JpDealListBasis; estimate: number | null };

// What a figure on the page already includes, so that whether the 85% was
// taken is never a guess. "after_85": the 85% realization of the sold price,
// then TCGplayer's fees (and, for a profit, the ask); "after_list": the list
// price was lower than 85% of sold and is used in full, so only the fees (and
// the ask) come off; "cardkingdom": Card Kingdom's own allowances, not the
// 85%. Every line before trip6-v4 is "after_85" on TCGplayer.
export type JpDealStage = "after_85" | "after_list" | "cardkingdom";

export function stageOf(row: Pick<JpDealRow, "exit_channel" | "tcgplayer_list_binds">): JpDealStage {
  if (dealExit(row) === "cardkingdom") return "cardkingdom";
  return row.tcgplayer_list_binds ? "after_list" : "after_85";
}

// A line's TCGplayer price chain, every figure the backend's: the sold price
// (before the 85%), 85% of it, the list price, the price used (the lower of
// the two, naming which) and the net per copy. The figures a build does not
// carry are null: before trip6-v4 only the sold price and the net.
export interface JpDealChain {
  sold: number | null;
  realized: number | null;
  list: JpDealListPrice;
  used: number | null;
  usedIs: "list" | "realized" | null;
  net: number | null;
  stage: Exclude<JpDealStage, "cardkingdom">;
}

export function chainOf(row: JpDealRow): JpDealChain {
  const list = listPriceOf(row);
  const used = row.tcgplayer_exit_usd ?? null;
  return {
    sold: row.anchor_usd,
    realized: row.tcgplayer_realized_usd ?? null,
    list,
    used,
    usedIs: used == null ? null : list.kind === "binds" ? "list" : "realized",
    net: row.tcgplayer_net_usd ?? (dealExit(row) === "tcgplayer" ? row.net_usd : null),
    stage: row.tcgplayer_list_binds ? "after_list" : "after_85",
  };
}

// The price a line's copies sell at on TCGplayer, as the wording quotes it
// beside the TCGplayer net: the list price where it binds, else the sold
// anchor; null when there is neither.
export function tcgplayerSellsAt(
  row: Pick<JpDealRow, "anchor_usd" | "tcgplayer_list_usd" | "tcgplayer_list_binds">,
): number | null {
  return row.tcgplayer_list_binds && row.tcgplayer_list_usd != null ? row.tcgplayer_list_usd : row.anchor_usd;
}

export function listPriceOf(
  row: Pick<JpDealRow, "tcgplayer_list_usd" | "tcgplayer_list_basis" | "tcgplayer_list_binds" | "tcgplayer_sales_estimate_usd">,
): JpDealListPrice {
  const list = row.tcgplayer_list_usd;
  if (list == null || row.tcgplayer_list_binds == null) return { kind: "none" };
  return {
    kind: row.tcgplayer_list_binds ? "binds" : "above",
    list,
    basis: row.tcgplayer_list_basis && LIST_BASES.has(row.tcgplayer_list_basis) ? row.tcgplayer_list_basis : "cheapest",
    estimate: row.tcgplayer_sales_estimate_usd ?? null,
  };
}

// Whether a "playset" list price sits under the sales estimate's floor, so
// that it is there because PLAYSET_COPIES competing copies are listed under
// the floor and the floor gave way to them, rather than because the playset
// rule raised it (over the floor). The floor is the backend's: the share of
// the estimate rounded up to the cent. Wording only.
export function playsetUnderFloor(list: Exclude<JpDealListPrice, { kind: "none" }>): boolean {
  if (list.basis !== "playset" || list.estimate == null) return false;
  const floorCents = Math.ceil(Math.round(LIST_ESTIMATE_FLOOR * list.estimate * 100 * 1e6) / 1e6);
  return Math.round(list.list * 100) < floorCents;
}

// A line's exit. A build before trip6-v3 had one, and its rows carry no column.
export function dealExit(row: Pick<JpDealRow, "exit_channel">): JpDealExit {
  return row.exit_channel === "cardkingdom" ? "cardkingdom" : "tcgplayer";
}

export function isFastSupply(row: Pick<JpDealRow, "us_days_of_supply">): boolean {
  return row.us_days_of_supply != null && row.us_days_of_supply <= FAST_SUPPLY_DAYS;
}

// What the days-of-supply cell says. "days" carries the figure and the two
// numbers behind it; "no_sales" is a supply figure with no sale in 60 days
// (the backend stores no days figure then); "unknown" is no supply figure.
export type JpDealSupply =
  | { kind: "days"; days: number; supply: number | null; sales: number | null }
  | { kind: "no_sales"; supply: number }
  | { kind: "unknown" };

export function supplyOf(row: Pick<JpDealRow, "us_days_of_supply" | "us_supply_qty" | "sales_60d">): JpDealSupply {
  if (row.us_days_of_supply != null) {
    return { kind: "days", days: row.us_days_of_supply, supply: row.us_supply_qty ?? null, sales: row.sales_60d ?? null };
  }
  if (row.us_supply_qty != null) return { kind: "no_sales", supply: row.us_supply_qty };
  return { kind: "unknown" };
}

// What a line says about Card Kingdom, with the backend figures the sentence
// shows. A profit sentence exists only when the bid's check is ok: a
// conflicting or unchecked bid is named as such and never as money.
export type JpDealCkNote =
  // No fresh Card Kingdom bid (always the case before trip6-v3).
  | { kind: "none" }
  // The bid is above 1.5 times the card's own US price: not counted.
  | { kind: "conflict"; bid: number }
  // There is no US price to compare the bid with: not counted.
  | { kind: "unchecked"; bid: number }
  // A Card Kingdom line on a card TCGplayer could also sell.
  | { kind: "exit_beats"; by: number }
  // A Card Kingdom line on a card that sells on TCGplayer under the $5 floor.
  // anchor is the price the TCGplayer net is of: the sold price, or the list
  // price when it was used (listUsed).
  | { kind: "exit_under_floor"; tcgplayerNet: number; anchor: number; cardkingdomNet: number; listUsed: boolean }
  // A Card Kingdom line on a card with no TCGplayer exit; the gap says why.
  | { kind: "exit_only"; gap: JpDealTcgplayerGap | null }
  // A TCGplayer line although Card Kingdom nets more a copy: the card's
  // TCGplayer plan earns more over its copies.
  | { kind: "beats_fewer_copies"; by: number; qtyBuying: number | null; copies: number }
  // A TCGplayer line; Card Kingdom would also clear the ask, for less.
  | { kind: "covers_ask"; by: number }
  // A TCGplayer line; Card Kingdom's net is under the ask.
  | { kind: "under_ask"; by: number };

const cents = (n: number) => Math.round(n * 100) / 100;

// cardCopies is the copies the build lists for the whole card, across shops
// (copiesByCard): the copy cap and Card Kingdom's quantity are per card, so
// that is the figure its quantity is compared with.
export function ckNote(row: JpDealRow, cardCopies: number = row.copies): JpDealCkNote {
  const bid = row.cardkingdom_bid_usd;
  if (bid == null) return { kind: "none" };
  if (row.cardkingdom_check === "conflict") return { kind: "conflict", bid };
  if (row.cardkingdom_check === "unchecked") return { kind: "unchecked", bid };
  const ckNet = row.cardkingdom_net_usd;
  if (row.cardkingdom_check !== "ok" || ckNet == null) return { kind: "none" };

  // "Beats" is always the difference of the two per-copy nets, whichever exit
  // the plan chose. The view computes it; the fallback is the same subtraction.
  const tcgNet = row.tcgplayer_net_usd ?? null;
  const over = row.cardkingdom_over_tcgplayer_usd ?? (tcgNet != null ? cents(ckNet - tcgNet) : null);

  if (dealExit(row) === "cardkingdom") {
    // A list price that binds is what the net is of (trip6-v4), so the price
    // named beside it is the list price.
    const exitUsd = tcgplayerSellsAt(row);
    if (row.tcgplayer_gap === "under_floor" && tcgNet != null && exitUsd != null) {
      return { kind: "exit_under_floor", tcgplayerNet: tcgNet, anchor: exitUsd, cardkingdomNet: ckNet, listUsed: !!row.tcgplayer_list_binds };
    }
    if (row.tcgplayer_gap != null || tcgNet == null) return { kind: "exit_only", gap: row.tcgplayer_gap ?? null };
    // The plan rule gives a tie to TCGplayer, so a Card Kingdom line on a card
    // TCGplayer could sell always nets more a copy; if a row ever disagrees,
    // say nothing rather than print a false "beats".
    return over != null && over > 0 ? { kind: "exit_beats", by: over } : { kind: "none" };
  }

  if (over != null && over > 0) {
    return { kind: "beats_fewer_copies", by: over, qtyBuying: row.cardkingdom_qty_buying ?? null, copies: cardCopies };
  }
  const profit = row.cardkingdom_profit_usd ?? cents(ckNet - row.ask_usd);
  return profit >= 0 ? { kind: "covers_ask", by: profit } : { kind: "under_ask", by: -profit };
}

// The copies each card has on the list, across its shops.
export function copiesByCard(rows: readonly Pick<JpDealRow, "card_id" | "copies">[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const r of rows) out.set(r.card_id, (out.get(r.card_id) ?? 0) + r.copies);
  return out;
}

export type JpDealSort = "profit" | "total" | "newest" | "ask" | "supply";

export interface JpDealFilter {
  shop: string | null;
  search: string;
  newOnly: boolean;
  // Only lines at FAST_SUPPLY_DAYS of supply or less; a line with no figure is not fast.
  fastOnly: boolean;
  // Only lines whose exit is Card Kingdom.
  ckOnly: boolean;
  sort: JpDealSort;
}

type Identified = Pick<JpDealRow, "name" | "set_code" | "card_number" | "shop">;

function matchesShopAndSearch(r: Identified, shop: string | null, q: string): boolean {
  if (shop && r.shop !== shop) return false;
  return !q || `${r.name} ${r.set_code} ${r.card_number}`.toLowerCase().includes(q);
}

type Keyed = Pick<JpDealRow, "card_id" | "location_id" | "condition_id" | "profit_usd">;
const byProfit = (a: Keyed, b: Keyed) => b.profit_usd - a.profit_usd;
const byKey = (a: Keyed, b: Keyed) =>
  a.card_id - b.card_id || a.location_id - b.location_id || a.condition_id - b.condition_id;

export function filterDeals(rows: readonly JpDealRow[], f: JpDealFilter): JpDealRow[] {
  const q = f.search.trim().toLowerCase();
  const kept = rows.filter((r) => {
    if (!matchesShopAndSearch(r, f.shop, q)) return false;
    if (f.newOnly && !isNewDeal(r)) return false;
    if (f.fastOnly && !isFastSupply(r)) return false;
    if (f.ckOnly && dealExit(r) !== "cardkingdom") return false;
    return true;
  });
  // Fewest days of supply first; a line with no figure goes last.
  const bySupply = (a: JpDealRow, b: JpDealRow) => {
    const x = a.us_days_of_supply ?? null;
    const y = b.us_days_of_supply ?? null;
    if (x == null || y == null) return (x == null ? 1 : 0) - (y == null ? 1 : 0);
    return x - y;
  };
  const order: Record<JpDealSort, (a: JpDealRow, b: JpDealRow) => number> = {
    profit: (a, b) => byProfit(a, b) || byKey(a, b),
    total: (a, b) => b.profit_usd * b.copies - a.profit_usd * a.copies || byProfit(a, b) || byKey(a, b),
    newest: (a, b) => Date.parse(b.first_seen_at) - Date.parse(a.first_seen_at) || byProfit(a, b) || byKey(a, b),
    ask: (a, b) => a.price_jpy - b.price_jpy || byProfit(a, b) || byKey(a, b),
    supply: (a, b) => bySupply(a, b) || byProfit(a, b) || byKey(a, b),
  };
  return kept.sort(order[f.sort]);
}

// The held-back asks for the shop and search in force, the largest would-be
// profit first: the most tempting line is the one most worth a look.
export function filterHolds(holds: readonly JpDealHoldRow[], f: Pick<JpDealFilter, "shop" | "search">): JpDealHoldRow[] {
  const q = f.search.trim().toLowerCase();
  return holds.filter((h) => matchesShopAndSearch(h, f.shop, q)).sort((a, b) => byProfit(a, b) || byKey(a, b));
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
