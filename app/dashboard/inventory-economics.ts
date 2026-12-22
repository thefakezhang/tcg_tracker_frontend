export interface SaleActivity {
  sale_id: number;
  sale_group: number | null;
  sold_at: string;
  quantity: number;
  gross_usd: number;
  expenses_usd: number;
  cogs_usd: number;
  profit_usd: number;
}

export interface InventoryEconomicsRow {
  line_key: string;
  lot_line_id: number;
  lot_id: number;
  trip_id: number | null;
  trip_name: string | null;
  leg: "import" | "export";
  acquired_at: string;
  finalized_at: string | null;
  game: "pokemon" | "mtg" | "pokemon_sealed";
  item_type: "single" | "sealed";
  card_id: number | null;
  product_id: number | null;
  condition_id: number | null;
  psa_grade: number | null;
  sealed_condition: string | null;
  variant_edition: string | null;
  name: string;
  english_name: string | null;
  set_code: string;
  card_number: string | null;
  image_url: string | null;
  quantity: number;
  qty_remaining: number;
  qty_sold: number;
  // "depleted": nothing on hand and not all of it sold, i.e. written off.
  lifecycle_status: "unsold" | "partial" | "sold" | "depleted";
  direct_purchase_cost_usd: number;
  acquisition_cost_alloc_usd: number;
  // Purchase cost plus the overhead share: backend inventory_economics_v adds
  // the line's share of trip travel and shipment costs to its landed cost, and
  // carries it into on_hand_cost_usd, cogs_usd and profit_usd too.
  landed_cost_usd: number;
  /** The line's share of its trip's travel (backend 000710, 000723). */
  trip_overhead_alloc_usd: number;
  /** The line's share of the costs of the shipments that carried it (000723). */
  shipment_overhead_alloc_usd: number;
  on_hand_cost_usd: number;
  gross_usd: number;
  sale_expenses_usd: number;
  net_proceeds_usd: number;
  cogs_usd: number;
  profit_usd: number;
  allocation_snapshot: Record<string, unknown>;
  finalization_snapshot: Record<string, unknown> | null;
  sale_activity: SaleActivity[];
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** The line's overhead share: its part of trip travel and shipment costs. */
export function overheadShareOf(row: Pick<InventoryEconomicsRow, "trip_overhead_alloc_usd" | "shipment_overhead_alloc_usd">): number {
  return cents(Number(row.trip_overhead_alloc_usd ?? 0) + Number(row.shipment_overhead_alloc_usd ?? 0));
}

/**
 * The line's purchase cost: what its copies cost to buy, with the lot's
 * shipping, tax and fees (direct purchase plus acquisition costs). The view's
 * landed cost adds the overhead share, so this takes it back out.
 */
export function purchaseCostOf(row: Pick<InventoryEconomicsRow, "landed_cost_usd" | "trip_overhead_alloc_usd" | "shipment_overhead_alloc_usd">): number {
  return cents(Number(row.landed_cost_usd) - overheadShareOf(row));
}

/** The overhead share of the copies sold, as the view spreads it into COGS. */
export function soldOverheadOf(row: Pick<InventoryEconomicsRow, "quantity" | "qty_sold" | "trip_overhead_alloc_usd" | "shipment_overhead_alloc_usd">): number {
  const quantity = Number(row.quantity);
  return quantity > 0 ? cents((overheadShareOf(row) * Number(row.qty_sold)) / quantity) : 0;
}

export interface InventoryEconomicsTotals {
  directPurchaseUsd: number;
  acquisitionCostsUsd: number;
  /** Purchase cost: direct purchase plus acquisition costs, no overhead. */
  purchaseCostUsd: number;
  /** Overhead share: trip travel plus shipment costs the lines shoulder. */
  overheadShareUsd: number;
  /** What the unsold copies carry: purchase cost plus overhead share. */
  onHandCostUsd: number;
  netProceedsUsd: number;
  /** Net proceeds less the sold copies' purchase cost and overhead share. */
  realProfitUsd: number;
}

export function inventoryEconomicsTotals(
  rows: InventoryEconomicsRow[],
): InventoryEconomicsTotals {
  return rows.reduce<InventoryEconomicsTotals>(
    (totals, row) => ({
      directPurchaseUsd:
        totals.directPurchaseUsd + Number(row.direct_purchase_cost_usd),
      acquisitionCostsUsd:
        totals.acquisitionCostsUsd
        + Number(row.acquisition_cost_alloc_usd),
      purchaseCostUsd: cents(totals.purchaseCostUsd + purchaseCostOf(row)),
      overheadShareUsd: cents(totals.overheadShareUsd + overheadShareOf(row)),
      onHandCostUsd: totals.onHandCostUsd + Number(row.on_hand_cost_usd),
      netProceedsUsd:
        totals.netProceedsUsd + Number(row.net_proceeds_usd),
      realProfitUsd:
        totals.realProfitUsd + Number(row.profit_usd),
    }),
    {
      directPurchaseUsd: 0,
      acquisitionCostsUsd: 0,
      purchaseCostUsd: 0,
      overheadShareUsd: 0,
      onHandCostUsd: 0,
      netProceedsUsd: 0,
      realProfitUsd: 0,
    },
  );
}
