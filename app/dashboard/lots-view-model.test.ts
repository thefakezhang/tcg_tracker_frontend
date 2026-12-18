import { describe, expect, it } from "vitest";
import { DEFAULT_LOT_FILTERS, filterLots, parseLotParam, type LotListRow } from "./lots-view-model";
import type { LotLocation } from "./shipments/lot-location";

const lot = (lot_id: number, patch: Partial<LotListRow> = {}): LotListRow => ({
  lot_id, trip_id: null, origin_place_id: null, leg: "import", acquired_at: "2026-01-01", shop_label: null,
  orig_currency: "USD", total_cost_orig: null, total_cost_usd: null, lines_imported: true, ...patch,
});
const at = (patch: Partial<LotLocation>): LotLocation => ({
  units: 1, home: 0, atPlaces: 0, inTransit: 0, lost: 0, reserved: 0, shippedLines: 0, ...patch,
});

const rows = [
  lot(1, { trip_id: 9, shop_label: "Card Shop A", acquired_at: "2026-01-03" }),
  lot(2, { origin_place_id: 4, lines_imported: false, acquired_at: "2026-01-05" }),
  lot(3, { shop_label: "Online order", acquired_at: "2026-01-05" }),
  lot(4, { trip_id: 8, acquired_at: "2026-01-02" }),
];
const locations = new Map<number, LotLocation>([
  [1, at({ home: 2 })],
  [2, at({ atPlaces: 3 })],
  [3, at({ home: 1, inTransit: 1 })],
]);
const ids = (patch: Partial<typeof DEFAULT_LOT_FILTERS>) =>
  filterLots(rows, locations, { ...DEFAULT_LOT_FILTERS, ...patch }).map((r) => r.lot_id);

describe("the Lots page list", () => {
  it("lists every lot, trip or not, newest first", () => {
    expect(ids({})).toEqual([3, 2, 1, 4]);
  });

  it("keeps lots with no trip, or one trip's lots", () => {
    expect(ids({ trip: "none" })).toEqual([3, 2]);
    expect(ids({ trip: 9 })).toEqual([1]);
  });

  it("filters by where the cards are", () => {
    expect(ids({ location: "home" })).toEqual([3, 1]);
    expect(ids({ location: "partner" })).toEqual([2]);
    expect(ids({ location: "transit" })).toEqual([3]);
  });

  it("filters by status and searches lot numbers and shops", () => {
    expect(ids({ status: "draft" })).toEqual([2]);
    expect(ids({ status: "finalized" })).toEqual([3, 1, 4]);
    expect(ids({ search: "#4" })).toEqual([4]);
    expect(ids({ search: "2" })).toEqual([2]);
    expect(ids({ search: "shop a" })).toEqual([1]);
  });

  it("reads only a positive lot number from ?lot=", () => {
    expect(parseLotParam("12")).toBe(12);
    expect(parseLotParam("0")).toBeNull();
    expect(parseLotParam("-3")).toBeNull();
    expect(parseLotParam("12abc")).toBeNull();
    expect(parseLotParam(null)).toBeNull();
  });
});
