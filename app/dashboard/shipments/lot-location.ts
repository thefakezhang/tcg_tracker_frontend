// Where a lot's units are (backend lot_line_location_summary_v, 000723): per
// lot totals, the Lots page location filter, what a shipment can still take
// from a place, and the readable form of the location conflicts and of the
// errors the shipment rules raise. Pure; pinned by lot-location.test.ts.
import type { TranslationKey } from "@/lib/i18n";

export type LineGame = "pokemon" | "mtg" | "pokemon_sealed";

export const LINE_TABLE_BY_GAME: Record<LineGame, string> = {
  pokemon: "pokemon_lot_lines",
  mtg: "mtg_lot_lines",
  pokemon_sealed: "pokemon_sealed_lot_lines",
};

export const lineKey = (game: string, lineId: number) => `${game}:${lineId}`;

// One row of lot_line_location_summary_v, the columns the Lots page reads.
export interface LineLocationRow {
  game: string;
  line_id: number;
  lot_id: number;
  finalized: boolean;
  quantity: number;
  qty_home: number;
  qty_at_places: number;
  qty_in_transit: number;
  qty_lost: number;
  qty_reserved: number;
  shipment_count: number;
}

export const LINE_LOCATION_COLUMNS =
  "game, line_id, lot_id, finalized, quantity, qty_home, qty_at_places, qty_in_transit, qty_lost, qty_reserved, shipment_count";

export interface LotLocation {
  /** Units bought, every line. */
  units: number;
  home: number;
  atPlaces: number;
  inTransit: number;
  lost: number;
  reserved: number;
  /** Lines carried by at least one shipment that is not cancelled. */
  shippedLines: number;
}

const EMPTY: LotLocation = { units: 0, home: 0, atPlaces: 0, inTransit: 0, lost: 0, reserved: 0, shippedLines: 0 };

export function summarizeLotLocations(rows: LineLocationRow[]): Map<number, LotLocation> {
  const out = new Map<number, LotLocation>();
  for (const row of rows) {
    const lotId = Number(row.lot_id);
    const cur = out.get(lotId) ?? { ...EMPTY };
    cur.units += Number(row.quantity) || 0;
    cur.home += Number(row.qty_home) || 0;
    cur.atPlaces += Number(row.qty_at_places) || 0;
    cur.inTransit += Number(row.qty_in_transit) || 0;
    cur.lost += Number(row.qty_lost) || 0;
    cur.reserved += Number(row.qty_reserved) || 0;
    if (Number(row.shipment_count) > 0) cur.shippedLines += 1;
    out.set(lotId, cur);
  }
  return out;
}

export type LocationFilter = "all" | "home" | "partner" | "transit";
export const LOCATION_FILTERS: LocationFilter[] = ["all", "home", "partner", "transit"];

/**
 * A lot matches a location when any of its units are there. "partner" is any
 * place that is not home (a partner's, or a shop we ship to), because that is
 * what qty_at_places counts. A draft's units are not at home yet (its qty_home
 * is 0 until it is finalized), so a draft bought at home matches no location.
 */
export function matchesLocation(loc: LotLocation | undefined, filter: LocationFilter): boolean {
  if (filter === "all") return true;
  if (!loc) return false;
  if (filter === "home") return loc.home > 0;
  if (filter === "partner") return loc.atPlaces > 0;
  return loc.inTransit > 0;
}

// ---------------------------------------------------------------------------
// What a shipment can still take from its from place: the units held there
// less the units planned shipments from there already reserve, the same rule
// as lot_line_place_availability. The RPC re-checks it under a row lock; this
// only decides what the picker offers.
// ---------------------------------------------------------------------------

export interface HeldLine { game: string; line_id: number; lot_id: number; held: number }
export interface ReservedLine { game: string; line_id: number; quantity: number }
export interface AvailableLine { game: string; line_id: number; lot_id: number; available: number }

export function availableLines(held: HeldLine[], reserved: ReservedLine[]): AvailableLine[] {
  const taken = new Map<string, number>();
  for (const r of reserved) taken.set(lineKey(r.game, r.line_id), (taken.get(lineKey(r.game, r.line_id)) ?? 0) + Number(r.quantity));
  const out: AvailableLine[] = [];
  for (const h of held) {
    const available = Number(h.held) - (taken.get(lineKey(h.game, h.line_id)) ?? 0);
    if (available > 0) out.push({ game: h.game, line_id: h.line_id, lot_id: h.lot_id, available });
  }
  return out;
}

