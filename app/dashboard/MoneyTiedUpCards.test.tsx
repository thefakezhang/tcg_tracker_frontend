// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import type {
  PriceBandRow, StockTurnoverRow, TripCapitalRow, WeeklyTurnoverRow,
} from "@/lib/business-health";
import { OldStockCard, PriceBandCard, TripCapitalCard, WeeklyTurnoverCard } from "./MoneyTiedUpCards";

// Render with the real English strings, so a missing or misnamed key fails here.
vi.mock("@/lib/i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/i18n")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: Parameters<typeof actual.t>[1], params?: Record<string, string | number>) => actual.t("en", key, params),
      language: "en",
    }),
  };
});

// Every figure below is invented, and checked against the live books so none
// of them matches a real one: this repository is public.
const trips: TripCapitalRow[] = [
  {
    trip_id: 1, trip_name: "Fixture trip A", trip_status: "closed",
    started_at: "2030-01-01", ended_at: "2030-01-08", days_since_end: 40,
    import_cost_usd: 157, export_cost_usd: 103, import_lot_costs_usd: 0, export_lot_costs_usd: 0, expenses_usd: 23,
    export_proceeds_usd: 424, import_proceeds_usd: 0, import_topup_usd: 0, export_surplus_usd: 267,
    money_in_usd: 126, money_back_usd: 267, tied_up_usd: -141,
    stock_cost_usd: 263, on_hand_cost_usd: 157, import_on_hand_cost_usd: 157, export_on_hand_cost_usd: 0,
    sold_cost_usd: 106, written_off_cost_usd: 0, sold_cost_share: 0.403,
  },
  {
    trip_id: 2, trip_name: "Fixture trip B", trip_status: "closed",
    started_at: "2030-02-01", ended_at: "2030-02-08", days_since_end: 9,
    import_cost_usd: 307, export_cost_usd: 103, import_lot_costs_usd: 7, export_lot_costs_usd: 0, expenses_usd: 47,
    export_proceeds_usd: 166, import_proceeds_usd: 127, import_topup_usd: 141, export_surplus_usd: 0,
    money_in_usd: 291, money_back_usd: 127, tied_up_usd: 164,
    stock_cost_usd: 410, on_hand_cost_usd: 241, import_on_hand_cost_usd: 241, export_on_hand_cost_usd: 0,
    sold_cost_usd: 136, written_off_cost_usd: 33, sold_cost_share: 0.3317,
  },
  {
    trip_id: 3, trip_name: "Fixture trip C", trip_status: "closed",
    started_at: "2029-11-01", ended_at: "2029-11-08", days_since_end: 103,
    import_cost_usd: 83, export_cost_usd: 0, import_lot_costs_usd: 0, export_lot_costs_usd: 0, expenses_usd: 11,
    export_proceeds_usd: 0, import_proceeds_usd: 77, import_topup_usd: 83, export_surplus_usd: 0,
    money_in_usd: 94, money_back_usd: 77, tied_up_usd: 17,
    stock_cost_usd: 83, on_hand_cost_usd: 0, import_on_hand_cost_usd: 0, export_on_hand_cost_usd: 0,
    sold_cost_usd: 83, written_off_cost_usd: 0, sold_cost_share: 1,
  },
];

const weeks: WeeklyTurnoverRow[] = Array.from({ length: 12 }, (_, index) => {
  const start = new Date(Date.UTC(2030, 0, 7 + 7 * index));
  const end = new Date(Date.UTC(2030, 0, 13 + 7 * index));
  const exported = index === 8 ? 937 : 0;
  return {
    week_start: start.toISOString().slice(0, 10),
    week_end: end.toISOString().slice(0, 10),
    is_current_week: index === 11,
    sale_rows: 3,
    units: 4,
    cogs_usd: 109 + exported,
    import_cogs_usd: 109,
    export_cogs_usd: exported,
    gross_usd: 171 + exported,
    fees_usd: 13,
    net_proceeds_usd: 158 + exported,
    reconciliation_cost_usd: 0,
  };
});

