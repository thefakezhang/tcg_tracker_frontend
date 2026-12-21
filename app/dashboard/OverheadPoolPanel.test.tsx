// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "./LanguageContext";
import OverheadPoolPanel from "./OverheadPoolPanel";
import type { PoolRef } from "./overhead-pool";

const transport = vi.hoisted(() => ({
  pool: null as Record<string, unknown> | null,
  poolError: null as Record<string, unknown> | null,
  increments: [] as Record<string, unknown>[],
  rpcError: null as Record<string, unknown> | null,
  rpc: [] as [string, Record<string, unknown>][],
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      transport.rpc.push([fn, args]);
      return { data: null, error: transport.rpcError };
    },
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        then: (resolve: (r: unknown) => unknown) => {
          if (table === "overhead_pool_status_v") {
            return Promise.resolve(transport.poolError
              ? { data: null, error: transport.poolError }
              : { data: transport.pool ? [transport.pool] : [], error: null }).then(resolve);
          }
          if (table === "overhead_freezes") return Promise.resolve({ data: transport.increments, error: null }).then(resolve);
          throw new Error(`Unexpected read: ${table}`);
        },
      };
      return query;
    },
  }),
}));

// Invented figures throughout.
const BASE = {
  cost_usd: "120.00", capitalized_usd: "0", unallocated_usd: "0", relieved_usd: "0", relieved_to_cogs_usd: "0",
  relieved_to_shrinkage_usd: "0", in_stock_usd: "0", charged_usd: "120.00", increments: 0, first_frozen_on: null,
  last_frozen_on: null, line_count: 0, blocking_draft_lot_ids: [], can_freeze: false,
};

beforeEach(() => {
  localStorage.clear();
  transport.pool = null;
  transport.poolError = null;
  transport.increments = [];
  transport.rpcError = null;
  transport.rpc = [];
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

async function renderPanel(ref: PoolRef) {
  await act(async () => {
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <LanguageProvider><OverheadPoolPanel pool={ref} /></LanguageProvider>
      </SWRConfig>,
    );
  });
}

describe("OverheadPoolPanel", () => {
  it("renders nothing before the migration", async () => {
    transport.poolError = { code: "PGRST205", message: "Could not find the table" };
    await renderPanel({ kind: "trip", tripId: 3 });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByTestId("overhead-pool-panel")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("names the draft lots that block a trip's freeze and offers no freeze button", async () => {
    transport.pool = { ...BASE, pool_kind: "trip", trip_id: 3, shipment_id: null, overhead_status: "provisional", blocking_draft_lot_ids: [41, 42] };
    await renderPanel({ kind: "trip", tripId: 3 });
    expect(await screen.findByTestId("overhead-pool-blocking")).toHaveProperty("textContent", expect.stringContaining("#41, #42"));
    expect(screen.getByTestId("overhead-pool-status").textContent).toBe("Provisional");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("marks a received shipment's costs complete", async () => {
    transport.pool = { ...BASE, pool_kind: "shipment", trip_id: null, shipment_id: 5, overhead_status: "provisional", can_freeze: true };
    await renderPanel({ kind: "shipment", shipmentId: 5 });
    fireEvent.click(await screen.findByRole("button", { name: "Costs complete" }));
    await waitFor(() => expect(transport.rpc).toEqual([["freeze_overhead_pool", { p_shipment_id: 5 }]]));
  });

  it("shows where a frozen trip's travel is, its increments, and allocates late costs", async () => {
    transport.pool = {
      ...BASE, pool_kind: "trip", trip_id: 3, shipment_id: null, overhead_status: "frozen", cost_usd: "130.00",
      capitalized_usd: "120.00", unallocated_usd: "10.00", relieved_usd: "50.00", relieved_to_cogs_usd: "50.00",
      in_stock_usd: "70.00", charged_usd: "50.00", increments: 1, line_count: 3, can_freeze: true,
    };
    transport.increments = [{ increment_no: 1, frozen_on: "2026-06-10", pool_usd: "120.00", disposition: "capitalized", note: null }];
    await renderPanel({ kind: "trip", tripId: 3 });
    expect((await screen.findByTestId("overhead-pool-in-stock")).textContent).toContain("$70.00");
    expect(screen.getByTestId("overhead-pool-unallocated").textContent).toContain("$10.00");
    expect(await screen.findByText(/Frozen on Jun 10, 2026: \$120\.00/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Allocate late costs" }));
    await waitFor(() => expect(transport.rpc).toEqual([["freeze_overhead_pool", { p_trip_id: 3 }]]));
  });

  it("says why a freeze was refused, next to the button", async () => {
    transport.pool = { ...BASE, pool_kind: "shipment", trip_id: null, shipment_id: 5, overhead_status: "provisional", can_freeze: true };
    transport.rpcError = { code: "P0001", message: "shipment 5 is sent: its costs can be marked complete once it is received or lost" };
    await renderPanel({ kind: "shipment", shipmentId: 5 });
    fireEvent.click(await screen.findByRole("button", { name: "Costs complete" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/received or lost/);
  });
});
