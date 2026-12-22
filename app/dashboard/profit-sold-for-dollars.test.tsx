// @vitest-environment jsdom

// Profit headlines count sales made for dollars (backend #3473,
// japan-stock.ts). The trip P&L, the trips overview and Business Health add
// the margin of the cards sold in Japan back only as the trip's Japanese stock
// sells for dollars, and show the rest as still in Japanese stock; the
// Inventory economics summary counts dollar sales only. Every figure, trip
// and buyer is invented.
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "./LanguageContext";
import PnlTab from "./trip/PnlTab";
import TripsOverview from "./TripsOverview";
import BusinessHealthSection from "./BusinessHealthSection";
import InventoryEconomics from "./InventoryEconomics";
import FinancesView from "./FinancesView";

vi.mock("./TripContext", () => ({ useTrips: () => ({ setActiveTripId: vi.fn() }) }));

const ledger = (over: Record<string, unknown>) => ({
  game: "pokemon", kind: "single", sale_id: 1, leg: "export", gross_usd: 100, fees_usd: 0, cogs_usd: 60,
  margin_usd: 40, orig_currency: "JPY", customer_id: null, is_reverted: false, ...over,
});
const layer = (sale_id: number, margin_usd: number, gross: number) => ({
  sale_layer_id: sale_id, sale_id, trip_id: 905, lot_line_id: 11, margin_usd, gross_alloc_usd: gross, fees_alloc_usd: 0,
});
const activity = (sale_id: number, gross_usd: number, cogs_usd: number, profit_usd: number) => ({
  sale_id, sale_group: null, sold_at: "2030-02-01", quantity: 1, gross_usd, expenses_usd: 0, cogs_usd, profit_usd,
});

