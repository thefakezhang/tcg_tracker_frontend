// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SWRConfig } from "swr";
import { LanguageProvider } from "./LanguageContext";
import SalesView from "./SalesView";

const transport = vi.hoisted(() => ({
  overhead: [] as Record<string, unknown>[],
  overheadFails: false,
}));

// One card sold on eBay: $60 gross, $10 fees, $30 COGS, $20 margin.
const SALE = {
  sale_id: 11, kind: "single", game: "pokemon", sale_group: null,
  regional_name: "Typhlosion", english_name: "Typhlosion", set_code: "SV6a", card_number: "074", misc_info: null, variant_label: null,
  leg: "import", sold_at: "2026-12-12", quantity: 1, gross_usd: 60, fees_usd: 10, cogs_usd: 30, margin_usd: 20,
  orig_currency: "USD", proceeds_orig: 60, fx_rate_used: 1, is_reverted: false, lot_status: null,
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
          if (table === "sales_ledger_trip_overhead_v" && transport.overheadFails) {
            return Promise.resolve({ data: null, error: { message: "relation does not exist" } }).then(resolve);
          }
          const rows = table === "sales_ledger_v" ? [SALE]
            : table === "sales_ledger_trip_overhead_v" ? transport.overhead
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
  // A booked (frozen) share: no provisional mark.
  transport.overhead = [{ game: "pokemon", sale_id: 11, overhead_alloc_usd: "15.00", overhead_status: "frozen" }];
  transport.overheadFails = false;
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

describe("All sales shows the fully loaded cost", () => {
  it("has one cost column, COGS plus travel, and the margin after it", async () => {
    await renderView();
    // $30 COGS + $15 travel = $45; $20 margin - $15 = $5, 8.3% of $60.
    expect(await screen.findByText("$45")).toBeTruthy();
    expect(screen.getByText("$5 · 8.3%")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Fully loaded cost" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "COGS" })).toBeNull();
    expect(screen.queryByText("$30")).toBeNull();
    expect(screen.getByText("Total: $60 gross · $45 fully loaded cost · $5 margin")).toBeTruthy();
  });

  it("marks a share that is still a provisional estimate", async () => {
    transport.overhead = [{ game: "pokemon", sale_id: 11, overhead_alloc_usd: "15.00", overhead_status: "provisional" }];
    await renderView();
    const cost = await screen.findByText("$45~");
    expect(cost.getAttribute("title")).toMatch(/provisional estimate/);
  });

  it("falls back to the figures before travel, marked, when the travel share cannot be read", async () => {
    transport.overheadFails = true;
    await renderView();
    const cost = await screen.findByText("$30*");
    expect(cost.getAttribute("title")).toBe("* The travel and shipping share could not be loaded, so this figure is before it. Reload to try again.");
    expect(screen.getByText("$20 · 33.3%*")).toBeTruthy();
    expect(screen.getByText("Total: $60 gross · $30 cost · $20 margin, before travel (* the travel share could not be loaded)")).toBeTruthy();
  });
});
