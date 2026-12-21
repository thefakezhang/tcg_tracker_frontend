// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../LanguageContext";
import SalesTab from "./SalesTab";

const transport = vi.hoisted(() => ({
  ledger: [] as Record<string, unknown>[],
  overhead: [] as Record<string, unknown>[],
  overheadFails: false,
}));

// The real SalesTab and paging; only the Supabase transport is replaced.
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: vi.fn(),
    from: (table: string) => {
      let start = 0;
      let end = Infinity;
      const data = () => {
        if (table === "inventory_holdings_v") return [];
        if (table === "exchange_rates") return [{ from_currency: "JPY", to_currency: "USD", rate: 0.0067 }];
        if (table === "conditions") return [{ condition_id: 1, code: "NM", tier: 1 }];
        if (table === "customers") return [{ customer_id: 49, name: "eBay" }];
        if (table === "sales_ledger_v") return transport.ledger;
        if (table === "sales_ledger_trip_overhead_v") return transport.overhead;
        if (table === "sale_lots" || table === "bulk_sales") return [];
        throw new Error(`Unexpected read: ${table}`);
      };
      const query = {
        select: () => query,
        eq: () => query,
        in: () => query,
        order: () => query,
        range: (from: number, to: number) => { start = from; end = to; return query; },
        then: (resolve: (result: unknown) => unknown) => {
          if (table === "sales_ledger_trip_overhead_v" && transport.overheadFails) {
            return Promise.resolve({ data: null, error: { message: "relation does not exist" } }).then(resolve);
          }
          return Promise.resolve({ data: data().slice(start, end + 1), error: null }).then(resolve);
        },
      };
      return query;
    },
  }),
}));

// One card sold on eBay: $60 gross, $10 fees, $30 COGS, $20 margin.
const SALE = {
  sale_id: 11, kind: "single", game: "pokemon", sale_group: null,
  card_id: 5, product_id: null, condition_id: 1, psa_grade: 0,
  sealed_condition: null, variant_edition: null,
  regional_name: "Typhlosion", set_code: "SV6a", card_number: "074", misc_info: null, variant_label: null, image_url: null,
  sold_at: "2026-12-12", quantity: 1, gross_usd: 60, fees_usd: 10, cogs_usd: 30, margin_usd: 20,
  orig_currency: "USD", proceeds_orig: 60, fx_rate_used: 1, is_reverted: false, customer_id: 49,
  lot_status: null,
};

beforeEach(() => {
  localStorage.clear();
  transport.ledger = [SALE];
  // A booked (frozen) share: no provisional mark.
  transport.overhead = [{ game: "pokemon", sale_id: 11, overhead_alloc_usd: "15.00", overhead_status: "frozen" }];
  transport.overheadFails = false;
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderTab() {
  await act(async () => {
    render(<LanguageProvider><SalesTab tripId={10} /></LanguageProvider>);
  });
}

describe("Sales history shows the fully loaded cost", () => {
  it("shows COGS plus travel as the cost and the margin after travel, with no purchase-only figure", async () => {
    await renderTab();
    // By sale: $30 COGS + $15 travel = $45; $20 margin - $15 = $5, 8.3% of $60.
    const cost = await screen.findByText("Fully loaded cost $45");
    expect(cost.getAttribute("title")).toMatch(/^Landed cost plus an allocated share/);
    expect(screen.getByText("$5 · 8.3%")).toBeTruthy();
    // The purchase-only cost and the pre-travel margin are gone.
    expect(screen.queryByText(/COGS/)).toBeNull();
    expect(screen.queryByText(/\$30/)).toBeNull();
    expect(screen.queryByText(/\$20/)).toBeNull();

    // By card, as a table: one cost column, sortable, in cents.
    fireEvent.click(screen.getByRole("tab", { name: "By card" }));
    expect(await screen.findByRole("button", { name: /Fully loaded cost/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /COGS/ })).toBeNull();
    expect(screen.getByText("$45.00")).toBeTruthy();
    expect(screen.getByText("$5.00")).toBeTruthy();
    expect(screen.getByText("8.3%")).toBeTruthy();
  });

  it("marks a share that is still a provisional estimate", async () => {
    transport.overhead = [{ game: "pokemon", sale_id: 11, overhead_alloc_usd: "15.00", overhead_status: "provisional" }];
    await renderTab();
    const cost = await screen.findByText("Fully loaded cost $45~");
    expect(cost.getAttribute("title")).toMatch(/provisional estimate/);
    expect(screen.getByText("$5 · 8.3%~")).toBeTruthy();
  });

  it("treats a sale with no travel row as carrying none", async () => {
    transport.overhead = [];
    await renderTab();
    expect(await screen.findByText("Fully loaded cost $30")).toBeTruthy();
    expect(screen.getByText("$20 · 33.3%")).toBeTruthy();
  });

  it("falls back to the figures before travel, marked, when the travel share cannot be read", async () => {
    transport.overheadFails = true;
    await renderTab();
    const cost = await screen.findByText("Fully loaded cost $30*");
    expect(cost.getAttribute("title")).toBe("* The travel and shipping share could not be loaded, so this figure is before it. Reload to try again.");
    expect(screen.getByText("$20 · 33.3%*")).toBeTruthy();
  });
});