// Trip 905: three export copies of one line, one sold for yen ($40 margin),
// one booked in dollars to a shop in Tokyo ($12), one on eBay ($25); and an
// import line of four copies bought for $1,200, one sold for dollars ($200
// margin on $300 of purchase cost). $100 of trip costs. A quarter of the
// Japanese stock, at purchase cost, has sold, so $13 of the $52 sold in Japan
// is released and $39 is still in Japanese stock.
const TABLES: Record<string, unknown> = {
  customers: [{ customer_id: 7, location: "Fixture-cho, Tokyo" }, { customer_id: 8, location: "Ohio" }],
  sales_ledger_v: [
    ledger({ sale_id: 1 }),
    ledger({ sale_id: 2, gross_usd: 50, cogs_usd: 38, margin_usd: 12, orig_currency: "USD", customer_id: 7 }),
    ledger({ sale_id: 3, gross_usd: 80, cogs_usd: 55, margin_usd: 25, orig_currency: "USD", customer_id: 8 }),
    ledger({ sale_id: 4, leg: "import", gross_usd: 500, cogs_usd: 300, margin_usd: 200, orig_currency: "USD" }),
  ],
  pokemon_sale_layers: [layer(1, 40, 100), layer(2, 12, 50), layer(3, 25, 80), { ...layer(4, 200, 500), lot_line_id: 12 }],
  trips_overview_v: [{
    trip_id: 905, name: "Fixture Trip 905", status: "closed", export_revenue_usd: 230, export_profit_usd: 77,
    import_realized_margin_usd: 200, expenses_usd: 100, realized_net_usd: 177, roi_pct: 16.1,
  }],
  acquisition_lots: [{ lot_id: 1, trip_id: 905, total_cost_usd: 900 }, { lot_id: 2, trip_id: 905, total_cost_usd: 100 }],
  inventory_economics_v: [{
    line_key: "pokemon:12", lot_line_id: 12, lot_id: 2, trip_id: 905, trip_name: "Fixture Trip 905", leg: "import",
    acquired_at: "2030-01-22", finalized_at: "2030-01-23", game: "pokemon", item_type: "single", card_id: 2, product_id: null,
    condition_id: 1, psa_grade: null, sealed_condition: null, variant_edition: null, name: "Fixture Import", english_name: "Fixture Import",
    set_code: "FX", card_number: "002", image_url: null, quantity: 4, qty_remaining: 3, qty_sold: 1, lifecycle_status: "partial",
    direct_purchase_cost_usd: 1200, acquisition_cost_alloc_usd: 0, landed_cost_usd: 1200, trip_overhead_alloc_usd: 0,
    shipment_overhead_alloc_usd: 0, on_hand_cost_usd: 900, gross_usd: 500, sale_expenses_usd: 0, net_proceeds_usd: 500,
    cogs_usd: 300, profit_usd: 200, allocation_snapshot: {}, finalization_snapshot: null,
    sale_activity: [activity(4, 500, 300, 200)],
  }, {
    line_key: "pokemon:11", lot_line_id: 11, lot_id: 1, trip_id: 905, trip_name: "Fixture Trip 905", leg: "export",
    acquired_at: "2030-01-20", finalized_at: "2030-01-21", game: "pokemon", item_type: "single", card_id: 1, product_id: null,
    condition_id: 1, psa_grade: null, sealed_condition: null, variant_edition: null, name: "Fixture Card", english_name: "Fixture Card",
    set_code: "FX", card_number: "001", image_url: null, quantity: 3, qty_remaining: 0, qty_sold: 3, lifecycle_status: "sold",
    direct_purchase_cost_usd: 153, acquisition_cost_alloc_usd: 0, landed_cost_usd: 153, trip_overhead_alloc_usd: 0,
    shipment_overhead_alloc_usd: 0, on_hand_cost_usd: 0, gross_usd: 230, sale_expenses_usd: 0, net_proceeds_usd: 230,
    cogs_usd: 153, profit_usd: 77, allocation_snapshot: {}, finalization_snapshot: null,
    sale_activity: [activity(1, 100, 60, 40), activity(2, 50, 38, 12), activity(3, 80, 55, 25)],
  }],
  business_cash_position_v: {
    purchases_usd: 1000, trip_expenses_usd: 100, pokemon_sales_net_usd: 730, sealed_sales_net_usd: 0,
    mtg_sales_net_usd: 0, realized_margin_usd: 277, inventory_at_cost_usd: 0, bulk_sales_net_usd: 0,
  },
  business_segment_economics_v: [
    { trip_id: 905, trip_name: "Fixture Trip 905", leg: "export", game: "pokemon", segment: "raw single", units: 3, units_sold: 3,
      landed_cost_usd: 153, net_proceeds_usd: 230, cogs_usd: 153, realized_profit_usd: 77, on_hand_cost_usd: 0 },
  ],
};
const RPC: Record<string, unknown> = {
  get_trip_pnl: [{
    import_lot_cost_usd: 900, import_realized_margin_usd: 200, import_unrealized_cost_usd: 400,
    export_lot_cost_usd: 100, export_realized_margin_usd: 77, export_unrealized_cost_usd: 0,
    expenses_usd: 100, realized_net_usd: 177, net_cash_usd: -50,
  }],
  get_trip_capital_invested: [],
  trip_position: { inv_import_usd: 400, inv_export_usd: 0, margin_usd: 277, expenses_usd: 100 },
  get_trial_balance: [],
};

const transport = vi.hoisted(() => ({ failing: new Set<string>(), failingRpc: new Set<string>() }));

// Honours paging only, like the browser fixtures: the reads re-apply the rule
// to whatever comes back.
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => {
      let start = 0;
      let end = Infinity;
      const result = () => {
        if (transport.failing.has(table)) return { data: null, error: { message: "connection reset" } };
        const rows = TABLES[table];
        if (rows === undefined) return { data: [], error: null };
        return { data: Array.isArray(rows) ? rows.slice(start, end + 1) : rows, error: null };
      };
      const query = {
        select: () => query, eq: () => query, gt: () => query, or: () => query, in: () => query, not: () => query,
        order: () => query, limit: () => query,
        range: (from: number, to: number) => { start = from; end = to; return query; },
        single: () => Promise.resolve(result()),
        maybeSingle: () => Promise.resolve(result()),
        then: (resolve: (r: unknown) => unknown) => Promise.resolve(result()).then(resolve),
      };
      return query;
    },
    rpc: (name: string) => {
      const answer = transport.failingRpc.has(name)
        ? { data: null, error: { message: "internal server error" } }
        : { data: RPC[name] ?? [], error: null };
      return { single: () => Promise.resolve(answer), then: (resolve: (r: unknown) => unknown) => Promise.resolve(answer).then(resolve) };
    },
  }),
}));

