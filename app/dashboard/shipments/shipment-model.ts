// Shipments (backend migration 000723, docs/shipments.md in tcg_tracker): the
// row types the Shipments page reads, the status moves the backend allows, the
// cost categories it accepts, and the checks a cost entry must pass before it
// reaches the RPC. Pure, so the rules are pinned by shipment-model.test.ts.
import type { TranslationKey } from "@/lib/i18n";

export const SHIPMENT_STATUSES = ["planned", "sent", "received", "lost", "cancelled"] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export type ShipmentDirection = "inbound" | "outbound" | "transfer";
export type PlaceKind = "home" | "partner" | "shop";
export type PlaceRegion = "JP" | "NA";

export interface StockPlace {
  place_id: number;
  kind: PlaceKind;
  partner_id: number | null;
  name: string;
  region: PlaceRegion;
  active: boolean;
}

export interface Partner {
  partner_id: number;
  name: string;
  region: PlaceRegion;
  customer_id: number | null;
  active: boolean;
  notes: string | null;
}

// One row of shipment_summary_v.
export interface ShipmentSummary {
  shipment_id: number;
  status: ShipmentStatus;
  direction: ShipmentDirection;
  from_place_id: number;
  from_place_name: string;
  from_place_kind: PlaceKind;
  to_place_id: number;
  to_place_name: string;
  to_place_kind: PlaceKind;
  trip_id: number | null;
  trip_name: string | null;
  carrier: string | null;
  tracking: string | null;
  sent_at: string | null;
  received_at: string | null;
  notes: string | null;
  created_at: string;
  line_count: number;
  unit_count: number;
  lot_ids: number[];
  cost_count: number;
  cost_usd: number;
  unallocated_cost_usd: number;
}

export const SHIPMENT_SUMMARY_COLUMNS = [
  "shipment_id", "status", "direction",
  "from_place_id", "from_place_name", "from_place_kind",
  "to_place_id", "to_place_name", "to_place_kind",
  "trip_id", "trip_name", "carrier", "tracking", "sent_at", "received_at", "notes", "created_at",
  "line_count", "unit_count", "lot_ids", "cost_count", "cost_usd", "unallocated_cost_usd",
].join(", ");

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

