// A trip's travel or a shipment's costs, and whether they are frozen into the
// cost of the cards they brought home (backend 000731, #3353;
// docs/overhead_capitalization.md).
//
// The backend view overhead_pool_status_v has one row per trip and per
// shipment. Until the migration is applied the view does not exist; every
// read here answers `null` then, and the panels that use it render nothing,
// so this ships before the migration without breaking a page.

import { selectAll } from "@/lib/supabase/select-all";

/** provisional: not frozen, the costs are still expenses and the share a live
 * estimate. frozen: capitalized into the cards. expensed: frozen with nothing
 * to carry the cost, so it stays an expense. */
export type OverheadPoolStatus = "provisional" | "frozen" | "expensed";

export type OverheadPool = {
  poolKind: "trip" | "shipment";
  tripId: number | null;
  shipmentId: number | null;
  status: OverheadPoolStatus;
  costUsd: number;
  capitalizedUsd: number;
  /** Cost entered after the last increment, waiting in the books for the next one. */
  unallocatedUsd: number;
  relievedUsd: number;
  relievedToCogsUsd: number;
  relievedToShrinkageUsd: number;
  inStockUsd: number;
  /** What has reached the P&L: all of it unless frozen, the relief once frozen. */
  chargedUsd: number;
  increments: number;
  firstFrozenOn: string | null;
  lastFrozenOn: string | null;
  lineCount: number;
  blockingDraftLotIds: number[];
  canFreeze: boolean;
};

export type OverheadIncrement = {
  incrementNo: number;
  frozenOn: string;
  poolUsd: number;
  disposition: "capitalized" | "expensed";
  note: string | null;
};

export const POOL_STATUS_VIEW = "overhead_pool_status_v";
export const POOL_STATUS_COLUMNS =
  "pool_kind, trip_id, shipment_id, overhead_status, cost_usd, capitalized_usd, unallocated_usd, relieved_usd, "
  + "relieved_to_cogs_usd, relieved_to_shrinkage_usd, in_stock_usd, charged_usd, increments, first_frozen_on, "
  + "last_frozen_on, line_count, blocking_draft_lot_ids, can_freeze";

const STATUSES: ReadonlySet<string> = new Set(["provisional", "frozen", "expensed"]);

const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const idOrNull = (v: unknown): number | null => (v == null ? null : Number(v));

/** One view row, or null when it is not a pool row this page can trust. */
export function parseOverheadPool(row: Record<string, unknown>): OverheadPool | null {
  const kind = row.pool_kind;
  const status = String(row.overhead_status ?? "");
  if ((kind !== "trip" && kind !== "shipment") || !STATUSES.has(status)) return null;
  const drafts = Array.isArray(row.blocking_draft_lot_ids) ? row.blocking_draft_lot_ids.map(Number) : [];
  return {
    poolKind: kind,
    tripId: idOrNull(row.trip_id),
    shipmentId: idOrNull(row.shipment_id),
    status: status as OverheadPoolStatus,
    costUsd: num(row.cost_usd),
    capitalizedUsd: num(row.capitalized_usd),
    unallocatedUsd: num(row.unallocated_usd),
    relievedUsd: num(row.relieved_usd),
    relievedToCogsUsd: num(row.relieved_to_cogs_usd),
    relievedToShrinkageUsd: num(row.relieved_to_shrinkage_usd),
    inStockUsd: num(row.in_stock_usd),
    chargedUsd: num(row.charged_usd),
    increments: num(row.increments),
    firstFrozenOn: (row.first_frozen_on as string | null) ?? null,
    lastFrozenOn: (row.last_frozen_on as string | null) ?? null,
    lineCount: num(row.line_count),
    blockingDraftLotIds: drafts.filter((n) => Number.isFinite(n)),
    canFreeze: row.can_freeze === true,
  };
}

// PostgREST answers a relation or function it does not know with these codes
// (schema cache, then Postgres): the migration is not applied yet.
const MISSING_CODES = new Set(["PGRST205", "42P01", "PGRST202", "42883"]);

export function isOverheadSchemaMissing(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && MISSING_CODES.has(code);
}

// A structural client, so this module does not pin the Supabase SDK generics.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = { from: (table: string) => any; rpc: (fn: string, args: Record<string, unknown>) => any };

export type PoolRef = { kind: "trip"; tripId: number } | { kind: "shipment"; shipmentId: number };

/** The pool, or null before the migration; throws on any other failure. */
export async function fetchOverheadPool(supabase: Client, ref: PoolRef): Promise<OverheadPool | null> {
  const query = supabase.from(POOL_STATUS_VIEW).select(POOL_STATUS_COLUMNS).eq("pool_kind", ref.kind);
  const { data, error } = await (ref.kind === "trip" ? query.eq("trip_id", ref.tripId) : query.eq("shipment_id", ref.shipmentId));
  if (error) {
    if (isOverheadSchemaMissing(error)) return null;
    throw error;
  }
  const row = ((data ?? []) as Record<string, unknown>[])[0];
  return row ? parseOverheadPool(row) : null;
}

/**
 * Every pool (trips and shipments), or null before the migration or when the
 * read fails: the trips overview then shows its figures without them. One row
 * per trip and per shipment, a few hundred at most, paged past the row cap.
 */
export async function fetchAllOverheadPools(supabase: Client): Promise<OverheadPool[] | null> {
  try {
    const rows = await selectAll<Record<string, unknown>>(
      () => supabase.from(POOL_STATUS_VIEW).select(POOL_STATUS_COLUMNS),
      ["pool_kind", "trip_id", "shipment_id"],
    );
    return rows.map(parseOverheadPool).filter((p): p is OverheadPool => p !== null);
  } catch {
    return null;
  }
}

/** A pool's increments, oldest first. */
export async function fetchOverheadIncrements(supabase: Client, ref: PoolRef): Promise<OverheadIncrement[]> {
  const query = supabase.from("overhead_freezes").select("increment_no, frozen_on, pool_usd, disposition, note");
  const { data, error } = await (ref.kind === "trip" ? query.eq("trip_id", ref.tripId) : query.eq("shipment_id", ref.shipmentId))
    .order("increment_no");
  if (error) {
    if (isOverheadSchemaMissing(error)) return [];
    throw error;
  }
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    incrementNo: num(r.increment_no),
    frozenOn: String(r.frozen_on),
    poolUsd: num(r.pool_usd),
    disposition: r.disposition === "expensed" ? "expensed" : "capitalized",
    note: (r.note as string | null) ?? null,
  }));
}

/**
 * Freeze the pool, or allocate its late costs when it already froze. The
 * backend dates it today and refuses what it must (a trip with draft Japan
 * lots, a shipment not yet received or lost).
 */
export async function freezeOverheadPool(supabase: Client, ref: PoolRef): Promise<void> {
  const args = ref.kind === "trip" ? { p_trip_id: ref.tripId } : { p_shipment_id: ref.shipmentId };
  const { error } = await supabase.rpc("freeze_overhead_pool", args);
  if (error) throw error;
}

/**
 * The part of the trips' costs the books do not count as expense yet: the
 * travel of frozen trips still in the cards they bought (inventory) plus late
 * costs waiting for an increment. Taking it off the cash expenses gives the
 * net the books show.
 */
export function capitalizedNotCharged(pools: Iterable<OverheadPool>): number {
  let total = 0;
  for (const p of pools) if (p.status === "frozen") total += p.inStockUsd + p.unallocatedUsd;
  return Math.round(total * 100) / 100;
}