beforeEach(() => {
  localStorage.clear();
  transport.failing = new Set();
  transport.failingRpc = new Set();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

async function show(node: React.ReactNode) {
  await act(async () => { render(<LanguageProvider>{node}</LanguageProvider>); });
}

const card = (label: string) => screen.getByText(label, { exact: true }).closest("[data-slot=card]") as HTMLElement;

describe("the trip P&L", () => {
  it("releases the margin sold in Japan as the Japanese stock sells and shows the rest apart", async () => {
    await show(<PnlTab tripId={905} />);
    await screen.findByTestId("trip-pnl-figures");
    // $77 of export margin less the $52 sold in Japan is $25 sold in the US.
    expect(within(card("Export sold in the US, after purchase cost")).getByText("$25.00")).toBeTruthy();
    expect(within(card("Import sold for dollars, after purchase cost")).getByText("$200.00")).toBeTruthy();
    // $177 realized net less the $52 sold in Japan, plus the $13 released.
    const profit = card("Real profit");
    expect(within(profit).getByText("$138.00")).toBeTruthy();
    expect(within(profit).getByText("Includes $13.00 of margin sold in Japan, after purchase cost, released as the Japanese stock sold (25% sold)")).toBeTruthy();
    const japan = screen.getByTestId("trip-pnl-japan-stock");
    expect(within(japan).getByText("Sold in Japan, after purchase cost: still in Japanese stock")).toBeTruthy();
    expect(within(japan).getByText("$39.00")).toBeTruthy();
    expect(japan.textContent).toContain("Of $52.00 sold in Japan after purchase cost, $13.00 released: 25% of this trip's Japanese stock sold for dollars.");
    expect(within(japan).getByText("Not in real profit")).toBeTruthy();
    expect(screen.queryByText("$177.00")).toBeNull();
  });

  it("shows no real profit, rather than the summed one, when the sales made in Japan cannot be read", async () => {
    transport.failing = new Set(["customers"]);
    await show(<PnlTab tripId={905} />);
    await screen.findByTestId("trip-pnl-figures");
    expect(within(card("Real profit")).getByText("-")).toBeTruthy();
    expect(screen.queryByText("$177.00")).toBeNull();
    expect(within(screen.getByTestId("trip-pnl-japan-stock")).getByText(/Could not read which sales were made in Japan/)).toBeTruthy();
  });
});

describe("the trips overview", () => {
  it("gives each trip its real profit and ROI with the released margin, and what is still in Japanese stock its own column", async () => {
    await show(<TripsOverview />);
    const row = (await screen.findByText("Fixture Trip 905")).closest("tr") as HTMLElement;
    const cells = within(row).getAllByRole("cell").map((c) => c.textContent);
    // Import, export sold in the US, costs, travel on unsold cards, real
    // profit with what it released, ROI ($138 / $1,100), still in stock.
    expect(cells).toEqual([
      "Fixture Trip 905", "closed", "$200.00", "$25.00", "$100.00", "$0.00",
      "$138.00incl. $13.00 released (25%)", "12.5%", "$39.00",
    ]);
    expect(screen.getByRole("columnheader", { name: "Still in JP stock" }).getAttribute("title")).toMatch(/^Margin sold in Japan, after purchase cost, still in Japanese stock/);
    // The position: $277 of margin less $52 plus $13 is $238; less $100 of
    // costs, $138.
    const margin = screen.getByText("Margin after purchase cost").parentElement?.textContent;
    expect(margin).toContain("$238");
    expect(margin).toContain("Includes $13 of margin sold in Japan, after purchase cost, released as the Japanese stock sold");
    expect(within(screen.getByTestId("trips-japan-stock")).getByText("$39")).toBeTruthy();
  });

  it("still lists the trips, with dashes for the position, when the position cannot be read", async () => {
    transport.failingRpc = new Set(["trip_position"]);
    await show(<TripsOverview />);
    const row = (await screen.findByText("Fixture Trip 905")).closest("tr") as HTMLElement;
    expect(row.textContent).toContain("$138.00");
    expect(screen.getByText("Capital in inventory").parentElement?.textContent).toContain("-");
    expect(screen.getByText("Margin after purchase cost").parentElement?.textContent).not.toContain("$");
  });
});

describe("Business Health", () => {
  it("adds back only the released margin sold in Japan, and keeps it out of the segment profit", async () => {
    await show(<BusinessHealthSection />);
    const realized = await screen.findByTestId("health-realized");
    expect(realized.textContent).toContain("$238");
    expect(realized.textContent).toContain("Includes $13 of margin sold in Japan, after purchase cost, released as the Japanese stock sold · $39 still in Japanese stock, not included");
    expect(screen.getByText("Of which sold in Japan, after fees: $150")).toBeTruthy();
    const segment = screen.getByText("raw single").closest("tr") as HTMLElement;
    // $77 less $52 is $25 of real profit sold for dollars, on $55 of cost.
    expect(within(segment).getAllByRole("cell").map((c) => c.textContent)).toEqual(
      ["Fixture Trip 905", "export", "raw single", "3/3", "$153", "$25", "$52", "45.5%", "$0"],
    );
  });
});

describe("Inventory economics", () => {
  it("counts net proceeds and real profit on dollar sales only, with the copies sold in Japan apart", async () => {
    await show(<InventoryEconomics />);
    const summary = await screen.findByTestId("economics-summary");
    await within(summary).findByText("$52.00");
    // $230 + $500 of net proceeds less the $150 sold in Japan; $77 + $200 of
    // real profit less the $52.
    expect(within(summary).getByText("Net proceeds, dollar sales only").parentElement?.textContent).toContain("$580.00");
    expect(within(summary).getByText("Real profit, dollar sales only").parentElement?.textContent).toContain("$225.00");
    expect(within(summary).getByText("From $150.00 of sales in Japan after fees. Not in this total: released per trip as its Japanese stock sells.")).toBeTruthy();
    // The line itself: its real profit for dollars, and the Japan part apart.
    expect(screen.getAllByText("Real profit $25.00").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Sold in Japan, after purchase cost and overhead share $52.00").length).toBeGreaterThan(0);
  });

  it("shows a dash, never the profit with the sales in Japan in it, when the buyers read fails", async () => {
    transport.failing = new Set(["customers"]);
    await show(<InventoryEconomics />);
    const summary = await screen.findByTestId("economics-summary");
    await within(summary).findByText("Real profit, dollar sales only");
    // Lines with copies sold show no real profit; profit_usd ($77, $200)
    // never shows as one.
    expect(screen.getAllByText("Real profit -").length).toBeGreaterThan(0);
    expect(screen.queryByText("Real profit $77.00")).toBeNull();
    expect(screen.queryByText(/Real profit \$77/)).toBeNull();
    expect(within(summary).getByText("Real profit, dollar sales only").parentElement?.textContent).toContain("-");
    // The detail sheet's last step too.
    await act(async () => { screen.getAllByText("Fixture Card")[0].closest("tr, button")?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).queryByText("$77.00")).toBeNull();
    expect(within(sheet).getAllByTitle("Could not read which sales were made in Japan, so there is no profit for sales made for dollars alone. Reload to try again.").length).toBeGreaterThan(0);
  });
});

describe("Finances overview", () => {
  it("says how much of net income is margin sold in Japan, and how much the trips have released", async () => {
    await show(<FinancesView />);
    const note = await screen.findByTestId("net-income-japan-note");
    expect(note.textContent).toBe(
      "Includes $52.00 of margin from cards sold in Japan, after purchase cost: $13.00 of it has been released as that stock sold, $39.00 is still in Japanese stock. Real profit: see Trips.",
    );
  });
});
