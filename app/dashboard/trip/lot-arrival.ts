// How a lot's stock arrives (backend 000723, docs/shipments.md "Places and
// partners"): carried home on a trip, bought and held by a partner, or already
// here. A lot no longer has to belong to a trip. Pure; pinned by
// lot-arrival.test.ts.
import type { PlaceRegion, StockPlace } from "../shipments/shipment-model";

export type ArrivalKind = "trip" | "partner" | "here";
export const ARRIVAL_KINDS: ArrivalKind[] = ["trip", "partner", "here"];

export interface Arrival {
  kind: ArrivalKind;
  tripId: number | null;
  /** The partner's (or shop's) stock place; set only for "partner". */
  placeId: number | null;
}

/**
 * A lot's arrival from its columns. origin_place_id NULL means home, so a lot
 * with an origin is a partner's stock whatever else it carries; otherwise a
 * trip means it was carried home on that trip, and neither means it was bought
 * where it is.
 */
export function arrivalOf(lot: { trip_id: number | null; origin_place_id: number | null }): Arrival {
  if (lot.origin_place_id != null) return { kind: "partner", tripId: null, placeId: lot.origin_place_id };
  if (lot.trip_id != null) return { kind: "trip", tripId: lot.trip_id, placeId: null };
  return { kind: "here", tripId: null, placeId: null };
}

/**
 * The two columns an arrival writes. The choices are exclusive: partner stock
 * that later rides home on a trip does so as a hand-carried shipment, not by
 * putting the lot on the trip, so a partner lot has no trip.
 */
export function arrivalColumns(arrival: Arrival): { trip_id: number | null; origin_place_id: number | null } {
  if (arrival.kind === "trip") return { trip_id: arrival.tripId, origin_place_id: null };
  if (arrival.kind === "partner") return { trip_id: null, origin_place_id: arrival.placeId };
  return { trip_id: null, origin_place_id: null };
}

/** True when the arrival names everything its kind needs. */
export function arrivalComplete(arrival: Arrival): boolean {
  if (arrival.kind === "trip") return arrival.tripId != null;
  if (arrival.kind === "partner") return arrival.placeId != null;
  return true;
}

export function sameArrival(a: Arrival, b: Arrival): boolean {
  const ca = arrivalColumns(a);
  const cb = arrivalColumns(b);
  return ca.trip_id === cb.trip_id && ca.origin_place_id === cb.origin_place_id;
}

// Buying-side currency defaults: import lots are bought in Japan (JPY),
// export lots in the US (USD) to carry over and sell in Japan.
export const LEG_DEFAULTS: Record<"import" | "export", { currency: string; fx: string }> = {
  import: { currency: "JPY", fx: "0.0067" },
  export: { currency: "USD", fx: "1" },
};

/**
 * The currency a new lot starts with: a trip follows the leg as before, a
 * partner's stock follows the partner's region, and stock already here was
 * bought in dollars.
 */
export function arrivalCurrency(
  arrival: Arrival,
  leg: "import" | "export",
  places: Pick<StockPlace, "place_id" | "region">[],
): string {
  if (arrival.kind === "trip") return LEG_DEFAULTS[leg].currency;
  if (arrival.kind === "partner") {
    const region: PlaceRegion | undefined = places.find((p) => p.place_id === arrival.placeId)?.region;
    return region === "NA" ? "USD" : "JPY";
  }
  return "USD";
}