const stock: StockTurnoverRow = {
  on_hand_cost_usd: 1063, old_stock_cost_usd: 127, old_stock_share: 0.1195,
  trailing_4w_cogs_usd: 532, weekly_cogs_pace_usd: 133, weeks_of_stock: 8,
  import_on_hand_cost_usd: 829, import_trailing_4w_cogs_usd: 211, import_weeks_of_stock: 15.7,
  export_on_hand_cost_usd: 234, export_trailing_4w_cogs_usd: 321, export_weeks_of_stock: 2.9,
};

const bandLabels = ["under $5", "$5-20", "$20-50", "$50-200", "$200+"];
const bandSold = [53, 109, 0, 211, 263];
const bands: PriceBandRow[] = [1, 2].flatMap((tripId) => bandLabels.map((label, index) => ({
  trip_id: tripId,
  trip_name: tripId === 2 ? "Fixture trip B" : "Fixture trip A",
  started_at: tripId === 2 ? "2030-02-01" : "2030-01-01",
  ended_at: null,
  band_order: index + 1,
  band_label: label,
  lines: index === 2 ? 0 : 2,
  units: index === 2 ? 0 : 3,
  units_sold: 1,
  cost_usd: index === 2 ? 0 : 317,
  cost_sold_usd: bandSold[index],
  written_off_cost_usd: index === 0 ? 23 : 0,
  on_hand_cost_usd: 0,
  sold_cost_share: index === 2 ? null : bandSold[index] / 317,
})));

afterEach(cleanup);

