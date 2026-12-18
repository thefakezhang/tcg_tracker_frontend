import { describe, expect, it } from "vitest";
import {
  arrivalColumns, arrivalComplete, arrivalCurrency, arrivalLabel, arrivalOf, checkLotRate, chooseArrival, sameArrival,
  type ArrivalChoiceContext,
} from "./lot-arrival";

const places = [
  { place_id: 1, region: "NA" as const },
  { place_id: 2, region: "JP" as const },
  { place_id: 3, region: "NA" as const },
];

describe("how a lot arrives", () => {
  it("reads a lot's columns, origin first because NULL is the one spelling of home", () => {
    expect(arrivalOf({ trip_id: 4, origin_place_id: null })).toEqual({ kind: "trip", tripId: 4, placeId: null });
    expect(arrivalOf({ trip_id: null, origin_place_id: 2 })).toEqual({ kind: "partner", tripId: null, placeId: 2 });
    expect(arrivalOf({ trip_id: null, origin_place_id: null })).toEqual({ kind: "here", tripId: null, placeId: null });
  });

  it("keeps both columns of a lot bought on a trip and left with a partner", () => {
    const both = arrivalOf({ trip_id: 4, origin_place_id: 2 });
    expect(both).toEqual({ kind: "partner", tripId: 4, placeId: 2 });
    expect(arrivalColumns(both)).toEqual({ trip_id: 4, origin_place_id: 2 });
    expect(sameArrival(both, arrivalOf({ trip_id: 4, origin_place_id: 2 }))).toBe(true);
  });

  it("writes the trip alone for a trip, and neither column for stock already here", () => {
    expect(arrivalColumns({ kind: "trip", tripId: 4, placeId: 2 })).toEqual({ trip_id: 4, origin_place_id: null });
    expect(arrivalColumns({ kind: "here", tripId: 4, placeId: 2 })).toEqual({ trip_id: null, origin_place_id: null });
  });

  it("needs the trip or the partner its kind names", () => {
    expect(arrivalComplete({ kind: "trip", tripId: null, placeId: null })).toBe(false);
    expect(arrivalComplete({ kind: "partner", tripId: null, placeId: null })).toBe(false);
    expect(arrivalComplete({ kind: "here", tripId: null, placeId: null })).toBe(true);
    expect(sameArrival({ kind: "trip", tripId: 4, placeId: null }, { kind: "trip", tripId: 5, placeId: null })).toBe(false);
  });

  it("defaults a new lot's currency from how it arrives", () => {
    expect(arrivalCurrency({ kind: "trip", tripId: 4, placeId: null }, "import", places)).toBe("JPY");
    expect(arrivalCurrency({ kind: "trip", tripId: 4, placeId: null }, "export", places)).toBe("USD");
    expect(arrivalCurrency({ kind: "partner", tripId: null, placeId: 2 }, "import", places)).toBe("JPY");
    expect(arrivalCurrency({ kind: "partner", tripId: null, placeId: 3 }, "import", places)).toBe("USD");
    expect(arrivalCurrency({ kind: "here", tripId: null, placeId: null }, "import", places)).toBe("USD");
  });

  it("names a lot with both a trip and a partner as both", () => {
    const name = { trip: (id: number) => `Trip ${id}`, place: (id: number) => `Place ${id}` };
    expect(arrivalLabel(arrivalOf({ trip_id: 4, origin_place_id: 2 }), name))
      .toEqual({ key: "arrival.label.partnerOnTrip", params: { name: "Place 2", trip: "Trip 4" } });
    expect(arrivalLabel(arrivalOf({ trip_id: null, origin_place_id: 2 }), name))
      .toEqual({ key: "arrival.label.partner", params: { name: "Place 2" } });
  });
});

describe("pressing an arrival choice", () => {
  // A draft on an older, closed trip (7), edited from the Lots page: no page
  // trip, and the newest open trip (9) is a different one.
  const onClosedTrip: ArrivalChoiceContext = {
    current: { kind: "trip", tripId: 7, placeId: null },
    lot: { trip_id: 7, origin_place_id: null },
    pageTripId: null,
    openTripId: 9,
    onlyPartnerPlaceId: 2,
  };

  it("toggling to a partner and back restores the lot's own trip, not the newest open one", () => {
    const partner = chooseArrival("partner", onClosedTrip);
    expect(partner).toEqual({ kind: "partner", tripId: null, placeId: 2 });
    const back = chooseArrival("trip", { ...onClosedTrip, current: partner });
    expect(back).toEqual({ kind: "trip", tripId: 7, placeId: null });
    expect(sameArrival(back, arrivalOf(onClosedTrip.lot!))).toBe(true);
  });

  it("a partner choice restores the lot's own partner before the only one", () => {
    const lot = { trip_id: null, origin_place_id: 5 };
    const ctx = { ...onClosedTrip, lot, current: { kind: "here" as const, tripId: null, placeId: null } };
    expect(chooseArrival("partner", ctx).placeId).toBe(5);
  });

  it("a lot that had both keeps its trip on the partner choice; a trip lot moving to a partner leaves its trip", () => {
    const both = { trip_id: 7, origin_place_id: 5 };
    const ctx = { ...onClosedTrip, lot: both, current: { kind: "here" as const, tripId: null, placeId: null } };
    expect(chooseArrival("partner", ctx)).toEqual({ kind: "partner", tripId: 7, placeId: 5 });
    expect(chooseArrival("partner", onClosedTrip).tripId).toBeNull();
  });

  it("a new lot takes the page's trip, else the newest open trip", () => {
    const fresh = { current: null, lot: null, openTripId: 9, onlyPartnerPlaceId: null };
    expect(chooseArrival("trip", { ...fresh, pageTripId: 3 }).tripId).toBe(3);
    expect(chooseArrival("trip", { ...fresh, pageTripId: null }).tripId).toBe(9);
  });
});

describe("the rate a lot is saved at", () => {
  it("is never assumed", () => {
    expect(checkLotRate("JPY", "")).toEqual({ ok: false, error: "rate" });
    expect(checkLotRate("JPY", "0")).toEqual({ ok: false, error: "rate" });
    expect(checkLotRate("JPY", "1")).toEqual({ ok: false, error: "rateOne" });
    expect(checkLotRate("USD", "0.0067")).toEqual({ ok: false, error: "usdRate" });
    expect(checkLotRate("yen!", "0.0067")).toEqual({ ok: false, error: "currency" });
    expect(checkLotRate("", "0.0067")).toEqual({ ok: false, error: "currency" });
  });

  it("accepts a USD lot at 1 and another currency at its own rate", () => {
    expect(checkLotRate("usd", "1")).toEqual({ ok: true, rate: 1 });
    expect(checkLotRate("JPY", "0.0065")).toEqual({ ok: true, rate: 0.0065 });
  });
});
