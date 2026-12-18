import { describe, expect, it } from "vitest";
import {
  SHIPMENT_STATUSES, actionCall, actionDate, automaticCostDescription, canEditContents, checkShipmentCost, costDraftFrom,
  filterShipments, parseShipmentSummary, shipmentActions,
  type ShipmentAction, type ShipmentCostDraft, type ShipmentStatus, type ShipmentSummary,
} from "./shipment-model";

// The status moves docs/shipments.md lists, as (from, RPC, status sent):
// mark_shipment_sent planned|sent -> sent, receive_shipment sent|received ->
// received, set_shipment_status lost from sent, cancelled from planned|sent,
// planned from cancelled|sent, sent from received|lost.
const BACKEND_MOVES: Record<ShipmentStatus, string[]> = {
  planned: ["mark_shipment_sent", "set_shipment_status:cancelled"],
  sent: ["receive_shipment", "set_shipment_status:lost", "mark_shipment_sent", "set_shipment_status:planned", "set_shipment_status:cancelled"],
  received: ["receive_shipment", "set_shipment_status:sent"],
  lost: ["set_shipment_status:sent"],
  cancelled: ["set_shipment_status:planned"],
};

const describeCall = (a: ShipmentAction) => {
  const call = actionCall(a, 7, actionDate(a) ? "2026-01-02" : null);
  return call.fn === "set_shipment_status" ? `${call.fn}:${call.args.p_status}` : call.fn;
};

describe("shipment status moves", () => {
  it.each(SHIPMENT_STATUSES)("offers exactly the moves the backend allows from %s", (status) => {
    expect(shipmentActions(status).map(describeCall).sort()).toEqual([...BACKEND_MOVES[status]].sort());
  });

  it("sends the shipment and the date under the RPC's argument names", () => {
    expect(actionCall("markSent", 7, "2026-01-02")).toEqual({ fn: "mark_shipment_sent", args: { p_shipment_id: 7, p_sent_at: "2026-01-02" } });
    expect(actionCall("receive", 7, "2026-01-05")).toEqual({ fn: "receive_shipment", args: { p_shipment_id: 7, p_received_at: "2026-01-05" } });
    expect(actionCall("found", 7, null)).toEqual({ fn: "set_shipment_status", args: { p_shipment_id: 7, p_status: "sent" } });
  });

  it("lets only planned, sent and cancelled shipments change contents", () => {
    expect(SHIPMENT_STATUSES.filter(canEditContents)).toEqual(["planned", "sent", "cancelled"]);
  });
});

const summary = (id: number, status: ShipmentStatus): ShipmentSummary => parseShipmentSummary({
  shipment_id: id, status, direction: "inbound", from_place_id: 2, from_place_name: "Partner A", from_place_kind: "partner",
  to_place_id: 1, to_place_name: "Home", to_place_kind: "home", trip_id: null, trip_name: null, carrier: null,
  tracking: null, sent_at: null, received_at: null, notes: null, created_at: "2026-01-01T00:00:00Z",
  line_count: "2", unit_count: "3", lot_ids: [5, 2], cost_count: 1, cost_usd: "12.50", unallocated_cost_usd: "0.00",
});

describe("the shipment list", () => {
  it("reads numeric columns whether PostgREST sends numbers or strings", () => {
    const row = summary(1, "sent");
    expect(row.cost_usd).toBe(12.5);
    expect(row.unit_count).toBe(3);
    expect(row.lot_ids).toEqual([2, 5]);
  });

  it("shows open shipments, in transit first then newest", () => {
    const rows = [summary(1, "planned"), summary(2, "received"), summary(3, "sent"), summary(4, "planned"), summary(5, "cancelled")];
    expect(filterShipments(rows, "open").map((r) => r.shipment_id)).toEqual([3, 4, 1]);
    expect(filterShipments(rows, "all").map((r) => r.shipment_id)).toEqual([3, 4, 1, 2, 5]);
    expect(filterShipments(rows, "cancelled").map((r) => r.shipment_id)).toEqual([5]);
  });
});

