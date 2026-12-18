// How a lot's stock arrives (backend 000723, docs/shipments.md "Places and
// partners"): carried home on a trip, bought and held by a partner, or already
// here. A lot no longer has to belong to a trip. Pure; pinned by
// lot-arrival.test.ts.
import type { PlaceRegion, StockPlace } from "../shipments/shipment-model";

export type ArrivalKind = "trip" | "partner" | "here";
export const ARRIVAL_KINDS: ArrivalKind[] = ["trip", "partner", "here"];

export interface Arrival {
  kind: ArrivalKind;
  /**
   * The trip. For "partner" it is set only when the lot already had both a
   * trip and a partner origin (bought on the trip, left with the partner):
   * the backend allows that, and the dialog keeps it as it is.
   */
  tripId: number | null;
  /** The partner's (or shop's) stock place; set only for "partner". */
  placeId: number | null;
}

/**
 * A lot's arrival from its columns. origin_place_id NULL means home, so a lot
 * with an origin is a partner's stock, and keeps any trip it was bought on; a
 * trip alone means it was carried home on that trip, and neither means it was
 * bought where it is.
 */
export function arrivalOf(lot: { trip_id: number | null; origin_place_id: number | null }): Arrival {
  if (lot.origin_place_id != null) return { kind: "partner", tripId: lot.trip_id, placeId: lot.origin_place_id };
  if (lot.trip_id != null) return { kind: "trip", tripId: lot.trip_id, placeId: null };
  return { kind: "here", tripId: null, placeId: null };
}

/** The two columns an arrival writes. */
export function arrivalColumns(arrival: Arrival): { trip_id: number | null; origin_place_id: number | null } {
  if (arrival.kind === "trip") return { trip_id: arrival.tripId, origin_place_id: null };
  if (arrival.kind === "partner") return { trip_id: arrival.tripId, origin_place_id: arrival.placeId };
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

export interface ArrivalChoiceContext {
  /** What the dialog shows now. */
  current: Arrival | null;
  /** The lot being edited, as stored; null when creating. */
  lot: { trip_id: number | null; origin_place_id: number | null } | null;
  /** The trip page's trip, when the dialog opened from one. */
  pageTripId: number | null;
  /** The newest trip that is not closed. */
  openTripId: number | null;
  /** The partner place to preselect when there is exactly one. */
  onlyPartnerPlaceId: number | null;
}

/**
 * The arrival a press on one of the three choices gives. Each choice prefers
 * what is already chosen, then the lot's own stored value, and only then a
 * default, so toggling away and back never moves a lot to another trip or
 * partner. A partner choice clears the trip (partner stock that later rides
 * home on a trip does so as a hand-carried shipment), except on a lot that
 * already had both, which keeps its trip.
 */
export function chooseArrival(kind: ArrivalKind, ctx: ArrivalChoiceContext): Arrival {
  const { current, lot } = ctx;
  if (kind === "trip") {
    const keep = current?.kind === "trip" ? current.tripId : null;
    return { kind, tripId: keep ?? lot?.trip_id ?? ctx.pageTripId ?? ctx.openTripId, placeId: null };
  }
  if (kind === "partner") {
    const keep = current?.kind === "partner" ? current.placeId : null;
    const hadBoth = lot != null && lot.origin_place_id != null && lot.trip_id != null;
    return {
      kind,
      tripId: hadBoth ? lot.trip_id : null,
      placeId: keep ?? lot?.origin_place_id ?? ctx.onlyPartnerPlaceId,
    };
  }
  return { kind: "here", tripId: null, placeId: null };
}

// Buying-side currency by leg: import lots are bought in Japan (JPY), export
// lots in the US (USD) to carry over and sell in Japan. There is no default
// rate: a rate is the live market rate or what the operator enters.
export const LEG_CURRENCY: Record<"import" | "export", string> = { import: "JPY", export: "USD" };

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
  if (arrival.kind === "trip") return LEG_CURRENCY[leg];
  if (arrival.kind === "partner") {
    const region: PlaceRegion | undefined = places.find((p) => p.place_id === arrival.placeId)?.region;
    return region === "NA" ? "USD" : "JPY";
  }
  return "USD";
}

export type LotRateCheck = { ok: true; rate: number } | { ok: false; error: "currency" | "rate" | "rateOne" | "usdRate" };

/**
 * The rate a lot is saved at, or why it cannot be. A rate is never assumed:
 * a blank one is refused (it used to fall back to 1), a non-USD lot at rate 1
 * is refused because it would value yen as dollars, and a USD lot's rate is 1.
 */
export function checkLotRate(currency: string, fx: string): LotRateCheck {
  const ccy = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(ccy)) return { ok: false, error: "currency" };
  const rate = Number(fx);
  if (!fx.trim() || !Number.isFinite(rate) || rate <= 0) return { ok: false, error: "rate" };
  if (ccy === "USD" && rate !== 1) return { ok: false, error: "usdRate" };
  if (ccy !== "USD" && rate === 1) return { ok: false, error: "rateOne" };
  return { ok: true, rate };
}

/** The words for how a lot arrives, as a translation key and its values. */
export function arrivalLabel(
  arrival: Arrival,
  name: { trip: (tripId: number) => string; place: (placeId: number) => string },
): { key: "arrival.label.trip" | "arrival.label.partner" | "arrival.label.partnerOnTrip" | "arrival.label.here"; params: Record<string, string> } {
  if (arrival.kind === "trip" && arrival.tripId != null) {
    return { key: "arrival.label.trip", params: { name: name.trip(arrival.tripId) } };
  }
  if (arrival.kind === "partner" && arrival.placeId != null) {
    return arrival.tripId != null
      ? { key: "arrival.label.partnerOnTrip", params: { name: name.place(arrival.placeId), trip: name.trip(arrival.tripId) } }
      : { key: "arrival.label.partner", params: { name: name.place(arrival.placeId) } };
  }
  return { key: "arrival.label.here", params: {} };
}
