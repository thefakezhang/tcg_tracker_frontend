import { describe, expect, it } from "vitest";
import {
  availableLines, conflictReasonKey, groupAvailableByLot, matchesLocation, parseDraftShipmentError,
  parseShipmentDeleteBlock, summarizeLotLocations, type LineLocationRow,
} from "./lot-location";

const row = (lot_id: number, patch: Partial<LineLocationRow>): LineLocationRow => ({
  game: "pokemon", line_id: Math.floor(Math.random() * 1e6), lot_id, finalized: true, quantity: 0,
  qty_home: 0, qty_at_places: 0, qty_in_transit: 0, qty_lost: 0, qty_reserved: 0, shipment_count: 0, ...patch,
});

describe("where a lot's cards are", () => {
  const locations = summarizeLotLocations([
    row(1, { quantity: 4, qty_home: 2, qty_in_transit: 2, shipment_count: 1 }),
    row(1, { quantity: 1, qty_home: 1 }),
    row(2, { quantity: 3, qty_at_places: 3, finalized: false }),
    row(3, { quantity: 2 }),
  ]);

  it("sums every line of a lot", () => {
    expect(locations.get(1)).toEqual({ units: 5, home: 3, atPlaces: 0, inTransit: 2, lost: 0, reserved: 0, shippedLines: 1 });
  });

  it("filters by where any of a lot's cards are", () => {
    const keep = (filter: Parameters<typeof matchesLocation>[1]) =>
      [1, 2, 3, 4].filter((id) => matchesLocation(locations.get(id), filter));
    expect(keep("all")).toEqual([1, 2, 3, 4]);
    expect(keep("home")).toEqual([1]);
    expect(keep("partner")).toEqual([2]);
    expect(keep("transit")).toEqual([1]);
  });
});

describe("what a shipment can still take from a place", () => {
  it("is what the place holds less what planned shipments reserve", () => {
    const lines = availableLines(
      [
        { game: "pokemon", line_id: 10, lot_id: 1, held: 3 },
        { game: "mtg", line_id: 10, lot_id: 1, held: 2 },
        { game: "pokemon", line_id: 11, lot_id: 2, held: 1 },
      ],
      [
        { game: "pokemon", line_id: 10, quantity: 1 },
        { game: "pokemon", line_id: 10, quantity: 1 },
        { game: "pokemon", line_id: 11, quantity: 1 },
      ],
    );
    expect(lines).toEqual([
      { game: "pokemon", line_id: 10, lot_id: 1, available: 1 },
      { game: "mtg", line_id: 10, lot_id: 1, available: 2 },
    ]);
    expect(groupAvailableByLot(lines)).toEqual([{ lotId: 1, units: 3, lines }]);
  });
});

describe("the backend's refusals, made readable", () => {
  // Verbatim from refuse_shipped_lot_line_delete (backend 000723), as the
  // local mirror raised them.
  it("reads a delete refused because a planned, sent or cancelled shipment holds the card", () => {
    expect(parseShipmentDeleteBlock({
      code: "23503",
      message: "lot 12 line 34 is in shipment 5 (sent): remove it from the shipment before deleting it",
    })).toEqual({ lotId: 12, lineId: 34, shipmentId: 5, status: "sent", moved: false });
  });

  it("reads a delete refused because the card already moved", () => {
    expect(parseShipmentDeleteBlock({
      code: "23503",
      message: "lot 12 line 34 is in shipment 5, which is received: its units moved, so the line cannot be deleted",
    })).toEqual({ lotId: 12, lineId: 34, shipmentId: 5, status: "received", moved: true });
  });

  it("leaves every other error alone", () => {
    expect(parseShipmentDeleteBlock({ code: "23503", message: "violates foreign key constraint sale_layers_line_fkey" })).toBeNull();
    expect(parseShipmentDeleteBlock({ code: "P0001", message: "lot 12 line 34 is in shipment 5 (sent): remove it from the shipment" })).toBeNull();
    expect(parseShipmentDeleteBlock(null)).toBeNull();
  });

  it("reads the draft refusal so the page can offer to finalize first", () => {
    expect(parseDraftShipmentError({ code: "P0001", message: "lot 9 is not finalized; finalize it before adding it to a shipment" })).toBe(9);
    expect(parseDraftShipmentError({ message: "shipment 4 carries nothing" })).toBeNull();
  });

  it("explains every conflict reason, and an unknown one", () => {
    expect(conflictReasonKey("sold_while_away")).toBe("location.conflict.sold_while_away");
    expect(conflictReasonKey("shipped_more_than_held")).toBe("location.conflict.shipped_more_than_held");
    expect(conflictReasonKey("draft_in_shipment")).toBe("location.conflict.draft_in_shipment");
    expect(conflictReasonKey("something_new")).toBe("location.conflict.unknown");
  });
});
