// Read models and pure helpers for the money-tied-up cards on Finances ->
// Business Health. The figures come from four backend views (migration 000729,
// backend docs/business_health.md); everything here only selects, orders and
// shapes them for display, so the arithmetic that matters stays in SQL where
// the integration tests pin it.

// The year-two target for stock held over 90 days, as a share of on-hand cost.
export const OLD_STOCK_TARGET = 0.15;

// business_trip_capital_v: one row per trip.
export interface TripCapitalRow {
  trip_id: number;
  trip_name: string;
  trip_status: string;
  started_at: string | null;
  ended_at: string | null;
  days_since_end: number | null;
  // Cash paid for the leg's lots: purchase totals plus lot-level costs
  // (shipping, fees, duty, refunds), whose part is also given alone.
  import_cost_usd: number;
  export_cost_usd: number;
  import_lot_costs_usd: number;
  export_lot_costs_usd: number;
  // The trip's own costs (trip_expenses): travel, proxy selling, shipping.
  expenses_usd: number;
  export_proceeds_usd: number;
  import_proceeds_usd: number;
  import_topup_usd: number;
  export_surplus_usd: number;
  money_in_usd: number;
  money_back_usd: number;
  tied_up_usd: number;
  stock_cost_usd: number;
  on_hand_cost_usd: number;
  import_on_hand_cost_usd: number;
  export_on_hand_cost_usd: number;
  // Stock cost = on hand + sold for money + written off ($0 exits, shortages).
  sold_cost_usd: number;
  written_off_cost_usd: number;
  sold_cost_share: number | null;
}

// business_weekly_turnover_v: the last 12 weeks, oldest first once sorted.
export interface WeeklyTurnoverRow {
  week_start: string;
  week_end: string;
  is_current_week: boolean;
  sale_rows: number;
  units: number;
  cogs_usd: number;
  import_cogs_usd: number;
  export_cogs_usd: number;
  gross_usd: number;
  fees_usd: number;
  net_proceeds_usd: number;
  reconciliation_cost_usd: number;
}

// business_stock_turnover_v: one row.
export interface StockTurnoverRow {
  on_hand_cost_usd: number;
  old_stock_cost_usd: number;
  old_stock_share: number | null;
  trailing_4w_cogs_usd: number;
  weekly_cogs_pace_usd: number;
  weeks_of_stock: number | null;
  import_on_hand_cost_usd: number;
  import_trailing_4w_cogs_usd: number;
  import_weeks_of_stock: number | null;
  export_on_hand_cost_usd: number;
  export_trailing_4w_cogs_usd: number;
  export_weeks_of_stock: number | null;
}

// business_price_band_sell_through_v: five rows per trip with import stock.
export interface PriceBandRow {
  trip_id: number;
  trip_name: string;
  started_at: string | null;
  ended_at: string | null;
  band_order: number;
  band_label: string;
  lines: number;
  units: number;
  units_sold: number;
  cost_usd: number;
  cost_sold_usd: number;
  written_off_cost_usd: number;
  on_hand_cost_usd: number;
  sold_cost_share: number | null;
}

// PostgREST serialises numeric as a JSON number, but a null or a string must
// never turn a figure into NaN on screen.
export function num(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function numOrNull(value: unknown): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// Newest trip first. A trip with no start date yet is still being planned, so
// it is the newest of all. Trips with no money in and no stock are noise.
export function tripsToShow(rows: TripCapitalRow[]): TripCapitalRow[] {
  return rows
    .filter((row) => num(row.money_in_usd) > 0 || num(row.stock_cost_usd) > 0 || num(row.money_back_usd) > 0)
    .sort((a, b) => {
      if (a.started_at === b.started_at) return b.trip_id - a.trip_id;
      if (a.started_at == null) return -1;
      if (b.started_at == null) return 1;
      return b.started_at.localeCompare(a.started_at);
    });
}

export type TiedUpState = "tied_up" | "paid_back" | "loss";

// What "still tied up" means for a trip. Once a trip has returned at least what
// was put in it is paid back. A positive amount after all of the trip's stock
// has gone is not money waiting in stock but a loss, and must not read as if it
// will come back. A trip that has bought nothing yet (one being planned, with a
// deposit paid) is simply money out.
export function tiedUpState(
  row: Pick<TripCapitalRow, "tied_up_usd" | "on_hand_cost_usd" | "stock_cost_usd">,
): TiedUpState {
  if (num(row.tied_up_usd) <= 0) return "paid_back";
  if (num(row.stock_cost_usd) > 0 && num(row.on_hand_cost_usd) <= 0) return "loss";
  return "tied_up";
}

// The weeks oldest first, which is how the chart reads left to right.
export function weeksInOrder(rows: WeeklyTurnoverRow[]): WeeklyTurnoverRow[] {
  return [...rows].sort((a, b) => a.week_start.localeCompare(b.week_start));
}

// A clean axis maximum just above the data (1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8
// times a power of ten) with a gridline at the baseline, the middle and the
// top, so both labels are round numbers and the tallest bar nearly fills the
// plot.
export function niceAxis(max: number): { top: number; ticks: number[] } {
  if (!(max > 0)) return { top: 1, ticks: [0] };
  const magnitude = 10 ** Math.floor(Math.log10(max));
  const top = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
    .map((m) => m * magnitude)
    .find((value) => value >= max) ?? 10 * magnitude;
  return { top, ticks: [0, top / 2, top] };
}

// "$950", "$12.5K", "$1.5M": axis labels, compact from a thousand up.
export function formatAxisUsd(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${trimZero(n / 1_000_000)}M`;
  if (abs >= 1_000) return `$${trimZero(n / 1000)}K`;
  return `$${Math.round(n)}`;
}

function trimZero(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

export type OldStockStatus = "within" | "over" | "unknown";

export function oldStockStatus(share: number | null, target = OLD_STOCK_TARGET): OldStockStatus {
  if (share == null) return "unknown";
  return share < target ? "within" : "over";
}

// The trip whose import-leg sell-through the band card shows: the one that
// started last. Bands come back ordered and always five, empty ones included.
export function latestTripBands(rows: PriceBandRow[]): { tripId: number; tripName: string; bands: PriceBandRow[] } | null {
  if (rows.length === 0) return null;
  const latest = [...rows].sort((a, b) => {
    if (a.started_at === b.started_at) return b.trip_id - a.trip_id;
    if (a.started_at == null) return 1;
    if (b.started_at == null) return -1;
    return b.started_at.localeCompare(a.started_at);
  })[0];
  const bands = rows
    .filter((row) => row.trip_id === latest.trip_id)
    .sort((a, b) => a.band_order - b.band_order);
  return { tripId: latest.trip_id, tripName: latest.trip_name, bands };
}

// "12.3%" from a 0-1 share; "-" when unknown.
export function formatShare(share: number | null | undefined, digits = 1): string {
  if (share == null || !Number.isFinite(share)) return "-";
  return `${(share * 100).toFixed(digits)}%`;
}
