// Shaping for the US to Japan buys view (backend #2769, migration 000717).
//
// The backend job build-mtg-us-jp-buys writes one build a day: MTG cards
// whose posted bid at a Japanese exit shop (Hareruya, Cardrush) clears the
// bar on the landed US cost, under the operator's fixed rules (backend
// docs/mtg_us_jp_buys.md). Every money figure here is the backend's; this
// module only filters, sorts, sums and labels.
//
// The view and its tables do not exist until that migration is applied, so
// the read treats a missing relation as "no build yet" (isMissingRelation).

import { platformUrl } from "@/lib/platform-url";

// Why a stored row is outside the list. The database constrains the column to
// these four; the type stays a string so a reason added later still renders.
export const HELD_REASONS = ["bid_stale", "bid_over_3x", "bid_over_own_ask", "big_card"] as const;
export type UsJpHeldReason = (typeof HELD_REASONS)[number];

export const ENTRY_SOURCES = ["sold_median", "lowest_listing", "median_listing"] as const;
export type UsJpEntrySource = (typeof ENTRY_SOURCES)[number];

// The label vocabulary of the backend rules (internal/mtgusjpbuys). A label
// outside it renders as its raw text.
export const US_JP_LABELS = [
  "needs_basket",
  "cardrush_foil",
  "cardrush_cut_loses",
  "thin_cushion",
  "wide_cushion",
  "new_bid",
  "bid_cut",
  "no_recent_sale",
] as const;
export type UsJpLabel = (typeof US_JP_LABELS)[number];

export function isKnownLabel(label: string): label is UsJpLabel {
  return (US_JP_LABELS as readonly string[]).includes(label);
}

export function isKnownHeldReason(reason: string): reason is UsJpHeldReason {
  return (HELD_REASONS as readonly string[]).includes(reason);
}

// One row of mtg_us_jp_buys_v, exactly as PostgREST returns it: numeric
// columns as JSON numbers, timestamptz as ISO strings with an offset
// ("2026-06-10T03:00:00.123456+00:00"), date as "YYYY-MM-DD".
export interface UsJpBuyRow {
  build_id: number;
  built_at: string;
  card_id: number;
  // null for a listed row.
  held_reason: string | null;
  name: string;
  set_code: string;
  card_number: string | null;
  language: string;
  is_foil: boolean;
  foil_type: string | null;
  art_type: string | null;
  misc_info: string | null;
  exit_shop: string;
  bid_jpy: number;
  bid_usd: number;
  bid_observed_at: string;
  bid_listing_url: string | null;
  // The start of the run in which the bid has stood at or above today's
  // price. bid_held_censored is true only where that run reaches the start of
  // the shop's bid archive: the bid has stood at least that long and possibly
  // longer. False with a start is an exact start. Both history pairs are null
  // when the build could not read the bid history (build.history_read false).
  bid_held_since: string | null;
  bid_held_censored: boolean;
  bid_changed_at: string | null;
  bid_prev_jpy: number | null;
  other_shop: string | null;
  other_bid_jpy: number | null;
  other_bid_observed_at: string | null;
  tcgplayer_product_id: string | null;
  entry_usd: number;
  entry_source: string;
  sold_median_usd: number | null;
  sold_window_days: number | null;
  last_sale: string | null;
  latest_sold_usd: number | null;
  lowest_listing_usd: number;
  lowest_shipped_usd: number | null;
  // Always set on a row whose entry_source is median_listing.
  median_listing_usd: number | null;
  entry_observed_at: string;
  listing_count: number;
  copies_listed: number;
  sales_60d: number;
  landed_usd: number;
  landed_alone_usd: number | null;
  clears_alone: boolean;
  spread_usd: number;
  // A PERCENT of the bid, to two places, not a fraction: 6.11 means the bid
  // can fall 6.11% and the row still clears the bar (backend CushionPct).
  // Negative on a held row under the bar.
  cushion_pct: number;
  // A fraction: 0.9 means the shop paid 90% of its posted bids.
  paid_share: number;
  expected_today_usd: number;
  expected_trip_usd: number;
  labels: string[];
  first_seen_at: string;
  multiple: number;
}

