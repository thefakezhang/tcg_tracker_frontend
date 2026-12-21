import { describe, expect, it, vi } from "vitest";
import {
  capitalizedNotCharged, fetchOverheadPool, freezeOverheadPool, isOverheadSchemaMissing, parseOverheadPool,
} from "./overhead-pool";

// Invented figures throughout.
const ROW = {
  pool_kind: "trip", trip_id: 3, shipment_id: null, overhead_status: "frozen",
  cost_usd: "110.00", capitalized_usd: "100.00", unallocated_usd: "10.00", relieved_usd: "40.00",
  relieved_to_cogs_usd: "35.00", relieved_to_shrinkage_usd: "5.00", in_stock_usd: "60.00", charged_usd: "40.00",
  increments: 1, first_frozen_on: "2026-06-10", last_frozen_on: "2026-06-10", line_count: 4,
  blocking_draft_lot_ids: [], can_freeze: true,
};

function client(result: { data?: unknown; error?: unknown }) {
  const eqs: [string, unknown][] = [];
  const query = {
    select: () => query,
    eq: (c: string, v: unknown) => { eqs.push([c, v]); return query; },
    then: (resolve: (r: unknown) => unknown) => Promise.resolve({ data: result.data ?? null, error: result.error ?? null }).then(resolve),
  };
  return { eqs, from: vi.fn(() => query), rpc: vi.fn(async () => ({ data: 1, error: null })) };
}

describe("parseOverheadPool", () => {
  it("reads a pool row", () => {
    const pool = parseOverheadPool(ROW)!;
    expect(pool).toMatchObject({ poolKind: "trip", tripId: 3, shipmentId: null, status: "frozen", inStockUsd: 60, unallocatedUsd: 10, canFreeze: true });
  });
  it("refuses a row it cannot trust", () => {
    expect(parseOverheadPool({ ...ROW, overhead_status: "thawed" })).toBeNull();
    expect(parseOverheadPool({ ...ROW, pool_kind: "lot" })).toBeNull();
  });
  it("keeps the draft lots that block a trip's freeze", () => {
    expect(parseOverheadPool({ ...ROW, overhead_status: "provisional", blocking_draft_lot_ids: [7, 9] })!.blockingDraftLotIds).toEqual([7, 9]);
  });
});

describe("before the migration", () => {
  it("recognises a missing view or function", () => {
    expect(isOverheadSchemaMissing({ code: "PGRST205" })).toBe(true);
    expect(isOverheadSchemaMissing({ code: "PGRST202" })).toBe(true);
    expect(isOverheadSchemaMissing({ code: "42501" })).toBe(false);
    expect(isOverheadSchemaMissing(null)).toBe(false);
  });
  it("answers no pool, so the panel stays out of the way", async () => {
    expect(await fetchOverheadPool(client({ error: { code: "PGRST205", message: "not found" } }), { kind: "trip", tripId: 3 })).toBeNull();
  });
  it("still throws any other failure", async () => {
    await expect(fetchOverheadPool(client({ error: { code: "42501", message: "denied" } }), { kind: "trip", tripId: 3 })).rejects.toMatchObject({ code: "42501" });
  });
});

describe("reading and freezing a pool", () => {
  it("scopes the read to the pool", async () => {
    const c = client({ data: [{ ...ROW, pool_kind: "shipment", trip_id: null, shipment_id: 5 }] });
    const pool = await fetchOverheadPool(c, { kind: "shipment", shipmentId: 5 });
    expect(pool?.shipmentId).toBe(5);
    expect(c.eqs).toEqual([["pool_kind", "shipment"], ["shipment_id", 5]]);
  });
  it("freezes a trip or a shipment by its own argument", async () => {
    const c = client({});
    await freezeOverheadPool(c, { kind: "trip", tripId: 3 });
    await freezeOverheadPool(c, { kind: "shipment", shipmentId: 5 });
    expect(c.rpc.mock.calls).toEqual([
      ["freeze_overhead_pool", { p_trip_id: 3 }],
      ["freeze_overhead_pool", { p_shipment_id: 5 }],
    ]);
  });
});

describe("capitalizedNotCharged", () => {
  it("is what frozen pools hold in stock or wait to allocate, and nothing of the others", () => {
    const frozen = parseOverheadPool(ROW)!;
    const provisional = parseOverheadPool({ ...ROW, overhead_status: "provisional", in_stock_usd: "0", unallocated_usd: "0" })!;
    expect(capitalizedNotCharged([frozen, provisional])).toBe(70);
    expect(capitalizedNotCharged([])).toBe(0);
  });
});