// PostgREST answers numeric columns as JSON numbers or strings depending on
// their size, so every figure goes through Number() once, here.
export function parseShipmentSummary(row: Record<string, unknown>): ShipmentSummary {
  return {
    shipment_id: num(row.shipment_id),
    status: row.status as ShipmentStatus,
    direction: row.direction as ShipmentDirection,
    from_place_id: num(row.from_place_id),
    from_place_name: String(row.from_place_name ?? ""),
    from_place_kind: row.from_place_kind as PlaceKind,
    to_place_id: num(row.to_place_id),
    to_place_name: String(row.to_place_name ?? ""),
    to_place_kind: row.to_place_kind as PlaceKind,
    trip_id: row.trip_id == null ? null : num(row.trip_id),
    trip_name: (row.trip_name as string | null) ?? null,
    carrier: (row.carrier as string | null) ?? null,
    tracking: (row.tracking as string | null) ?? null,
    sent_at: (row.sent_at as string | null) ?? null,
    received_at: (row.received_at as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
    created_at: String(row.created_at ?? ""),
    line_count: num(row.line_count),
    unit_count: num(row.unit_count),
    lot_ids: Array.isArray(row.lot_ids) ? (row.lot_ids as unknown[]).map(num).sort((a, b) => a - b) : [],
    cost_count: num(row.cost_count),
    cost_usd: num(row.cost_usd),
    unallocated_cost_usd: num(row.unallocated_cost_usd),
  };
}

// The carrier value a trip-carried shipment has (shipments_hand_carry).
export const HAND_CARRY = "hand_carry";

// ---------------------------------------------------------------------------
// Status moves, as docs/shipments.md "Status moves" lists them. Every move the
// backend allows is one action here, and no other: a button for a move the
// RPC refuses would only ever produce an error.
// ---------------------------------------------------------------------------

export type ShipmentAction =
  | "markSent"        // planned -> sent, dated
  | "receive"         // sent -> received, dated
  | "markLost"        // sent -> lost
  | "redateSent"      // sent, new sent date
  | "undoSent"        // sent -> planned (clears the sent date)
  | "cancel"          // planned or sent -> cancelled
  | "redateReceived"  // received, new received date
  | "undoReceived"    // received -> sent
  | "found"           // lost -> sent
  | "reopen";         // cancelled -> planned

export function shipmentActions(status: ShipmentStatus): ShipmentAction[] {
  switch (status) {
    case "planned": return ["markSent", "cancel"];
    case "sent": return ["receive", "markLost", "redateSent", "undoSent", "cancel"];
    case "received": return ["redateReceived", "undoReceived"];
    case "lost": return ["found"];
    case "cancelled": return ["reopen"];
  }
}

/** Which date an action records, or null when it records none. */
export function actionDate(action: ShipmentAction): "sent" | "received" | null {
  if (action === "markSent" || action === "redateSent") return "sent";
  if (action === "receive" || action === "redateReceived") return "received";
  return null;
}

/** The RPC call an action makes; a dated action needs its date. */
export function actionCall(
  action: ShipmentAction,
  shipmentId: number,
  date: string | null,
): { fn: string; args: Record<string, unknown> } {
  switch (action) {
    case "markSent":
    case "redateSent":
      return { fn: "mark_shipment_sent", args: { p_shipment_id: shipmentId, p_sent_at: date } };
    case "receive":
    case "redateReceived":
      return { fn: "receive_shipment", args: { p_shipment_id: shipmentId, p_received_at: date } };
    case "markLost":
      return { fn: "set_shipment_status", args: { p_shipment_id: shipmentId, p_status: "lost" } };
    case "cancel":
      return { fn: "set_shipment_status", args: { p_shipment_id: shipmentId, p_status: "cancelled" } };
    case "undoSent":
    case "reopen":
      return { fn: "set_shipment_status", args: { p_shipment_id: shipmentId, p_status: "planned" } };
    case "undoReceived":
    case "found":
      return { fn: "set_shipment_status", args: { p_shipment_id: shipmentId, p_status: "sent" } };
  }
}

/** Actions that undo or end something, which ask before they run. */
export function actionNeedsConfirm(action: ShipmentAction): boolean {
  return action === "cancel" || action === "markLost" || action === "undoReceived" || action === "undoSent";
}

/** A received or lost shipment moved its units; only the others' contents can change. */
export function canEditContents(status: ShipmentStatus): boolean {
  return status === "planned" || status === "sent" || status === "cancelled";
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

export type ShipmentListFilter = "open" | "all" | ShipmentStatus;
export const SHIPMENT_LIST_FILTERS: ShipmentListFilter[] = ["open", "all", ...SHIPMENT_STATUSES];

const STATUS_ORDER: Record<ShipmentStatus, number> = { sent: 0, planned: 1, received: 2, lost: 3, cancelled: 4 };

/** Open shipments (planned or sent) first, then newest first within a status. */
export function filterShipments(rows: ShipmentSummary[], filter: ShipmentListFilter): ShipmentSummary[] {
  const kept = rows.filter((row) => filter === "all"
    || (filter === "open" ? row.status === "planned" || row.status === "sent" : row.status === filter));
  return kept.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.shipment_id - a.shipment_id);
}

// ---------------------------------------------------------------------------
// Costs: trip_expenses rows with a shipment, entered by hand and never
// estimated (add_shipment_cost / update_shipment_cost).
// ---------------------------------------------------------------------------

export const SHIPMENT_COST_CATEGORIES = ["postage", "insurance", "duties", "brokerage", "partner_fee", "other"] as const;
export type ShipmentCostCategory = (typeof SHIPMENT_COST_CATEGORIES)[number];

export interface ShipmentCost {
  expense_id: number;
  category: string | null;
  description: string;
  incurred_at: string;
  orig_currency: string;
  amount_orig: number;
  fx_rate_used: number;
  amount_usd: number;
  notes: string | null;
}

export const SHIPMENT_COST_COLUMNS =
  "expense_id, category, description, incurred_at, orig_currency, amount_orig, fx_rate_used, amount_usd, notes";

export function isShipmentCostCategory(value: string | null | undefined): value is ShipmentCostCategory {
  return (SHIPMENT_COST_CATEGORIES as readonly string[]).includes((value ?? "").toLowerCase());
}

export interface ShipmentCostDraft {
  category: string;
  amount: string;
  currency: string;
  fxRate: string;
  incurredAt: string;
  description: string;
  notes: string;
}

export type ShipmentCostCheck =
  | { ok: true; args: Record<string, unknown>; amountUsd: number }
  | { ok: false; error: TranslationKey };

/**
 * Checks a hand-entered cost the way the RPC will, so the form can say what is
 * missing before it sends anything. A USD cost has rate 1; any other currency
 * needs the rate it was actually paid at, which the form never fills in. A new
 * cost may leave its date blank (the backend uses the sent date, else today);
 * an edited one must carry one, because update_shipment_cost requires it.
 */
export function checkShipmentCost(draft: ShipmentCostDraft, mode: "add" | "update"): ShipmentCostCheck {
  const category = draft.category.trim().toLowerCase();
  if (!isShipmentCostCategory(category)) return { ok: false, error: "shipments.costErrorCategory" };
  const amount = Number(draft.amount);
  if (!draft.amount.trim() || !Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "shipments.costErrorAmount" };
  }
  const currency = draft.currency.trim().toUpperCase() || "USD";
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, error: "shipments.costErrorCurrency" };
  let fx = 1;
  if (currency !== "USD") {
    fx = Number(draft.fxRate);
    if (!draft.fxRate.trim() || !Number.isFinite(fx) || fx <= 0) {
      return { ok: false, error: "shipments.costErrorRate" };
    }
  }
  const date = draft.incurredAt.trim();
  if (mode === "update" && !date) return { ok: false, error: "shipments.costErrorDate" };
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: "shipments.costErrorDate" };
  return {
    ok: true,
    amountUsd: Math.round(amount * fx * 100) / 100,
    args: {
      p_category: category,
      p_amount_orig: amount,
      p_orig_currency: currency,
      p_fx_rate: currency === "USD" ? null : fx,
      p_incurred_at: date || null,
      p_description: draft.description.trim() || null,
      p_notes: draft.notes.trim() || null,
    },
  };
}

