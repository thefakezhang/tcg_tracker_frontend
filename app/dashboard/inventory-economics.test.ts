import { describe, expect, it } from "vitest";
import {
  inventoryEconomicsTotals,
  overheadShareOf,
  purchaseCostOf,
  soldOverheadOf,
  type InventoryEconomicsRow,
} from "./inventory-economics";

function row(
  patch: Partial<InventoryEconomicsRow>,
): InventoryEconomicsRow {
  return {
    line_key: "pokemon:1",
    lot_line_id: 1,
    lot_id: 10,
    trip_id: 2,
    trip_name: "Tokyo",
    leg: "import",
    acquired_at: "2026-07-01",
    finalized_at: "2026-07-02",
    game: "pokemon",
    item_type: "single",
    card_id: 42,
    product_id: null,
    condition_id: 1,
    psa_grade: 0,
    sealed_condition: null,
    variant_edition: null,
    name: "Test",
    english_name: null,
    set_code: "TST",
    card_number: "001",
    image_url: null,
    quantity: 2,
    qty_remaining: 1,
    qty_sold: 1,
    lifecycle_status: "partial",
    direct_purchase_cost_usd: 10,
    acquisition_cost_alloc_usd: 2,
    landed_cost_usd: 12,
    trip_overhead_alloc_usd: 0,
    shipment_overhead_alloc_usd: 0,
    on_hand_cost_usd: 6,
    gross_usd: 20,
    sale_expenses_usd: 3,
    net_proceeds_usd: 17,
    cogs_usd: 6,
    profit_usd: 11,
    allocation_snapshot: {},
    finalization_snapshot: null,
    sale_activity: [],
    ...patch,
  };
}

describe("inventory economics totals", () => {
  it("keeps direct, acquisition, purchase cost, overhead, on-hand, and real profit distinct", () => {
    expect(inventoryEconomicsTotals([
      row({}),
      row({
        line_key: "pokemon:2",
        direct_purchase_cost_usd: 5,
        acquisition_cost_alloc_usd: -1,
        landed_cost_usd: 4,
        on_hand_cost_usd: 0,
        net_proceeds_usd: 8,
        profit_usd: 4,
      }),
    ])).toEqual({
      directPurchaseUsd: 15,
      acquisitionCostsUsd: 1,
      purchaseCostUsd: 16,
      overheadShareUsd: 0,
      onHandCostUsd: 6,
      netProceedsUsd: 25,
      realProfitUsd: 15,
    });
  });
});

// Invented figures: a line of 4 copies with $40 purchase cost and $6 of
// overhead (trip $5, shipment $1), 1 sold.
describe("the three figures of a line", () => {
  const line = row({
    quantity: 4, qty_sold: 1, qty_remaining: 3, direct_purchase_cost_usd: 38, acquisition_cost_alloc_usd: 2,
    landed_cost_usd: 46, trip_overhead_alloc_usd: 5, shipment_overhead_alloc_usd: 1,
  });
  it("takes the overhead share back out of the view's landed cost", () => {
    expect(overheadShareOf(line)).toBe(6);
    expect(purchaseCostOf(line)).toBe(40);
  });
  it("spreads the overhead share over the copies sold as the view does", () => {
    expect(soldOverheadOf(line)).toBe(1.5);
    expect(soldOverheadOf(row({ quantity: 3, qty_sold: 1, trip_overhead_alloc_usd: 1, shipment_overhead_alloc_usd: 0 }))).toBe(0.33);
  });
  it("totals the purchase cost and the overhead share apart", () => {
    const totals = inventoryEconomicsTotals([line, row({ line_key: "pokemon:2" })]);
    expect(totals.purchaseCostUsd).toBe(52);
    expect(totals.overheadShareUsd).toBe(6);
  });
});
