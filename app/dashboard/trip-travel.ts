// Each trip's travel still on its unsold cards, for the trips overview
// (backend #3464, docs/real_profit.md).
//
// trip_overhead_alloc_v (backend 000710, 000723) has one row per line and per
// pool trip: a line bought on trip A and hand-carried home on trip B's
// shipment is in both pools, and a partner lot with no trip of its own is in
// the pool of the trip that carried it. Each row's share goes to that row's
// trip, never to the trip on the line's lot, and only for the copies still on
// hand (qty_remaining / quantity). The trip's net already subtracts all of its
// travel; this says how much of it rides on cards not sold yet.

import { selectAll } from "@/lib/supabase/select-all";

export type TripPoolRow = { game: string; line_id: number; trip_id: number; overhead_alloc_usd: number | string; quantity: number };
export type LineOnHand = { game: string; lot_line_id: number; qty_remaining: number | string };

const cents = (n: number) => Math.round(n * 100) / 100;

/** Per pool trip, the travel share of the copies still on hand. */
export function travelOnUnsoldByTrip(pools: readonly TripPoolRow[], onHand: readonly LineOnHand[]): Map<number, number> {
  const remaining = new Map(onHand.map((l) => [`${l.game}:${l.lot_line_id}`, Number(l.qty_remaining)]));
  const byTrip = new Map<number, number>();
  for (const row of pools) {
    const left = remaining.get(`${row.game}:${row.line_id}`) ?? 0;
    const quantity = Number(row.quantity);
    if (left <= 0 || quantity <= 0) continue;
    const share = cents((Number(row.overhead_alloc_usd) * left) / quantity);
    byTrip.set(row.trip_id, cents((byTrip.get(row.trip_id) ?? 0) + share));
  }
  return byTrip;
}

// A structural client, so this module does not pin the Supabase SDK generics.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = { from: (table: string) => any };

/** The same, read from the database; null when either read fails. */
export async function fetchTravelOnUnsold(supabase: Client): Promise<Map<number, number> | null> {
  try {
    const [pools, onHand] = await Promise.all([
      selectAll<TripPoolRow>(
        () => supabase.from("trip_overhead_alloc_v")
          .select("game, line_id, trip_id, overhead_alloc_usd, quantity")
          .gt("overhead_alloc_usd", 0),
        ["game", "line_id", "trip_id"],
      ),
      selectAll<LineOnHand>(
        () => supabase.from("inventory_economics_v")
          .select("line_key, game, lot_line_id, qty_remaining")
          .gt("qty_remaining", 0),
        ["line_key"],
      ),
    ]);
    return travelOnUnsoldByTrip(pools, onHand);
  } catch {
    return null;
  }
}
