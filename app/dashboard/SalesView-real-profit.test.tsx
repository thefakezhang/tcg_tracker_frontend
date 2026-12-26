// @vitest-environment jsdom

import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SWRConfig } from "swr";
import { LanguageProvider } from "./LanguageContext";
import SalesView from "./SalesView";

const transport = vi.hoisted(() => ({
  overhead: [] as Record<string, unknown>[],
  overheadFails: false,
  costsFail: false,
  filters: [] as string[],
}));

// One card sold on eBay: $60 gross, $10 fees and postage, $30 COGS, $20 margin.
const SALE = {
  sale_id: 11, kind: "single", game: "pokemon", sale_group: null,
  regional_name: "Typhlosion", english_name: "Typhlosion", set_code: "SV6a", card_number: "074", misc_info: null, variant_label: null,
  leg: "import", sold_at: "2026-12-12", quantity: 1, gross_usd: 60, fees_usd: 10, cogs_usd: 30, margin_usd: 20,
  orig_currency: "USD", proceeds_orig: 60, fx_rate_used: 1, is_reverted: false, lot_status: null,
};

// The period's costs no sale carries: a trip's airfare ($20), a subscription
// ($3) and stock written off ($1).
const COST_LINES = [
  { entry_id: 1, account_id: 16, type: "expense", code: "6030", source: "expense", source_ref: "expense:1", amount_usd: "20.00" },
  { entry_id: 2, account_id: 13, type: "expense", code: "6000", source: "expense", source_ref: "expense:2", amount_usd: "3.00" },
  { entry_id: 3, account_id: 20, type: "expense", code: "6060", source: "inventory_adjustment", source_ref: "adj:1", amount_usd: "1.00" },
];
const EXPENSES = [
  { expense_id: 1, trip_id: 5, shipment_id: null },
  { expense_id: 2, trip_id: null, shipment_id: null },
];

