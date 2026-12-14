// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../LanguageContext";
import SalesTab from "./SalesTab";

const transport = vi.hoisted(() => ({
  ledger: [] as Record<string, unknown>[],
  bulk: [] as Record<string, unknown>[],
  rpc: vi.fn(),
}));

// The real SalesTab, bulk dialog, payload builder and paging; only the
// Supabase transport is replaced, so every RPC the operator triggers is seen.
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: transport.rpc,
    from: (table: string) => {
      let start = 0;
      let end = Infinity;
      const data = () => {
        if (table === "inventory_holdings_v") return [];
        if (table === "exchange_rates") return [{ from_currency: "JPY", to_currency: "USD", rate: 0.0067 }];
        if (table === "conditions") return [{ condition_id: 1, code: "NM", tier: 1 }, { condition_id: 2, code: "LP", tier: 2 }];
        if (table === "customers") return [
          { customer_id: 44, name: "Expedition Gaming" },
          { customer_id: 50, name: "Vendor" },
        ];
        if (table === "sales_ledger_v") return transport.ledger;
        if (table === "bulk_sales") return transport.bulk;
        if (table === "sale_lots") return [];
        if (table === "sales_ledger_trip_overhead_v") return [];
        throw new Error(`Unexpected read: ${table}`);
      };
      const query = {
        select: () => query,
        eq: () => query,
        in: () => query,
        order: () => query,
        range: (from: number, to: number) => { start = from; end = to; return query; },
        then: (resolve: (result: { data: Record<string, unknown>[]; error: null }) => unknown) =>
          Promise.resolve({ data: data().slice(start, end + 1), error: null }).then(resolve),
      };
      return query;
    },
  }),
}));

// A bulk row exactly as sales_ledger_v returns it: no card, set, number,
// image, group or condition, zero COGS.
const BULK_ROW = {
  sale_id: 7, kind: "bulk", game: "bulk", sale_group: null,
  card_id: null, product_id: null, condition_id: null, psa_grade: null,
  sealed_condition: null, variant_edition: null,
  regional_name: "Bulk", set_code: null, card_number: null, misc_info: null, variant_label: null, image_url: null,
  sold_at: "2026-12-08", quantity: 251, gross_usd: 84.09, fees_usd: 1.5, cogs_usd: 0, margin_usd: 82.59,
  orig_currency: "JPY", proceeds_orig: 12550, fx_rate_used: 0.0067, is_reverted: false, customer_id: 44,
  lot_status: null,
};

beforeEach(() => {
  localStorage.clear();
  transport.ledger = [];
  transport.bulk = [];
  transport.rpc.mockReset().mockResolvedValue({ data: [{ sale_id: 7, gross_usd: 84.09, margin_usd: 82.59 }], error: null });
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
  vi.spyOn(window, "alert").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderTab() {
  await act(async () => {
    render(<LanguageProvider><SalesTab tripId={6} /></LanguageProvider>);
  });
}

describe("Bulk sale entry", () => {
  it("records a JPY bulk sale with its buyer, count and trip, and refuses one with no buyer", async () => {
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Bulk sale" }));
    const dialog = await screen.findByRole("dialog", { name: "Record a bulk sale" });

    fireEvent.change(within(dialog).getByLabelText("Currency"), { target: { value: "JPY" } });
    fireEvent.change(within(dialog).getByLabelText("Proceeds (JPY)"), { target: { value: "12550" } });
    await waitFor(() => expect((within(dialog).getByLabelText("FX rate to USD") as HTMLInputElement).value).toBe("0.0067"));
    expect(within(dialog).getByText("= $84.09 USD")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Fees (USD)"), { target: { value: "1.5" } });
    fireEvent.change(within(dialog).getByLabelText("Card count (optional)"), { target: { value: "251" } });
    fireEvent.change(within(dialog).getByLabelText("Platform or shop (optional)"), { target: { value: "Bokurano buylist" } });

    // Every sale names its buyer: without one, nothing is sent.
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Record sale" })); });
    expect(within(dialog).getByRole("alert").textContent).toBe("Choose who bought it.");
    expect(transport.rpc).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText("Sold to"), { target: { value: "44" } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Record sale" })); });

    expect(transport.rpc).toHaveBeenCalledTimes(1);
    const [name, args] = transport.rpc.mock.calls[0];
    expect(name).toBe("record_bulk_sale");
    expect(args).toMatchObject({
      p_customer_id: 44,
      p_orig_currency: "JPY",
      p_proceeds_orig: 12550,
      p_fx_rate: 0.0067,
      p_fees_usd: 1.5,
      p_card_count: 251,
      p_leg: "import",
      p_trip_id: 6,
      p_platform_label: "Bokurano buylist",
      p_notes: null,
    });
    expect(args.p_sold_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Record a bulk sale" })).toBeNull());
  });

  it("can leave the trip out of it", async () => {
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Bulk sale" }));
    const dialog = await screen.findByRole("dialog", { name: "Record a bulk sale" });
    fireEvent.change(within(dialog).getByLabelText("Sold to"), { target: { value: "50" } });
    fireEvent.change(within(dialog).getByLabelText("Proceeds (USD)"), { target: { value: "40" } });
    fireEvent.click(within(dialog).getByLabelText("Count toward this trip's P&L"));
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Record sale" })); });
    expect(transport.rpc).toHaveBeenCalledWith("record_bulk_sale", expect.objectContaining({
      p_customer_id: 50, p_orig_currency: "USD", p_proceeds_orig: 40, p_fx_rate: null, p_trip_id: null,
    }));
  });

  it("lists a bulk sale by count and platform, with no card image or edit, and reverses it", async () => {
    transport.ledger = [BULK_ROW];
    transport.bulk = [{ sale_id: 7, card_count: 251, platform_label: "Bokurano buylist" }];
    await renderTab();

    const label = await screen.findByText("Bulk · 251 cards · Bokurano buylist");
    const card = label.closest("[data-slot='card']") as HTMLElement;
    expect(card).not.toBeNull();
    expect(card.querySelector("img")).toBeNull();
    expect(within(card).queryByTitle("Edit sale")).toBeNull();
    // The buyer is shown, not offered for change.
    expect(within(card).getByText("Expedition Gaming")).toBeTruthy();
    expect(within(card).queryByRole("combobox")).toBeNull();

    fireEvent.click(within(card).getByRole("button", { name: /Reverse bulk sale/ }));
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText(/nothing returns to inventory/)).toBeTruthy();
    transport.rpc.mockResolvedValueOnce({ data: [{ reversal_sale_id: 8 }], error: null });
    await act(async () => { fireEvent.click(within(confirm).getByRole("button", { name: "Reverse bulk sale" })); });

    expect(transport.rpc).toHaveBeenCalledWith("reverse_bulk_sale", {
      p_sale_id: 7, p_reversed_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    expect(transport.rpc.mock.calls.map(([rpc]) => rpc)).not.toContain("record_sale");
  });
});