/**
 * The description the backend writes when none is given:
 * initcap(replace(category, '_', ' ')) || ' - shipment ' || id.
 */
export function automaticCostDescription(category: string, shipmentId: number): string {
  const words = category.trim().toLowerCase().replace(/_/g, " ")
    .replace(/[a-z0-9]+/g, (w) => w[0].toUpperCase() + w.slice(1));
  return `${words} - shipment ${shipmentId}`;
}

export function costDraftFrom(cost: ShipmentCost | null, shipmentId: number): ShipmentCostDraft {
  if (!cost) {
    return { category: "postage", amount: "", currency: "USD", fxRate: "", incurredAt: "", description: "", notes: "" };
  }
  const currency = (cost.orig_currency ?? "USD").trim().toUpperCase();
  // A description the backend made up from the category starts blank, so a
  // change of category gets the new category's description, not the old one.
  const automatic = cost.category != null && cost.description === automaticCostDescription(cost.category, shipmentId);
  return {
    category: isShipmentCostCategory(cost.category) ? cost.category!.toLowerCase() : "other",
    amount: String(Number(cost.amount_orig)),
    currency,
    fxRate: currency === "USD" ? "" : String(Number(cost.fx_rate_used)),
    incurredAt: cost.incurred_at ?? "",
    description: automatic ? "" : cost.description ?? "",
    notes: cost.notes ?? "",
  };
}