// The real ledger view and paging; only the Supabase transport is replaced.
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: vi.fn(),
    from: (table: string) => {
      let start = 0;
      let end = Infinity;
      const record = (op: string) => (column: string, value: unknown) => {
        transport.filters.push(`${table}.${column}.${op}.${String(value)}`);
        return query;
      };
      const query = {
        select: () => query, eq: record("eq"), neq: record("neq"), in: () => query, gte: record("gte"), lte: record("lte"),
        order: () => query, limit: () => query,
        range: (from: number, to: number) => { start = from; end = to; return query; },
        then: (resolve: (result: unknown) => unknown) => {
          if (table === "sales_ledger_trip_overhead_v" && transport.overheadFails) {
            return Promise.resolve({ data: null, error: { message: "relation does not exist" } }).then(resolve);
          }
          if (table === "gl_all_lines_v" && transport.costsFail) {
            return Promise.resolve({ data: null, error: { message: "timeout" } }).then(resolve);
          }
          const rows = table === "sales_ledger_v" ? [SALE]
            : table === "sales_ledger_trip_overhead_v" ? transport.overhead
            : table === "gl_all_lines_v" ? COST_LINES
            : table === "trip_expenses" ? EXPENSES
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
  transport.costsFail = false;
  transport.filters = [];
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 26, 12));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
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

describe("All sales shows each sale's fees, purchase cost, overhead share and real profit", () => {
  it("has the figures side by side, and the table total", async () => {
    await renderView();
    // $10 fees and postage, $30 purchase cost, $15 overhead share; $60 less
    // all three is $5 of real profit, 8.3% of $60.
    const row = (await screen.findByText(/^Typhlosion/)).closest("tr") as HTMLElement;
    for (const figure of ["$60", "$10", "$30", "$15", "$5 · 8.3%"]) expect(within(row).getByText(figure, { exact: false })).toBeTruthy();
    for (const name of ["Sold", "Fees and postage", "Purchase cost", "Overhead share", "Real profit"]) {
      expect(screen.getAllByRole("columnheader", { name }).length).toBeGreaterThan(0);
    }
    expect(screen.getByText("Table total (1): $60 sold · $10 fees and postage · $30 purchase cost · $15 overhead share · $5 real profit (8.3%)")).toBeTruthy();
  });

  it("shows the profit after purchase cost, marked, when the overhead share cannot be read", async () => {
    transport.overheadFails = true;
    await renderView();
    const profit = await screen.findByText("$20 · 33.3%*");
    expect(profit.getAttribute("title")).toBe("* The overhead share could not be loaded, so this is the profit after purchase cost only, before overhead. Reload to try again.");
    expect(screen.getByText("Table total (1): $60 sold · $10 fees and postage · $30 purchase cost · $20 profit after purchase cost, before overhead (* the overhead share could not be loaded)")).toBeTruthy();
    expect(screen.getByText("* The overhead share could not be loaded, so the real profit column below is the profit after purchase cost only. Reload to try again.")).toBeTruthy();
  });
});

describe("The period summary walks the period's sales down to the books' profit", () => {
  it("reads the last 30 days by default and subtracts every cost no sale carries", async () => {
    await renderView();
    const summary = await screen.findByRole("region", { name: "Profit for Nov 27, 2026 to Dec 26, 2026" });
    // $60 sold, less $30 purchase cost, $10 fees and postage, $20 trip costs
    // paid and $4 running costs: -$4, -6.7% of sales.
    expect(within(summary).getByTestId("period-profit").textContent).toBe("-$4 · -6.7%");
    const step = (label: string) => within(summary).getByText(label).closest("tr")?.textContent;
    expect(step("Purchase cost of the cards sold")).toBe("Purchase cost of the cards sold-$30$3050%");
    expect(step("Fees and postage")).toBe("Fees and postage-$10$2033.3%");
    expect(step("Trip and shipment costs paid in this period")).toBe("Trip and shipment costs paid in this period-$20$00%");
    expect(step("Running costs paid in this period")).toBe("Running costs paid in this period-$4-$4-6.7%");
    expect(within(summary).getByText("Sales: 1")).toBeTruthy();
    expect(within(summary).getByText(/charges each sale its own share of its trip's costs instead: \$15 for these sales, leaving \$5 \(8\.3%\) before running costs/)).toBeTruthy();
    expect(within(summary).getByText("Running costs came to 6.7% of sales in this period, so a sale needs a real profit above 6.7% to add to the bottom line.")).toBeTruthy();
    // Both reads are bounded by the period.
    expect(transport.filters).toEqual(expect.arrayContaining([
      "sales_ledger_v.sold_at.gte.2026-11-27", "sales_ledger_v.sold_at.lte.2026-12-26",
      "gl_all_lines_v.entry_date.gte.2026-11-27", "gl_all_lines_v.entry_date.lte.2026-12-26",
      "gl_all_lines_v.source.neq.sale",
    ]));
  });

  it("colours a sale by whether it also covers its share of the running costs", async () => {
    await renderView();
    const profit = await screen.findByText("$5 · 8.3%", { exact: false });
    // 8.3% is above the 6.7% the running costs take.
    expect(profit.className).toContain("text-emerald-400");
    expect(profit.getAttribute("title")).toMatch(/^Adds to the bottom line: its real profit is above the 6.7% the running costs take\./);
  });

  it("marks a sale that lost money", async () => {
    transport.overhead = [{ game: "pokemon", sale_id: 11, overhead_alloc_usd: "25.00" }];
    await renderView();
    const profit = await screen.findByText("-$5 · -8.3%", { exact: false });
    expect(profit.className).toContain("text-destructive");
    expect(within(profit).getByText(/Lost money/)).toBeTruthy();
  });

  it("says the profit for the period is missing when the costs cannot be read, and keeps the rows", async () => {
    transport.costsFail = true;
    await renderView();
    expect(await screen.findByText("The costs that no sale carries could not be loaded, so the profit for the period is missing. Reload to try again.")).toBeTruthy();
    expect(screen.queryByTestId("period-profit")).toBeNull();
    expect(screen.getByText("$5 · 8.3%", { exact: false })).toBeTruthy();
  });
});
