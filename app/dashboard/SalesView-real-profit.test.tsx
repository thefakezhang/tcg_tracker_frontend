// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SWRConfig } from "swr";
import { LanguageProvider } from "./LanguageContext";
import SalesView from "./SalesView";

const transport = vi.hoisted(() => ({
  overhead: [] as Record<string, unknown>[],
  overheadFails: false,
  sales: [] as Record<string, unknown>[],
  customers: [] as Record<string, unknown>[],
  customersFail: false,
}));

// One card sold on eBay: $60 gross, $10 fees, $30 COGS, $20 margin.
const SALE = {
  sale_id: 11, kind: "single", game: "pokemon", sale_group: null,
  regional_name: "Typhlosion", english_name: "Typhlosion", set_code: "SV6a", card_number: "074", misc_info: null, variant_label: null,
  leg: "import", sold_at: "2026-12-12", quantity: 1, gross_usd: 60, fees_usd: 10, cogs_usd: 30, margin_usd: 20,
  orig_currency: "USD", proceeds_orig: 60, fx_rate_used: 1, is_reverted: false, lot_status: null, customer_id: 3,
};

// Two cards sold in Japan, both invented: one for yen, and one booked in
// dollars to a shop whose location is in Japan.
const YEN_SALE = {
  ...SALE, sale_id: 12, regional_name: "Fixture Export", leg: "export", sold_at: "2026-12-11",
  gross_usd: 100, fees_usd: 0, cogs_usd: 70, margin_usd: 30, orig_currency: "JPY", proceeds_orig: 15000, fx_rate_used: 0.0066667, customer_id: null,
};
const SHOP_SALE = {
  ...SALE, sale_id: 13, regional_name: "Fixture Shop Sale", leg: "export", sold_at: "2026-12-10",
  gross_usd: 40, fees_usd: 0, cogs_usd: 30, margin_usd: 10, customer_id: 8,
};

// The real ledger view and paging; only the Supabase transport is replaced.
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: vi.fn(),
    from: (table: string) => {
      let start = 0;
      let end = Infinity;
      const query = {
        select: () => query, eq: () => query, in: () => query, order: () => query,
        limit: () => query,
        range: (from: number, to: number) => { start = from; end = to; return query; },
        then: (resolve: (result: unknown) => unknown) => {
          if (table === "customers" && transport.customersFail) {
            return Promise.resolve({ data: null, error: { message: "connection reset" } }).then(resolve);
          }
          if (table === "sales_ledger_trip_overhead_v" && transport.overheadFails) {
            return Promise.resolve({ data: null, error: { message: "relation does not exist" } }).then(resolve);
          }
          const rows = table === "sales_ledger_v" ? transport.sales
            : table === "sales_ledger_trip_overhead_v" ? transport.overhead
            : table === "customers" ? transport.customers
            : [];
          return Promise.resolve({ data: rows.slice(start, end + 1), error: null }).then(resolve);
        },
      };
      return query;
    },
  }),
}));

beforeEach(() => {
  localStorage.clear();
  transport.overhead = [{ game: "pokemon", sale_id: 11, overhead_alloc_usd: "15.00" }];
  transport.overheadFails = false;
  transport.sales = [SALE];
  transport.customersFail = false;
  transport.customers = [{ customer_id: 3, location: "Ohio" }, { customer_id: 8, location: "Akihabara, Tokyo" }];
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

async function renderView() {
  await act(async () => {
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <LanguageProvider><SalesView /></LanguageProvider>
      </SWRConfig>,
    );
  });
}

describe("All sales shows purchase cost, overhead share and real profit", () => {
  it("has the three figures side by side", async () => {
    await renderView();
    // $30 purchase cost, $15 overhead share; $20 after purchase cost less $15
    // is $5 of real profit, 8.3% of $60.
    expect(await screen.findByText("$5 · 8.3%")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Purchase cost" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Overhead share" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Real profit" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Fully loaded cost" })).toBeNull();
    expect(screen.getByText("$30")).toBeTruthy();
    expect(screen.getByText("$15")).toBeTruthy();
    expect(screen.getByText("Sold for dollars: $60 gross · $30 purchase cost · $15 overhead share · $5 real profit")).toBeTruthy();
  });

  it("shows the profit after purchase cost, marked, when the overhead share cannot be read", async () => {
    transport.overheadFails = true;
    await renderView();
    const profit = await screen.findByText("$20 · 33.3%*");
    expect(profit.getAttribute("title")).toBe("* The overhead share could not be loaded, so this is the profit after purchase cost only, before overhead. Reload to try again.");
    expect(screen.getByText("Sold for dollars: $60 gross · $30 purchase cost · $20 profit after purchase cost, before overhead (* the overhead share could not be loaded)")).toBeTruthy();
  });

  it("keeps the sales made in Japan out of the total and shows them apart", async () => {
    transport.sales = [SALE, YEN_SALE, SHOP_SALE];
    await renderView();
    await screen.findByText(/Fixture Export/);
    // Only the eBay sale is in the total; the yen sale and the dollar sale to
    // the shop in Tokyo sit in Japanese stock: $140 gross, $30 + $10 margin.
    expect(screen.getByText("Sold for dollars: $60 gross · $30 purchase cost · $15 overhead share · $5 real profit")).toBeTruthy();
    expect(screen.getByText("Sold in Japan, not in the total (released per trip as its Japanese stock sells): $140 gross · $40 after purchase cost and overhead share")).toBeTruthy();
    // Each of them is marked where its real profit would be.
    expect(screen.getAllByText("Sold in JP")).toHaveLength(2);
    const yenRow = screen.getByText(/Fixture Export/).closest("tr");
    expect(yenRow?.textContent).toContain("Sold in JP");
  });

  it("fails the view rather than count a sale in Japan as one for dollars when the buyers cannot be read", async () => {
    transport.customersFail = true;
    await renderView();
    expect(await screen.findByRole("button", { name: /retry/i })).toBeTruthy();
    expect(screen.queryByText(/Sold for dollars/)).toBeNull();
  });
});
