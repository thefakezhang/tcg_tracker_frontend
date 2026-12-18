// The Lots page's list: every acquisition lot, including lots with no trip,
// filtered by trip, by where its units are and by status. Pure; pinned by
// lots-view-model.test.ts.
import { matchesLocation, type LocationFilter, type LotLocation } from "./shipments/lot-location";

// The SWR key of the Lots page's read, so a shipment change can refresh it.
export const LOTS_VIEW_KEY = "lots-view";

export interface LotListRow {
  lot_id: number;
  trip_id: number | null;
  origin_place_id: number | null;
  leg: string;
  acquired_at: string;
  shop_label: string | null;
  orig_currency: string;
  total_cost_orig: number | null;
  total_cost_usd: number | null;
  lines_imported: boolean;
}

export const LOT_LIST_COLUMNS =
  "lot_id, trip_id, origin_place_id, leg, acquired_at, shop_label, orig_currency, total_cost_orig, total_cost_usd, lines_imported";

/** "all", "none" (lots with no trip) or a trip id. */
export type TripFilter = "all" | "none" | number;
export type StatusFilter = "all" | "draft" | "finalized";

export interface LotFilters {
  search: string;
  trip: TripFilter;
  location: LocationFilter;
  status: StatusFilter;
}

export const DEFAULT_LOT_FILTERS: LotFilters = { search: "", trip: "all", location: "all", status: "all" };

/**
 * The lots the filters keep, newest first. The search matches a lot number
 * (with or without "#") or any part of the shop label.
 */
export function filterLots(
  rows: LotListRow[],
  locations: Map<number, LotLocation>,
  filters: LotFilters,
): LotListRow[] {
  const term = filters.search.trim().toLowerCase();
  const lotNumber = /^#?\d+$/.test(term) ? Number(term.replace("#", "")) : null;
  return rows
    .filter((row) => {
      if (filters.trip === "none" && row.trip_id != null) return false;
      if (typeof filters.trip === "number" && row.trip_id !== filters.trip) return false;
      if (filters.status === "draft" && row.lines_imported) return false;
      if (filters.status === "finalized" && !row.lines_imported) return false;
      if (!matchesLocation(locations.get(row.lot_id), filters.location)) return false;
      if (term) {
        const shopHit = (row.shop_label ?? "").toLowerCase().includes(term);
        if (!shopHit && row.lot_id !== lotNumber) return false;
      }
      return true;
    })
    .sort((a, b) => b.acquired_at.localeCompare(a.acquired_at) || b.lot_id - a.lot_id);
}

/** The Lots page's leaf param: the selected lot. */
export const LOT_PARAM = "lot";

/** The validated `?lot=` value, or null when absent or not a lot number. */
export function parseLotParam(value: string | null | undefined): number | null {
  const trimmed = value?.trim() ?? "";
  if (!/^\d{1,9}$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n > 0 ? n : null;
}

/** The Shipments page's leaf param: the selected shipment. */
export const SHIPMENT_PARAM = "shipment";
export const parseShipmentParam = parseLotParam;