const draft = (patch: Partial<ShipmentCostDraft>): ShipmentCostDraft => ({ ...costDraftFrom(null, 4), ...patch });

describe("hand-entered shipment costs", () => {
  it("sends a USD cost with rate 1 implied and a blank date left to the backend", () => {
    const check = checkShipmentCost(draft({ amount: "12.5" }), "add");
    expect(check).toEqual({
      ok: true,
      amountUsd: 12.5,
      args: {
        p_category: "postage", p_amount_orig: 12.5, p_orig_currency: "USD", p_fx_rate: null,
        p_incurred_at: null, p_description: null, p_notes: null,
      },
    });
  });

  it("never fills in a rate: a cost in another currency needs the rate it was paid at", () => {
    expect(checkShipmentCost(draft({ amount: "1500", currency: "jpy" }), "add")).toEqual({ ok: false, error: "shipments.costErrorRate" });
    const check = checkShipmentCost(draft({ amount: "1500", currency: "jpy", fxRate: "0.0067", category: "duties" }), "add");
    expect(check.ok && check.args).toMatchObject({ p_category: "duties", p_orig_currency: "JPY", p_fx_rate: 0.0067 });
    expect(check.ok && check.amountUsd).toBe(10.05);
  });

  it.each([
    [{ amount: "" }, "shipments.costErrorAmount"],
    [{ amount: "0" }, "shipments.costErrorAmount"],
    [{ amount: "-3" }, "shipments.costErrorAmount"],
    [{ amount: "3", category: "travel" }, "shipments.costErrorCategory"],
    [{ amount: "3", currency: "dollars" }, "shipments.costErrorCurrency"],
    [{ amount: "3", incurredAt: "01/02/2026" }, "shipments.costErrorDate"],
  ])("refuses %j", (patch, error) => {
    expect(checkShipmentCost(draft(patch), "add")).toEqual({ ok: false, error });
  });

  it("requires a date on an edit, because update_shipment_cost does", () => {
    expect(checkShipmentCost(draft({ amount: "3" }), "update")).toEqual({ ok: false, error: "shipments.costErrorDate" });
    expect(checkShipmentCost(draft({ amount: "3", incurredAt: "2026-01-03" }), "update").ok).toBe(true);
  });

  const stored = {
    expense_id: 1, category: "partner_fee", description: "Partner Fee - shipment 4", incurred_at: "2026-01-03",
    orig_currency: "JPY", amount_orig: 1600, fx_rate_used: 0.0067, amount_usd: 10.72, notes: null,
  };

  it("starts an edit from the stored row, leaving the backend's own description blank", () => {
    // Blank, so changing the category gets that category's description.
    expect(costDraftFrom(stored, 4)).toEqual({
      category: "partner_fee", amount: "1600", currency: "JPY", fxRate: "0.0067", incurredAt: "2026-01-03",
      description: "", notes: "",
    });
    expect(checkShipmentCost({ ...costDraftFrom(stored, 4), category: "duties" }, "update").ok
      && (checkShipmentCost({ ...costDraftFrom(stored, 4), category: "duties" }, "update") as { args: Record<string, unknown> }).args.p_description).toBeNull();
  });

  it("keeps a description the operator wrote", () => {
    expect(costDraftFrom({ ...stored, description: "Counter receipt" }, 4).description).toBe("Counter receipt");
    // Another shipment's automatic text is not this one's.
    expect(costDraftFrom(stored, 5).description).toBe("Partner Fee - shipment 4");
  });

  it("matches the backend's initcap wording", () => {
    expect(automaticCostDescription("postage", 12)).toBe("Postage - shipment 12");
    expect(automaticCostDescription("partner_fee", 12)).toBe("Partner Fee - shipment 12");
  });
});
