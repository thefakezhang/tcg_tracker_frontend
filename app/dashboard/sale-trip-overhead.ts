// The three figures every sale shows (backend issue #3464): what the copies
// cost to buy, the share of trip travel and shipment costs they shoulder, and
// the real profit after both.
//
// - Purchase cost is the sale row's cogs_usd: what the copies cost to buy plus
//   their lots' own shipping, tax and fees. No travel, no shipment share.
// - Overhead share comes from sales_ledger_trip_overhead_v (backend 000710,
//   000723; docs/real_profit.md), keyed like sales_ledger_v on
//   (game, sale_id): overhead_alloc_usd, the copies' share of their trip's
//   travel plus the share of the partner shipments that carried them. A sale
//   with no row drew nothing from a trip's JP lots or a shipment (a US buy, an
//   export flip, a bulk sale) and shoulders nothing.
// - Real profit is the net sale (gross less selling fees) less both.
//
// The overhead share is a management figure. The books still expense trip
// travel and shipment costs when they are paid, so COGS and the GL do not
// include it, and it moves when trip costs are entered or more lots finalized.

import { selectAll, selectAllByIds } from "@/lib/supabase/select-all";

/** Overhead share per sale, keyed by `saleKey`. `null` means the read failed. */
export type TripOverheadMap = ReadonlyMap<string, number> | null;

type OverheadRow = { game: string; sale_id: number; overhead_alloc_usd: number | string };

const VIEW = "sales_ledger_trip_overhead_v";
const COLUMNS = "game, sale_id, overhead_alloc_usd";

/** The key the sales screens give a ledger row. */
export const saleKey = (game: string, saleId: number) => `${game}-${saleId}`;

function toMap(rows: OverheadRow[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows) map.set(saleKey(row.game, Number(row.sale_id)), Number(row.overhead_alloc_usd));
  return map;
}

// A structural client, so this module does not pin the Supabase SDK generics.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = { from: (table: string) => any };

/** Every sale's overhead share, paged past the PostgREST row cap. */
export async function fetchAllSaleTripOverhead(supabase: Client): Promise<TripOverheadMap> {
  try {
    const rows = await selectAll<OverheadRow>(() => supabase.from(VIEW).select(COLUMNS), ["game", "sale_id"]);
    return toMap(rows);
  } catch {
    return null;
  }
}

/** The overhead share of the given sales only, one paged read per game. */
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
export function overheadOf(map: TripOverheadMap, game: string, saleId: number): number | null {
  if (map === null) return null;
  return map.get(saleKey(game, saleId)) ?? 0;
}

const cents = (n: number) => Math.round(n * 100) / 100;

export type SaleFigures = {
  /** What the copies cost to buy, with their lots' shipping, tax and fees. */
  purchaseCost: number;
  /** Their share of trip travel and shipment costs; null when it could not be read. */
  overheadShare: number | null;
  /** Net sale less the purchase cost and the overhead share. When the share is
   * unknown, the profit after the purchase cost only, flagged by overheadKnown. */
  realProfit: number;
  /** realProfit over gross, to one decimal. */
  realProfitPct: number;
  overheadKnown: boolean;
};

/** The three figures of a sale (or of several summed). */
export function saleFigures(
  sale: { gross: number; cogs: number; margin: number },
  overhead: number | null,
): SaleFigures {
  const realProfit = cents(sale.margin - (overhead ?? 0));
  return {
    purchaseCost: cents(sale.cogs),
    overheadShare: overhead === null ? null : cents(overhead),
    realProfit,
    realProfitPct: sale.gross ? Math.round((realProfit / sale.gross) * 1000) / 10 : 0,
    overheadKnown: overhead !== null,
  };
}

/** The summed overhead of several sales; unknown if any one is unknown. */
export function sumOverhead(shares: ReadonlyArray<number | null>): number | null {
  let total = 0;
  for (const s of shares) {
    if (s === null) return null;
    total += s;
  }
  return cents(total);
}

/** "*" on a figure whose overhead share could not be read. */
export function figureMark(f: SaleFigures): string {
  return f.overheadKnown ? "" : "*";
}

/** Totals of a list of sales, split by where the money ended up (japan-stock.ts). */
export type SplitTotals = {
  /** Sales made for dollars: the three figures, and their gross. */
  dollars: { gross: number; figures: SaleFigures; count: number };
  /** Sales made in Japan, never added into the total above. */
  japan: { gross: number; figures: SaleFigures; count: number };
};

/** Sums sales for dollars and sales in Japan apart, never together. */
export function splitTotals(
  sales: ReadonlyArray<{ gross: number; cogs: number; margin: number; overhead: number | null; japan: boolean }>,
): SplitTotals {
  const part = (japan: boolean) => {
    const own = sales.filter((s) => s.japan === japan);
    const gross = cents(own.reduce((a, s) => a + s.gross, 0));
    const cogs = own.reduce((a, s) => a + s.cogs, 0);
    const margin = own.reduce((a, s) => a + s.margin, 0);
    return { gross, figures: saleFigures({ gross, cogs, margin }, sumOverhead(own.map((s) => s.overhead))), count: own.length };
  };
  return { dollars: part(false), japan: part(true) };
}