export const US_JP_BUY_COLS = [
  "build_id", "built_at", "card_id", "held_reason", "name", "set_code", "card_number", "language",
  "is_foil", "foil_type", "art_type", "misc_info", "exit_shop", "bid_jpy", "bid_usd",
  "bid_observed_at", "bid_listing_url", "bid_held_since", "bid_held_censored", "bid_changed_at",
  "bid_prev_jpy", "other_shop", "other_bid_jpy", "other_bid_observed_at", "tcgplayer_product_id",
  "entry_usd", "entry_source", "sold_median_usd", "sold_window_days", "last_sale",
  "latest_sold_usd", "lowest_listing_usd", "lowest_shipped_usd", "median_listing_usd",
  "entry_observed_at", "listing_count", "copies_listed", "sales_60d", "landed_usd",
  "landed_alone_usd", "clears_alone", "spread_usd", "cushion_pct", "paid_share",
  "expected_today_usd", "expected_trip_usd", "labels", "first_seen_at", "multiple",
].join(",");

// One row of mtg_us_jp_buy_builds. counts and series are jsonb, so their
// shape is the backend's word and not the database's: read them through
// parseSeries and countOf, never directly.
export interface UsJpBuildRow {
  build_id: number;
  built_at: string;
  rules_version: string;
  fx_jpy_usd: number;
  fx_observed_at: string;
  // A fraction, as the build stored it. Zero when the build adds no sales
  // tax, and then landed cost is the entry price. Read it through taxPercent:
  // the page states no rate of its own.
  us_tax_rate: number;
  lines: number;
  lines_alone: number;
  held: number;
  landed_usd: number;
  posted_usd: number;
  expected_today_usd: number;
  expected_trip_usd: number;
  counts: unknown;
  series: unknown;
  entry_oldest_read: string | null;
  history_read: boolean;
}

export const US_JP_BUILD_COLS =
  "build_id,built_at,rules_version,fx_jpy_usd,fx_observed_at,us_tax_rate,lines,lines_alone,held," +
  "landed_usd,posted_usd,expected_today_usd,expected_trip_usd,counts,series,entry_oldest_read,history_read";

// PostgREST answers a relation it does not know with PGRST205 (schema cache)
// and Postgres with 42P01. Before migration 000717 is applied that is the
// expected state of this page, not a failure. Nothing else counts: a missing
// column, a permission error or a timeout must stay an error.
const MISSING_RELATION_CODES = new Set(["PGRST205", "42P01"]);

export function isMissingRelation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && MISSING_RELATION_CODES.has(code.toUpperCase());
}

// The build is stale past this: the job runs once a day, so 30 hours is a
// missed run plus slack.
export const STALE_BUILD_HOURS = 30;

// The US price side and the exchange rate are marked when the build read them
// this long after they were written.
export const STALE_INPUT_HOURS = 48;

// A bid read longer than this before the build is past the operator's stale
// line (backend StaleBidHours). The backend decides what is held; the page
// only marks such a bid wherever it shows one, because a row held as a big
// card can rest on an old bid and neither its held_reason nor its labels say
// so.
export const STALE_BID_HOURS = 36;

// A row is new when it was first stored within this window before the build.
// Builds are a day apart, so 12 hours means "first stored in this build" and
// leaves yesterday's rows out however the job's start time drifts.
export const NEW_WINDOW_HOURS = 12;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

// Hours from one instant to a later one, or null when either does not parse.
export function hoursBetween(earlier: string | null | undefined, later: string | null | undefined): number | null {
  if (!earlier || !later) return null;
  const from = Date.parse(earlier);
  const to = Date.parse(later);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return (to - from) / HOUR_MS;
}