export interface AvailableLot { lotId: number; units: number; lines: AvailableLine[] }

export function groupAvailableByLot(lines: AvailableLine[]): AvailableLot[] {
  const byLot = new Map<number, AvailableLot>();
  for (const line of lines) {
    const lot = byLot.get(line.lot_id) ?? { lotId: line.lot_id, units: 0, lines: [] };
    lot.units += line.available;
    lot.lines.push(line);
    byLot.set(line.lot_id, lot);
  }
  return [...byLot.values()].sort((a, b) => b.lotId - a.lotId);
}

// ---------------------------------------------------------------------------
// lot_line_location_conflicts_v, in words
// ---------------------------------------------------------------------------

export const CONFLICT_REASONS = ["sold_while_away", "shipped_more_than_held", "draft_in_shipment"] as const;
export type ConflictReason = (typeof CONFLICT_REASONS)[number];

export interface LocationConflict {
  game: string;
  line_id: number;
  lot_id: number;
  quantity: number;
  qty_remaining: number;
  qty_shipped_away: number;
  qty_over_shipped: number;
  reason: string;
  finalized: boolean;
}

export const LOCATION_CONFLICT_COLUMNS =
  "game, line_id, lot_id, quantity, qty_remaining, qty_shipped_away, qty_over_shipped, reason, finalized";

/** The plain-language explanation of a conflict; an unknown reason still says something true. */
export function conflictReasonKey(reason: string): TranslationKey {
  switch (reason) {
    case "sold_while_away": return "location.conflict.sold_while_away";
    case "shipped_more_than_held": return "location.conflict.shipped_more_than_held";
    case "draft_in_shipment": return "location.conflict.draft_in_shipment";
    default: return "location.conflict.unknown";
  }
}

// ---------------------------------------------------------------------------
// The errors the shipment rules raise, made readable. Each parser matches the
// backend's exact wording (000723) and returns null for anything else, so an
// unrecognized error is still shown, just verbatim.
// ---------------------------------------------------------------------------

export interface ShipmentDeleteBlock {
  lotId: number;
  lineId: number;
  shipmentId: number;
  status: string;
  /** Received or lost: its units moved, so the line can never be deleted. */
  moved: boolean;
}

// refuse_shipped_lot_line_delete, SQLSTATE 23503:
//   lot L line N is in shipment S, which is received: its units moved, so the line cannot be deleted
//   lot L line N is in shipment S (planned): remove it from the shipment before deleting it
const MOVED = /lot (\d+) line (\d+) is in shipment (\d+), which is (\w+): its units moved/;
const REMOVABLE = /lot (\d+) line (\d+) is in shipment (\d+) \((\w+)\): remove it from the shipment/;

function errorParts(error: unknown): { code: string; message: string } {
  if (!error || typeof error !== "object") return { code: "", message: typeof error === "string" ? error : "" };
  const e = error as { code?: unknown; message?: unknown };
  return { code: typeof e.code === "string" ? e.code : "", message: typeof e.message === "string" ? e.message : "" };
}

export function parseShipmentDeleteBlock(error: unknown): ShipmentDeleteBlock | null {
  const { code, message } = errorParts(error);
  if (code && code !== "23503") return null;
  const moved = MOVED.exec(message);
  const hit = moved ?? REMOVABLE.exec(message);
  if (!hit) return null;
  return {
    lotId: Number(hit[1]), lineId: Number(hit[2]), shipmentId: Number(hit[3]), status: hit[4], moved: moved != null,
  };
}

// set_shipment_item / add_lot_to_shipment on a draft:
//   lot L is not finalized; finalize it before adding it to a shipment
const NOT_FINALIZED = /lot (\d+) is not finalized; finalize it before adding it to a shipment/;

export function parseDraftShipmentError(error: unknown): number | null {
  const hit = NOT_FINALIZED.exec(errorParts(error).message);
  return hit ? Number(hit[1]) : null;
}
