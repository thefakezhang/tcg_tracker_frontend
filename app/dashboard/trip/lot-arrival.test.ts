import { describe, expect, it } from "vitest";
import { arrivalColumns, arrivalComplete, arrivalCurrency, arrivalOf, sameArrival } from "./lot-arrival";

const places = [
  { place_id: 1, region: "NA" as const },
  { place_id: 2, region: "JP" as const },
  { place_id: 3, region: "NA" as const },
];

describe("how a lot arrives", () => {
  it("reads a lot's columns, origin first because NULL is the one spelling of home", () => {
    expect(arrivalOf({ trip_id: 4, origin_place_id: null })).toEqual({ kind: "trip", tripId: 4, placeId: null });
    expect(arrivalOf({ trip_id: null, origin_place_id: 2 })).toEqual({ kind: "partner", tripId: null, placeId: 2 });
    expect(arrivalOf({ trip_id: 4, origin_place_id: 2 }).kind).toBe("partner");
    expect(arrivalOf({ trip_id: null, origin_place_id: null })).toEqual({ kind: "here", tripId: null, placeId: null });
  });

  it("writes exclusive columns: a partner's lot has no trip", () => {
    expect(arrivalColumns({ kind: "trip", tripId: 4, placeId: 2 })).toEqual({ trip_id: 4, origin_place_id: null });
    expect(arrivalColumns({ kind: "partner", tripId: 4, placeId: 2 })).toEqual({ trip_id: null, origin_place_id: 2 });
    expect(arrivalColumns({ kind: "here", tripId: 4, placeId: 2 })).toEqual({ trip_id: null, origin_place_id: null });
  });

  it("needs the trip or the partner its kind names", () => {
    expect(arrivalComplete({ kind: "trip", tripId: null, placeId: null })).toBe(false);
    expect(arrivalComplete({ kind: "partner", tripId: null, placeId: null })).toBe(false);
    expect(arrivalComplete({ kind: "here", tripId: null, placeId: null })).toBe(true);
    expect(sameArrival({ kind: "here", tripId: null, placeId: null }, arrivalOf({ trip_id: null, origin_place_id: null }))).toBe(true);
    expect(sameArrival({ kind: "trip", tripId: 4, placeId: null }, { kind: "trip", tripId: 5, placeId: null })).toBe(false);
  });

  it("defaults a new lot's currency from how it arrives", () => {
    expect(arrivalCurrency({ kind: "trip", tripId: 4, placeId: null }, "import", places)).toBe("JPY");
    expect(arrivalCurrency({ kind: "trip", tripId: 4, placeId: null }, "export", places)).toBe("USD");
    expect(arrivalCurrency({ kind: "partner", tripId: null, placeId: 2 }, "import", places)).toBe("JPY");
    expect(arrivalCurrency({ kind: "partner", tripId: null, placeId: 3 }, "import", places)).toBe("USD");
    expect(arrivalCurrency({ kind: "here", tripId: null, placeId: null }, "import", places)).toBe("USD");
  });
});
