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
        if (table === "customers") return [
          { customer_id: 49, name: "eBay", location: null },
          { customer_id: 70, name: "Fixture Shop", location: "Tokyo" },
        ];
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
  transport.overhead = [{ game: "pokemon", sale_id: 11, overhead_alloc_usd: "15.00" }];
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

describe("Sales history shows purchase cost, overhead share and real profit", () => {
  it("names each figure's stage, by sale and by card", async () => {
    await renderTab();
    // By sale: $30 purchase cost, $15 overhead share, and $20 after purchase
    // cost less $15 is $5 of real profit, 8.3% of $60.
    expect(await screen.findByText("Purchase cost $30")).toBeTruthy();
    expect(screen.getByText("Overhead share $15").getAttribute("title")).toMatch(/^The share of the trip's travel/);
    expect(screen.getByText("Real profit $5 · 8.3%")).toBeTruthy();
    expect(screen.queryByText(/Fully loaded/)).toBeNull();
    expect(screen.queryByText(/COGS/)).toBeNull();

    // By card, as a table: one column per figure, sortable, in cents.
    fireEvent.click(screen.getByRole("tab", { name: "By card" }));
    expect(await screen.findByRole("button", { name: /Purchase cost/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Overhead share/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Real profit$/ })).toBeTruthy();
    expect(screen.getByText("$30.00")).toBeTruthy();
    expect(screen.getByText("$15.00")).toBeTruthy();
    expect(screen.getByText("$5.00")).toBeTruthy();
    expect(screen.getByText("8.3%")).toBeTruthy();
  });

  it("totals the sales made for dollars, and keeps the sales made in Japan apart", async () => {
    // Invented: a yen sale, and a dollar sale to a shop located in Tokyo.
    transport.ledger = [
      SALE,
      { ...SALE, sale_id: 12, regional_name: "Fixture Yen", gross_usd: 100, fees_usd: 0, cogs_usd: 70, margin_usd: 30, orig_currency: "JPY", customer_id: null },
      { ...SALE, sale_id: 13, regional_name: "Fixture Tokyo", gross_usd: 40, fees_usd: 0, cogs_usd: 30, margin_usd: 10, customer_id: 70 },
    ];
    await renderTab();
    expect(await screen.findByText("Sold for dollars: $60 gross · $30 purchase cost · $15 overhead share · $5 real profit")).toBeTruthy();
    expect(screen.getByText("Sold in Japan, not in the total (released per trip as its Japanese stock sells): $140 gross · $40 after purchase cost and overhead share")).toBeTruthy();
    // Their last figure says where it is, never "Real profit".
    expect(screen.getByText("Sold in Japan, after purchase cost and overhead share $30 · 30%")).toBeTruthy();
    expect(screen.getByText("Sold in Japan, after purchase cost and overhead share $10 · 25%")).toBeTruthy();
    expect(screen.getByText("Real profit $5 · 8.3%")).toBeTruthy();
    // The by-card table marks them in the real profit column.
    fireEvent.click(screen.getByRole("tab", { name: "By card" }));
    expect(await screen.findAllByText("Sold in JP")).toHaveLength(2);
  });

  it("treats a sale with no overhead row as shouldering none", async () => {
    transport.overhead = [];
    await renderTab();
    expect(await screen.findByText("Overhead share $0")).toBeTruthy();
    expect(screen.getByText("Real profit $20 · 33.3%")).toBeTruthy();
  });

  it("shows the profit after purchase cost, marked, when the overhead share cannot be read", async () => {
    transport.overheadFails = true;
    await renderTab();
    expect(await screen.findByText("Overhead share *")).toBeTruthy();
    const profit = screen.getByText("Real profit $20 · 33.3%*");
    expect(profit.getAttribute("title")).toBe("* The overhead share could not be loaded, so this is the profit after purchase cost only, before overhead. Reload to try again.");
  });
});