export function isStaleBuild(builtAt: string, now: number = Date.now()): boolean {
  const built = Date.parse(builtAt);
  return Number.isFinite(built) && (now - built) / HOUR_MS > STALE_BUILD_HOURS;
}

export function isStaleInput(readAt: string | null | undefined, builtAt: string): boolean {
  const hours = hoursBetween(readAt, builtAt);
  return hours != null && hours > STALE_INPUT_HOURS;
}

// Hours from a read to the build that used it, never negative: a read stamped
// after the build is no age at all. null when either time does not parse.
export function ageAtBuild(readAt: string | null | undefined, builtAt: string): number | null {
  const hours = hoursBetween(readAt, builtAt);
  return hours == null ? null : Math.max(0, hours);
}

// Hours from the read of the row's exit bid to the build.
export function bidAgeHours(row: Pick<UsJpBuyRow, "bid_observed_at" | "built_at">): number | null {
  return ageAtBuild(row.bid_observed_at, row.built_at);
}

// Hours from the read of the row's US entry price to the build.
export function entryAgeHours(row: Pick<UsJpBuyRow, "entry_observed_at" | "built_at">): number | null {
  return ageAtBuild(row.entry_observed_at, row.built_at);
}

// True when the row's exit bid was read more than STALE_BID_HOURS before the
// build, whatever the row is held for.
export function isStaleBid(row: Pick<UsJpBuyRow, "bid_observed_at" | "built_at">): boolean {
  const hours = bidAgeHours(row);
  return hours != null && hours > STALE_BID_HOURS;
}

// The build's US sales tax as a percent for display ("5", "6.25"), or null
// when the build added none: a stored rate of zero is worded as "no sales tax
// is added" and never as "plus 0%". Four significant digits, so a real rate
// never rounds to zero.
export function taxPercent(rate: number | null | undefined): string | null {
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) return null;
  return String(Number((rate * 100).toPrecision(4)));
}

// True when the other shop's bid, shown beside the exit bid, was read more
// than STALE_BID_HOURS before the build. False when there is none.
export function isStaleOtherBid(row: Pick<UsJpBuyRow, "other_bid_observed_at" | "built_at">): boolean {
  const hours = ageAtBuild(row.other_bid_observed_at, row.built_at);
  return hours != null && hours > STALE_BID_HOURS;
}

// A listed row the build stored for the first time. first_seen_at is the
// card's earliest appearance in any recent build, listed or held, so:
//   - a held row is never new: it is stored, not listed, and a badge on it
//     would say it joined a list it is not on;
//   - a row that was held in an earlier build and lists today is not new
//     either. The backend keeps no date of first listing.
export function isNewBuy(row: Pick<UsJpBuyRow, "first_seen_at" | "built_at" | "held_reason">): boolean {
  if (row.held_reason != null) return false;
  const hours = hoursBetween(row.first_seen_at, row.built_at);
  return hours != null && hours < NEW_WINDOW_HOURS;
}

// Whole days from an instant to the build, never negative.
function wholeDays(earlier: string | null, builtAt: string): number | null {
  const hours = hoursBetween(earlier, builtAt);
  if (hours == null) return null;
  return Math.max(0, Math.floor((hours * HOUR_MS) / DAY_MS));
}

export interface BidHeld {
  days: number;
  // True when the run reaches the start of the shop's bid archive: the bid
  // has stood at least this many days.
  minimum: boolean;
}

// How long the bid has stood at or above today's price, counted to the build
// time. null when the build has no history for the row.
export function bidHeld(row: Pick<UsJpBuyRow, "bid_held_since" | "bid_held_censored" | "built_at">): BidHeld | null {
  const days = wholeDays(row.bid_held_since, row.built_at);
  return days == null ? null : { days, minimum: row.bid_held_censored };
}

export interface BidChange {
  kind: "cut" | "raised" | "posted";
  prevJpy: number | null;
  days: number;
}

