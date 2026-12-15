// Fully loaded sale figures: COGS plus the sale's share of its trip's travel.
//
// A sale's cogs_usd is what its copies cost to buy plus their lots' own costs
// (shipping, handling, the buyer's fee). It leaves out the trip's flights,
// lodging and food by design, because the books keep those as a period
// expense. The backend view sales_ledger_trip_overhead_v (backend 000710,
// docs/trip_overhead_allocation.md) spreads that travel over the copies a sale
// drew from the trip's Japanese lots, keyed like sales_ledger_v on
// (game, sale_id). A sale with no row drew nothing from a trip's JP lots (a US
// buy, an export flip, a bulk sale) and carries no travel.
//
// The figure is analytical and live: it moves when trip expenses are entered
// or more of the trip's lots are finalized. Nothing here is booked.

import { selectAll, selectAllByIds } from "@/lib/supabase/select-all";

/** Travel share per sale, keyed by `saleKey`. `null` means the read failed. */
export type TripOverheadMap = ReadonlyMap<string, number> | null;

type OverheadRow = { game: string; sale_id: number; trip_overhead_alloc_usd: number | string };

const VIEW = "sales_ledger_trip_overhead_v";
const COLUMNS = "game, sale_id, trip_overhead_alloc_usd";

/** The key the sales screens give a ledger row. */
export const saleKey = (game: string, saleId: number) => `${game}-${saleId}`;

function toMap(rows: OverheadRow[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows) map.set(saleKey(row.game, Number(row.sale_id)), Number(row.trip_overhead_alloc_usd));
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

/** A sale's travel share: 0 without a row, `null` when the read failed. */
export function travelOf(map: TripOverheadMap, game: string, saleId: number): number | null {
  if (map === null) return null;
  return map.get(saleKey(game, saleId)) ?? 0;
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
export type ShownFigures = LoadedFigures & { travelKnown: boolean };

export function shownFigures(
  sale: { gross: number; cogs: number; margin: number },
  travel: number | null,
): ShownFigures {
  const loaded = loadedFigures(sale, travel);
  if (loaded) return { ...loaded, travelKnown: true };
  const margin = cents(sale.margin);
  return {
    cost: cents(sale.cogs),
    margin,
    marginPct: sale.gross ? Math.round((margin / sale.gross) * 1000) / 10 : 0,
    travelKnown: false,
  };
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