describe("TripCapitalCard", () => {
  it("lists trips newest first with money in, back and still tied up", () => {
    render(<TripCapitalCard rows={trips} />);
    const rows = screen.getAllByTestId(/^trip-capital-\d/);
    expect(rows.map((row) => row.getAttribute("data-testid"))).toEqual([
      "trip-capital-2", "trip-capital-1", "trip-capital-3",
    ]);
    const open = within(screen.getByTestId("trip-capital-2"));
    expect(open.getByText("$291")).toBeTruthy();
    expect(open.getByText("export $103 · trip costs $47 · top-up $141")).toBeTruthy();
    expect(open.getByText("$164")).toBeTruthy();
    expect(open.getByText("33%")).toBeTruthy();
    expect(open.getByText("$241 unsold · $33 written off")).toBeTruthy();
    expect(open.getByText("9d ago")).toBeTruthy();
  });

  it("gives a phone the same trips in the same order, still tied up first", () => {
    render(<TripCapitalCard rows={trips} />);
    const blocks = screen.getAllByTestId(/^trip-capital-phone-/);
    expect(blocks.map((block) => block.getAttribute("data-testid"))).toEqual([
      "trip-capital-phone-2", "trip-capital-phone-1", "trip-capital-phone-3",
    ]);
    expect(within(blocks[0]).getByText("Still tied up")).toBeTruthy();
    expect(within(blocks[0]).getByText("$164")).toBeTruthy();
  });

  it("reads a trip that returned more than was put in as paid back", () => {
    render(<TripCapitalCard rows={trips} />);
    expect(within(screen.getByTestId("trip-capital-1")).getByText("Paid back +$141")).toBeTruthy();
  });

  it("reads money still out with no stock left as a loss", () => {
    render(<TripCapitalCard rows={trips} />);
    expect(within(screen.getByTestId("trip-capital-3")).getByText("no stock left")).toBeTruthy();
  });

  it("renders nothing without trips", () => {
    const { container } = render(<TripCapitalCard rows={[]} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("WeeklyTurnoverCard", () => {
  it("draws one column per week, oldest first, and the weeks of stock", () => {
    render(<WeeklyTurnoverCard weeks={[...weeks].reverse()} stock={stock} />);
    const columns = screen.getAllByTestId(/^turnover-week-/);
    expect(columns).toHaveLength(12);
    expect(columns[0].getAttribute("data-testid")).toBe("turnover-week-2030-01-07");
    expect(screen.getByText("8.0 weeks")).toBeTruthy();
    expect(screen.getByText("15.7 weeks")).toBeTruthy();
    expect(screen.getByText("$133")).toBeTruthy();
  });

  it("names the split and marks the current week as partial in each column's label", () => {
    render(<WeeklyTurnoverCard weeks={weeks} stock={stock} />);
    const tripWeek = screen.getByTestId("turnover-week-2030-03-04");
    expect(tripWeek.getAttribute("title")).toBe(
      "Week of 2030-03-04: cost sold $1,046 (import $109, export $937), net proceeds $1,095",
    );
    expect(screen.getByTestId("turnover-week-2030-03-25").getAttribute("title")).toContain("this week so far");
  });
});

describe("OldStockCard", () => {
  it("shows the share against the 15% target", () => {
    render(<OldStockCard stock={stock} />);
    expect(screen.getByText("11.9%")).toBeTruthy();
    expect(screen.getByText("Within target")).toBeTruthy();
    expect(screen.getByText("Target: under 15%")).toBeTruthy();
  });

  it("flags a share at or over the target", () => {
    render(<OldStockCard stock={{ ...stock, old_stock_share: 0.2219, old_stock_cost_usd: 236 }} />);
    expect(screen.getByText("Over target")).toBeTruthy();
  });
});

describe("PriceBandCard", () => {
  it("shows the latest trip's five bands with the share of cost sold", () => {
    render(<PriceBandCard rows={bands} />);
    expect(screen.getByText("Latest trip: Fixture trip B")).toBeTruthy();
    expect(screen.getAllByTestId(/^price-band-\d/)).toHaveLength(5);
    const top = within(screen.getByTestId("price-band-5"));
    expect(top.getByText("$200+")).toBeTruthy();
    expect(top.getByText("$263 of $317 sold")).toBeTruthy();
    expect(top.getByText("83%")).toBeTruthy();
    expect(within(screen.getByTestId("price-band-3")).getByText("-")).toBeTruthy();
    expect(within(screen.getByTestId("price-band-1")).getByText("$53 of $317 sold · $23 written off")).toBeTruthy();
  });
});

describe("BusinessHealthSection", () => {
  afterEach(() => {
    vi.doUnmock("@/lib/supabase/client");
    vi.resetModules();
  });

  async function renderSection(newViewsAvailable: boolean) {
    const data: Record<string, unknown> = {
      business_cash_position_v: null,
      business_monthly_cashflow_v: [],
      business_segment_economics_v: [],
      business_velocity_v: [],
      business_inventory_aging_v: [],
      business_trip_capital_v: trips,
      business_weekly_turnover_v: weeks,
      business_stock_turnover_v: stock,
      business_price_band_sell_through_v: bands,
    };
    const missing = new Set([
      "business_trip_capital_v", "business_weekly_turnover_v",
      "business_stock_turnover_v", "business_price_band_sell_through_v",
    ]);
    const respond = (table: string) => (newViewsAvailable || !missing.has(table)
      ? { data: data[table], error: null }
      : { data: null, error: { code: "42P01", message: `relation "${table}" does not exist` } });
    vi.doMock("@/lib/supabase/client", () => ({
      createClient: () => ({
        from: (table: string) => {
          const result = Promise.resolve(respond(table));
          const query = {
            select: () => query,
            order: () => query,
            single: () => result,
            maybeSingle: () => result,
            then: result.then.bind(result),
          };
          return query;
        },
        rpc: async () => ({ data: [], error: null }),
      }),
    }));
    const { default: BusinessHealthSection } = await import("./BusinessHealthSection");
    render(<BusinessHealthSection />);
  }

  it("shows the money-tied-up cards and labels velocity as sold items only", async () => {
    await renderSection(true);
    await waitFor(() => expect(screen.getByTestId("trip-capital-card")).toBeTruthy());
    expect(screen.getByTestId("weekly-turnover-card")).toBeTruthy();
    expect(screen.getByTestId("old-stock-card")).toBeTruthy();
    expect(screen.getByTestId("price-band-card")).toBeTruthy();
    expect(screen.getByText("Sales velocity (sold items only)")).toBeTruthy();
  });

  it("hides the new cards while the backend views are not there yet", async () => {
    await renderSection(false);
    await waitFor(() => expect(screen.getByText("Sales velocity (sold items only)")).toBeTruthy());
    expect(screen.queryByTestId("trip-capital-card")).toBeNull();
    expect(screen.queryByTestId("weekly-turnover-card")).toBeNull();
    expect(screen.queryByTestId("old-stock-card")).toBeNull();
    expect(screen.queryByTestId("price-band-card")).toBeNull();
  });
});
