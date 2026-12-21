// Fully loaded sale figures: COGS plus the sale's share of its trip's travel
// and of the shipments that carried its copies.
//
// A sale's cogs_usd is what its copies cost to buy plus their lots' own costs
// (shipping, handling, the buyer's fee). The backend view
// sales_ledger_trip_overhead_v (backend 000710, 000723, 000731;
// docs/trip_overhead_allocation.md) adds the overhead share, keyed like
// sales_ledger_v on (game, sale_id). A sale with no row drew nothing from a
// trip's JP lots or a shipment (a US buy, an export flip, a bulk sale).
//
// While a trip or shipment has not frozen its costs, the share is a live
// estimate (overhead_status 'provisional') that moves as costs are entered or
// more lots are finalized, and the books still treat those costs as expense.
// Once the pool froze, the share is the sale's relief, which booked COGS
// includes, so the loaded cost is the booked cost.

import { selectAll, selectAllByIds } from "@/lib/supabase/select-all";

/** A sale's overhead share, and whether it is still a provisional estimate. */
export type SaleOverhead = { usd: number; provisional: boolean };

/** Overhead share per sale, keyed by `saleKey`. `null` means the read failed. */
export type TripOverheadMap = ReadonlyMap<string, SaleOverhead> | null;

type OverheadRow = { game: string; sale_id: number; overhead_alloc_usd: number | string; overhead_status: string | null };

const VIEW = "sales_ledger_trip_overhead_v";
const COLUMNS = "game, sale_id, overhead_alloc_usd, overhead_status";

/** The key the sales screens give a ledger row. */
export const saleKey = (game: string, saleId: number) => `${game}-${saleId}`;

function toMap(rows: OverheadRow[]): Map<string, SaleOverhead> {
  const map = new Map<string, SaleOverhead>();
  for (const row of rows) {
    map.set(saleKey(row.game, Number(row.sale_id)), {
      usd: Number(row.overhead_alloc_usd),
      provisional: row.overhead_status !== "frozen",
    });
  }
  return map;
}

// A structural client, so this module does not pin the Supabase SDK generics.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = { from: (table: string) => any };

/** Every sale's travel share, paged past the PostgREST row cap. */
export async function fetchAllSaleTripOverhead(supabase: Client): Promise<TripOverheadMap> {
  try {
    const rows = await selectAll<OverheadRow>(() => supabase.from(VIEW).select(COLUMNS), ["game", "sale_id"]);
    return toMap(rows);
  } catch {
    return null;
  }
}

/** The travel share of the given sales only, one paged read per game. */
export async function fetchSaleTripOverhead(
  supabase: Client,
  sales: ReadonlyArray<{ game: string; sale_id: number }>,
): Promise<TripOverheadMap> {
  const byGame = new Map<string, number[]>();
  for (const s of sales) {
    if (s.game === "bulk") continue; // a bulk sale relieves no lot line
    const ids = byGame.get(s.game);
    if (ids) ids.push(s.sale_id); else byGame.set(s.game, [s.sale_id]);
  }
  try {
    const parts = await Promise.all([...byGame].map(([game, ids]) => selectAllByIds<OverheadRow>(
      ids, ["sale_id"], (chunk) => supabase.from(VIEW).select(COLUMNS).eq("game", game).in("sale_id", chunk),
    )));
    return toMap(parts.flat());
  } catch {
    return null;
  }
}

/** A sale's overhead share: 0 without a row, `null` when the read failed. */
export function travelOf(map: TripOverheadMap, game: string, saleId: number): number | null {
  if (map === null) return null;
  return map.get(saleKey(game, saleId))?.usd ?? 0;
}

/** Whether a sale's share is a live estimate: a pool it drew from has not frozen. */
export function travelProvisional(map: TripOverheadMap, game: string, saleId: number): boolean {
  const row = map?.get(saleKey(game, saleId));
  return row != null && row.usd !== 0 && row.provisional;
}

const cents = (n: number) => Math.round(n * 100) / 100;

export type LoadedFigures = {
  /** COGS plus the travel share. */
  cost: number;
  /** Margin less the travel share. */
  margin: number;
  /** Loaded margin over gross, to one decimal, the same basis as the plain margin %. */
  marginPct: number;
};

/** Fully loaded cost and margin, or `null` when the travel share is unknown. */
export function loadedFigures(
  sale: { gross: number; cogs: number; margin: number },
  travel: number | null,
): LoadedFigures | null {
  if (travel === null) return null;
  const margin = cents(sale.margin - travel);
  return {
    cost: cents(sale.cogs + travel),
    margin,
    marginPct: sale.gross ? Math.round((margin / sale.gross) * 1000) / 10 : 0,
  };
}

/**
 * The cost and margin the sales screens show: the landed cost (COGS plus the
 * travel share) and the margin after it (operator, 2026-12-14: "show the full
 * landing cost instead of just the purchase cost"). When the travel share
 * could not be read the figures fall back to before travel, flagged by
 * `travelKnown: false`, so a failed read never blanks the cost column and
 * never passes off a pre-travel figure as landed.
 */
export type ShownFigures = LoadedFigures & { travelKnown: boolean; provisional: boolean };

export function shownFigures(
  sale: { gross: number; cogs: number; margin: number },
  travel: number | null,
  provisional = false,
): ShownFigures {
  const loaded = loadedFigures(sale, travel);
  if (loaded) return { ...loaded, travelKnown: true, provisional };
  const margin = cents(sale.margin);
  return {
    cost: cents(sale.cogs),
    margin,
    marginPct: sale.gross ? Math.round((margin / sale.gross) * 1000) / 10 : 0,
    travelKnown: false,
    provisional: false,
  };
}

/**
 * The marker a shown figure carries: "*" when its overhead share could not be
 * read (the figure is before overhead), "~" when the share is a provisional
 * estimate, nothing when it is booked or there is none.
 */
export function figureMark(f: ShownFigures): string {
  if (!f.travelKnown) return "*";
  return f.provisional ? "~" : "";
}

/** The summed travel of several sales; unknown if any one is unknown. */
export function sumTravel(travels: ReadonlyArray<number | null>): number | null {
  let total = 0;
  for (const t of travels) {
    if (t === null) return null;
    total += t;
  }
  return cents(total);
}