// The bid's last change, counted to the build time: cut or raised from a
// previous price, or posted when the history shows no price before it.
//
// The backend always stores bid_changed_at for a known run: the earliest read
// at today's price. With no previous price that is a posting date only when
// the run has a known start. On a censored run it is the start of the shop's
// bid archive, where the bid may have stood at this price for any time
// before: nothing is known about a change, so nothing is said. The "N+ days"
// of bidHeld already carries what is known.
export function bidChange(
  row: Pick<UsJpBuyRow, "bid_changed_at" | "bid_prev_jpy" | "bid_jpy" | "bid_held_censored" | "built_at">,
): BidChange | null {
  const days = wholeDays(row.bid_changed_at, row.built_at);
  if (days == null) return null;
  if (row.bid_prev_jpy == null) return row.bid_held_censored ? null : { kind: "posted", prevJpy: null, days };
  if (row.bid_prev_jpy === row.bid_jpy) return null;
  return { kind: row.bid_prev_jpy > row.bid_jpy ? "cut" : "raised", prevJpy: row.bid_prev_jpy, days };
}

export type UsJpFinish = "all" | "foil" | "nonfoil";
export type UsJpSort = "spread" | "multiple" | "trip" | "newest" | "held";

export interface UsJpFilter {
  shop: string | null;
  finish: UsJpFinish;
  clearsAloneOnly: boolean;
  search: string;
  sort: UsJpSort;
}

// The view opens on this. It hides nothing: every row that clears is shown,
// "clears bought alone" is opt-in, and there is no entry-price floor in this
// module at all (operator decision; the backend applies none either).
export const DEFAULT_US_JP_FILTER: UsJpFilter = {
  shop: null,
  finish: "all",
  clearsAloneOnly: false,
  search: "",
  sort: "spread",
};

export function partitionBuys(rows: readonly UsJpBuyRow[]): { listed: UsJpBuyRow[]; held: UsJpBuyRow[] } {
  const listed: UsJpBuyRow[] = [];
  const held: UsJpBuyRow[] = [];
  for (const r of rows) (r.held_reason == null ? listed : held).push(r);
  return { listed, held };
}

function parseOr(value: string | null, fallback: number): number {
  if (!value) return fallback;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : fallback;
}

