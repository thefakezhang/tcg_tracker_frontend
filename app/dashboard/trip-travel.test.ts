import { describe, expect, it } from "vitest";
import { travelOnUnsoldByTrip } from "./trip-travel";

// Invented trips 1 (A) and 2 (B), and invented lines.
describe("travelOnUnsoldByTrip", () => {
  it("books each pool's share to the trip that carries it, for the copies still on hand", () => {
    const pools = [
      // Line 10, bought on trip A and hand-carried home on trip B's shipment:
      // in both pools.
      { game: "pokemon", line_id: 10, trip_id: 1, overhead_alloc_usd: "3.00", quantity: 2 },
      { game: "pokemon", line_id: 10, trip_id: 2, overhead_alloc_usd: "2.00", quantity: 2 },
      // Line 20, a partner lot with no trip, carried home on trip B.
      { game: "pokemon", line_id: 20, trip_id: 2, overhead_alloc_usd: "4.00", quantity: 1 },
      // Line 30 sold out: nothing on hand.
      { game: "mtg", line_id: 30, trip_id: 1, overhead_alloc_usd: "9.00", quantity: 3 },
    ];
    const onHand = [
      { game: "pokemon", lot_line_id: 10, qty_remaining: 1 },
      { game: "pokemon", lot_line_id: 20, qty_remaining: "1" },
    ];
    const byTrip = travelOnUnsoldByTrip(pools, onHand);
    expect(byTrip.get(1)).toBe(1.5);
    // Trip B: half of line 10's $2 plus all of line 20's $4.
    expect(byTrip.get(2)).toBe(5);
  });

  it("keys lines by game, since line ids repeat across the line tables", () => {
    const byTrip = travelOnUnsoldByTrip(
      [{ game: "mtg", line_id: 10, trip_id: 1, overhead_alloc_usd: 6, quantity: 2 }],
      [{ game: "pokemon", lot_line_id: 10, qty_remaining: 2 }],
    );
    expect(byTrip.size).toBe(0);
  });
});
