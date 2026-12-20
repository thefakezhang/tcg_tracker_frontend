import { describe, expect, it } from "vitest";
import {
  OLD_STOCK_TARGET,
  formatAxisUsd,
  formatShare,
  latestTripBands,
  niceAxis,
  num,
  numOrNull,
  oldStockStatus,
  tiedUpState,
  tripsToShow,
  weeksInOrder,
  type PriceBandRow,
  type TripCapitalRow,
  type WeeklyTurnoverRow,
} from "./business-health";

// Invented figures only: this repository is public.
function trip(overrides: Partial<TripCapitalRow>): TripCapitalRow {
  return {
    trip_id: 1,
    trip_name: "Fixture trip",
    trip_status: "closed",
    started_at: "2030-01-01",
    ended_at: "2030-01-08",
    days_since_end: 5,
    import_cost_usd: 307,
    export_cost_usd: 103,
    import_lot_costs_usd: 7,
    export_lot_costs_usd: 0,
    expenses_usd: 47,
    export_proceeds_usd: 166,
    import_proceeds_usd: 127,
    import_topup_usd: 141,
    export_surplus_usd: 0,
    money_in_usd: 291,
    money_back_usd: 127,
    tied_up_usd: 164,
    stock_cost_usd: 410,
    on_hand_cost_usd: 241,
    import_on_hand_cost_usd: 241,
    export_on_hand_cost_usd: 0,
    sold_cost_usd: 136,
    written_off_cost_usd: 33,
    sold_cost_share: 0.3317,
    ...overrides,
  };
}

function band(overrides: Partial<PriceBandRow>): PriceBandRow {
  return {
    trip_id: 1,
    trip_name: "Fixture trip",
    started_at: "2030-01-01",
    ended_at: "2030-01-08",
    band_order: 1,
    band_label: "under $5",
    lines: 1,
    units: 1,
    units_sold: 0,
    cost_usd: 10,
    cost_sold_usd: 0,
    written_off_cost_usd: 0,
    on_hand_cost_usd: 10,
    sold_cost_share: 0,
    ...overrides,
  };
}

describe("tripsToShow", () => {
  it("lists the newest trip first, a trip still being planned ahead of all", () => {
    const rows = [
      trip({ trip_id: 1, started_at: "2030-01-01" }),
      trip({ trip_id: 3, started_at: null, ended_at: null }),
      trip({ trip_id: 2, started_at: "2030-03-01" }),
    ];
    expect(tripsToShow(rows).map((row) => row.trip_id)).toEqual([3, 2, 1]);
  });

  it("drops a trip with no money in, no money back and no stock", () => {
    const rows = [
      trip({ trip_id: 1 }),
      trip({ trip_id: 2, money_in_usd: 0, money_back_usd: 0, stock_cost_usd: 0 }),
    ];
    expect(tripsToShow(rows).map((row) => row.trip_id)).toEqual([1]);
  });
});

describe("tiedUpState", () => {
  it("reads a trip still holding stock as tied up", () => {
    expect(tiedUpState({ tied_up_usd: 164, on_hand_cost_usd: 241, stock_cost_usd: 410 })).toBe("tied_up");
  });

  it("reads zero or less as paid back", () => {
    expect(tiedUpState({ tied_up_usd: -141, on_hand_cost_usd: 53, stock_cost_usd: 263 })).toBe("paid_back");
    expect(tiedUpState({ tied_up_usd: 0, on_hand_cost_usd: 0, stock_cost_usd: 263 })).toBe("paid_back");
  });

  it("reads money still out after all the stock has gone as a loss, not money to come", () => {
    expect(tiedUpState({ tied_up_usd: 17, on_hand_cost_usd: 0, stock_cost_usd: 83 })).toBe("loss");
  });

  it("reads a trip that has bought nothing yet as money out, not a loss", () => {
    expect(tiedUpState({ tied_up_usd: 126, on_hand_cost_usd: 0, stock_cost_usd: 0 })).toBe("tied_up");
  });
});

describe("weeksInOrder", () => {
  it("orders the weeks oldest first without mutating the input", () => {
    const rows = [
      { week_start: "2030-01-14" },
      { week_start: "2030-01-07" },
    ] as WeeklyTurnoverRow[];
    expect(weeksInOrder(rows).map((row) => row.week_start)).toEqual(["2030-01-07", "2030-01-14"]);
    expect(rows[0].week_start).toBe("2030-01-14");
  });
});

describe("niceAxis", () => {
  it("rounds the top up to the next clean value just above the data", () => {
    expect(niceAxis(23_417)).toEqual({ top: 25_000, ticks: [0, 12_500, 25_000] });
    expect(niceAxis(937)).toEqual({ top: 1_000, ticks: [0, 500, 1_000] });
    expect(niceAxis(3_000)).toEqual({ top: 3_000, ticks: [0, 1_500, 3_000] });
  });

  it("gives an empty chart only a baseline", () => {
    expect(niceAxis(0)).toEqual({ top: 1, ticks: [0] });
  });
});

describe("formatAxisUsd", () => {
  it("is compact above a thousand", () => {
    expect(formatAxisUsd(0)).toBe("$0");
    expect(formatAxisUsd(500)).toBe("$500");
    expect(formatAxisUsd(2_500)).toBe("$2.5K");
    expect(formatAxisUsd(12_500)).toBe("$12.5K");
    expect(formatAxisUsd(1_500_000)).toBe("$1.5M");
  });
});

describe("oldStockStatus", () => {
  it("compares the share with the year-two target", () => {
    expect(OLD_STOCK_TARGET).toBe(0.15);
    expect(oldStockStatus(0.12)).toBe("within");
    expect(oldStockStatus(0.15)).toBe("over");
    expect(oldStockStatus(null)).toBe("unknown");
  });
});

describe("latestTripBands", () => {
  it("picks the trip that started last and orders its bands", () => {
    const rows = [
      band({ trip_id: 1, started_at: "2030-01-01", band_order: 1 }),
      band({ trip_id: 2, trip_name: "Later trip", started_at: "2030-02-01", band_order: 2 }),
      band({ trip_id: 2, trip_name: "Later trip", started_at: "2030-02-01", band_order: 1 }),
    ];
    const latest = latestTripBands(rows);
    expect(latest?.tripName).toBe("Later trip");
    expect(latest?.bands.map((row) => row.band_order)).toEqual([1, 2]);
  });

  it("is null with no trips", () => {
    expect(latestTripBands([])).toBeNull();
  });
});

describe("number coercion and shares", () => {
  it("never lets a null or a string become NaN", () => {
    expect(num(null)).toBe(0);
    expect(num("12.50")).toBe(12.5);
    expect(num("abc")).toBe(0);
    expect(numOrNull(null)).toBeNull();
    expect(numOrNull("0.25")).toBe(0.25);
  });

  it("formats a 0-1 share as a percent", () => {
    expect(formatShare(0.1234)).toBe("12.3%");
    expect(formatShare(0.403, 0)).toBe("40%");
    expect(formatShare(null)).toBe("-");
  });
});