export function filterBuys(rows: readonly UsJpBuyRow[], f: UsJpFilter): UsJpBuyRow[] {
  const q = f.search.trim().toLowerCase();
  const kept = rows.filter((r) => {
    if (f.shop && r.exit_shop !== f.shop) return false;
    if (f.finish === "foil" && !r.is_foil) return false;
    if (f.finish === "nonfoil" && r.is_foil) return false;
    if (f.clearsAloneOnly && !r.clears_alone) return false;
    if (q) {
      const hay = `${r.name} ${r.set_code} ${r.card_number ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const bySpread = (a: UsJpBuyRow, b: UsJpBuyRow) => b.spread_usd - a.spread_usd;
  const tie = (a: UsJpBuyRow, b: UsJpBuyRow) => a.card_id - b.card_id;
  const order: Record<UsJpSort, (a: UsJpBuyRow, b: UsJpBuyRow) => number> = {
    spread: (a, b) => bySpread(a, b) || tie(a, b),
    multiple: (a, b) => b.multiple - a.multiple || bySpread(a, b) || tie(a, b),
    trip: (a, b) => b.expected_trip_usd - a.expected_trip_usd || bySpread(a, b) || tie(a, b),
    newest: (a, b) => parseOr(b.first_seen_at, 0) - parseOr(a.first_seen_at, 0) || bySpread(a, b) || tie(a, b),
    // Earliest start first; a row with no history sorts last. On the same
    // start a censored run is the longer one, since its start is a minimum.
    held: (a, b) =>
      parseOr(a.bid_held_since, Infinity) - parseOr(b.bid_held_since, Infinity)
      || Number(b.bid_held_censored) - Number(a.bid_held_censored)
      || bySpread(a, b)
      || tie(a, b),
  };
  return kept.sort(order[f.sort]);
}

export interface UsJpTotals {
  rows: number;
  clearsAlone: number;
  landedUsd: number;
  postedUsd: number;
  spreadUsd: number;
  expectedTodayUsd: number;
  expectedTripUsd: number;
}

// Totals over a set of rows, one copy per card, for the rows a filter left.
export function sumBuys(rows: readonly UsJpBuyRow[]): UsJpTotals {
  const out: UsJpTotals = { rows: rows.length, clearsAlone: 0, landedUsd: 0, postedUsd: 0, spreadUsd: 0, expectedTodayUsd: 0, expectedTripUsd: 0 };
  for (const r of rows) {
    if (r.clears_alone) out.clearsAlone += 1;
    out.landedUsd += r.landed_usd;
    out.postedUsd += r.bid_usd;
    out.spreadUsd += r.spread_usd;
    out.expectedTodayUsd += r.expected_today_usd;
    out.expectedTripUsd += r.expected_trip_usd;
  }
  return out;
}

export interface UsJpShopCount {
  shop: string;
  rows: number;
}

// Each exit shop with its count of listed rows, most rows first. A shop whose
// rows are all held (a series that went stale as a whole) is still named, at
// zero, so its held rows can be narrowed to like any other shop's.
export function shopCounts(listed: readonly UsJpBuyRow[], held: readonly UsJpBuyRow[] = []): UsJpShopCount[] {
  const counts = new Map<string, number>();
  for (const r of listed) counts.set(r.exit_shop, (counts.get(r.exit_shop) ?? 0) + 1);
  for (const r of held) if (!counts.has(r.exit_shop)) counts.set(r.exit_shop, 0);
  return [...counts.entries()]
    .map(([shop, n]) => ({ shop, rows: n }))
    .sort((a, b) => b.rows - a.rows || a.shop.localeCompare(b.shop));
}

export interface UsJpHeldGroup {
  reason: string;
  rows: UsJpBuyRow[];
}

// Held rows grouped by reason: the known reasons in their fixed order, then
// any other reason by name. Row order inside a group is the caller's.
export function heldGroups(held: readonly UsJpBuyRow[]): UsJpHeldGroup[] {
  const by = new Map<string, UsJpBuyRow[]>();
  for (const r of held) {
    const reason = r.held_reason ?? "";
    const list = by.get(reason);
    if (list) list.push(r);
    else by.set(reason, [r]);
  }
  const rank = (reason: string) => {
    const i = (HELD_REASONS as readonly string[]).indexOf(reason);
    return i === -1 ? HELD_REASONS.length : i;
  };
  return [...by.entries()]
    .map(([reason, rows]) => ({ reason, rows }))
    .sort((a, b) => rank(a.reason) - rank(b.reason) || a.reason.localeCompare(b.reason));
}

// One bid series of a build: every candidate bid at one shop, in one card
// language and one finish, not only the bids that reached the list.
export interface UsJpSeries {
  shop: string;
  language: string;
  foil: boolean;
  bids: number;
  previousBids: number | null;
  readAt: string | null;
  ageHours: number | null;
  stale: boolean;
  // Bids of the series past the stale line. Above zero with stale false after
  // a pass that wrote only part of the series.
  staleBids: number;
  listRows: number;
  heldStaleRows: number;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

// Reads builds.series. An entry without a shop, language, finish, bid count
// or stale flag is counted as unreadable and left out, so the view can say a
// series is missing instead of drawing a wrong chip.
export function parseSeries(raw: unknown): { series: UsJpSeries[]; unreadable: number } {
  if (!Array.isArray(raw)) return { series: [], unreadable: raw == null ? 0 : 1 };
  const series: UsJpSeries[] = [];
  let unreadable = 0;
  for (const item of raw) {
    const o = (item ?? {}) as Record<string, unknown>;
    const bids = finite(o.bids);
    if (
      typeof item !== "object" || item === null
      || typeof o.shop !== "string" || o.shop === ""
      || typeof o.language !== "string" || o.language === ""
      || typeof o.foil !== "boolean"
      || typeof o.stale !== "boolean"
      || bids == null
    ) {
      unreadable += 1;
      continue;
    }
    const readAt = typeof o.read_at === "string" && Number.isFinite(Date.parse(o.read_at)) ? o.read_at : null;
    series.push({
      shop: o.shop,
      language: o.language.trim().toLowerCase(),
      foil: o.foil,
      bids,
      previousBids: finite(o.previous_bids),
      readAt,
      ageHours: finite(o.age_hours),
      stale: o.stale,
      staleBids: finite(o.stale_bids) ?? 0,
      listRows: finite(o.list_rows) ?? 0,
      heldStaleRows: finite(o.held_stale_rows) ?? 0,
    });
  }
  return { series, unreadable };
}

// The series' bid count against the previous build, as a plain difference.
// null when there was no previous build to compare with. The alert threshold
// on this movement lives in the backend notice, not here.
export function seriesChange(s: Pick<UsJpSeries, "bids" | "previousBids">): number | null {
  return s.previousBids == null ? null : s.bids - s.previousBids;
}

export interface UsJpSeriesGroup {
  key: string;
  shop: string;
  language: string;
  // The oldest read and the greatest age among the group's finishes.
  readAt: string | null;
  ageHours: number | null;
  stale: boolean;
  // Bids past the stale line across the group's finishes.
  staleBids: number;
  finishes: UsJpSeries[];
}

export function seriesKey(shop: string, language: string): string {
  return `${shop}:${language.trim().toLowerCase()}`;
}

// Series gathered per shop and language, non-foil before foil, ordered by
// shop then language.
export function seriesGroups(series: readonly UsJpSeries[]): UsJpSeriesGroup[] {
  const by = new Map<string, UsJpSeriesGroup>();
  for (const s of series) {
    const key = seriesKey(s.shop, s.language);
    const g = by.get(key) ?? { key, shop: s.shop, language: s.language, readAt: null, ageHours: null, stale: false, staleBids: 0, finishes: [] };
    g.finishes.push(s);
    g.stale = g.stale || s.stale;
    g.staleBids += s.staleBids;
    if (s.readAt && (!g.readAt || Date.parse(s.readAt) < Date.parse(g.readAt))) g.readAt = s.readAt;
    if (s.ageHours != null && (g.ageHours == null || s.ageHours > g.ageHours)) g.ageHours = s.ageHours;
    by.set(key, g);
  }
  const groups = [...by.values()];
  for (const g of groups) g.finishes.sort((a, b) => Number(a.foil) - Number(b.foil));
  return groups.sort((a, b) => a.shop.localeCompare(b.shop) || a.language.localeCompare(b.language));
}

export interface UsJpHeldBanner {
  key: string;
  shop: string;
  language: string;
  // The build marked the series stale, or a row of it is held as bid_stale.
  stale: boolean;
  // The build marked the series itself stale: its newest read was past the
  // stale line. False with stale true is a series that was read in time while
  // some of its bids were not, after a pass that wrote only part of it, and
  // the age below is then the oldest held row's and not the series'.
  seriesStale: boolean;
  readAt: string | null;
  ageHours: number | null;
  // Rows of this build held back as bid_stale at this shop and language.
  staleRows: number;
  // Rows held back there for any other reason: a guard, or a big card.
  guardRows: number;
}

// One banner per shop and language that the list is missing something from:
// every series the build marked stale, and every shop and language with a
// held row, whether a stale bid or a guard held it. Held rows are outside the
// table, so the banner is what says they exist. The counts are taken from
// every stored held row at the shop and language, whatever the list's filters
// are: heldRowsOf gives exactly those rows, which is what a banner's control
// opens.
export function heldBanners(groups: readonly UsJpSeriesGroup[], held: readonly UsJpBuyRow[]): UsJpHeldBanner[] {
  const out = new Map<string, UsJpHeldBanner>();
  const staleSeries = new Set<string>();
  for (const g of groups) {
    if (!g.stale) continue;
    staleSeries.add(g.key);
    out.set(g.key, { key: g.key, shop: g.shop, language: g.language, stale: true, seriesStale: true, readAt: g.readAt, ageHours: g.ageHours, staleRows: 0, guardRows: 0 });
  }
  for (const r of held) {
    const key = seriesKey(r.exit_shop, r.language);
    const b = out.get(key)
      ?? { key, shop: r.exit_shop, language: r.language.trim().toLowerCase(), stale: false, seriesStale: false, readAt: null, ageHours: null, staleRows: 0, guardRows: 0 };
    if (r.held_reason === "bid_stale") {
      b.stale = true;
      b.staleRows += 1;
      // The series as a whole was read in time (or the build names none), so
      // the age is these rows' own: the oldest read among them.
      if (!staleSeries.has(key)) {
        const age = bidAgeHours(r);
        if (age != null && (b.ageHours == null || age > b.ageHours)) {
          b.ageHours = age;
          b.readAt = r.bid_observed_at;
        }
      }
    } else {
      b.guardRows += 1;
    }
    out.set(key, b);
  }
  return [...out.values()].sort((a, b) => a.shop.localeCompare(b.shop) || a.language.localeCompare(b.language));
}

// The held rows one banner counts: every held row at its shop and language.
export function heldRowsOf(held: readonly UsJpBuyRow[], bannerKey: string): UsJpBuyRow[] {
  return held.filter((r) => seriesKey(r.exit_shop, r.language) === bannerKey);
}

// One entry of builds.counts (a decision reason or candidates_read), or null
// when the build did not record it.
export function countOf(counts: unknown, key: string): number | null {
  if (!counts || typeof counts !== "object" || Array.isArray(counts)) return null;
  return finite((counts as Record<string, unknown>)[key]);
}

// The four-week retention the build applied, read back from its own rows:
// expected_trip_usd = bid_usd * retention * paid_share - landed_usd. The
// median over the rows absorbs the rounding of the stored figures. null when
// no row can say. The constant itself is the backend's and is not copied here.
export function impliedRetention(rows: readonly UsJpBuyRow[]): number | null {
  const values: number[] = [];
  for (const r of rows) {
    const base = r.bid_usd * r.paid_share;
    if (!(base > 0)) continue;
    const v = (r.expected_trip_usd + r.landed_usd) / base;
    if (Number.isFinite(v) && v > 0) values.push(v);
  }
  if (values.length === 0) return null;
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  const median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
  return Math.round(median * 100) / 100;
}

// "+120", "-8,049", "0": a count's change, signed.
export function formatSignedCount(n: number, locale?: string): string {
  const abs = Math.abs(n).toLocaleString(locale);
  return n > 0 ? `+${abs}` : n < 0 ? `-${abs}` : "0";
}

// A fraction as a percent with at most one decimal: 0.875 -> "87.5", 0.9 -> "90".
export function percentOf(fraction: number): string {
  return String(Math.round(fraction * 1000) / 10);
}

// A stored percent with at most one decimal: 6.11 -> "6.1", -3.92 -> "-3.9".
// For cushion_pct, which the backend stores as a percent already.
export function formatStoredPercent(percent: number): string {
  const rounded = Math.round(percent * 10) / 10;
  return String(rounded === 0 ? 0 : rounded);
}

// The card number for display; the catalog writes "UNKNOWN" for none.
export function displayCardNumber(cardNumber: string | null | undefined): string | null {
  const n = cardNumber?.trim();
  return n && n !== "UNKNOWN" ? n : null;
}

// The TCGplayer product page for a stored product id, only when the id is the
// plain number TCGplayer uses.
export function tcgplayerProductUrl(productId: string | null | undefined): string | null {
  const id = productId?.trim();
  return id && /^\d+$/.test(id) ? platformUrl("tcgplayer", id) : null;
}
