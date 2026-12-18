// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SWRConfig } from "swr";
import { LanguageProvider } from "../LanguageContext";
import ShipmentsView from "./ShipmentsView";

// Every name, number and amount here is made up.
const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  nav: { target: null, openLot: vi.fn(), openShipment: vi.fn(), consumeTarget: () => null },
}));
vi.mock("@/lib/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient("http://127.0.0.1:54321", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (...args) => mocks.fetch(...args) },
  });
  return { createClient: () => client };
});
vi.mock("../TripContext", () => ({
  useTrips: () => ({ trips: [{ trip_id: 3, name: "Trip Alpha", status: "active" }] }),
}));
vi.mock("../SourcingNavigationContext", () => ({
  LOTS_SENTINEL: -27,
  SHIPMENTS_SENTINEL: -28,
  useSourcingNavigation: () => mocks.nav,
  useOptionalSourcingNavigation: () => mocks.nav,
}));
vi.mock("@/lib/use-fx-rate", () => ({
  useFxRate: () => ({ rateFor: (c: string) => (c === "USD" ? 1 : c === "JPY" ? 0.0065 : null) }),
  fmtRate: String,
}));
vi.mock("../Receipts", () => ({ default: () => null }));

const SUMMARY = {
  direction: "inbound", from_place_id: 2, from_place_name: "Partner A", from_place_kind: "partner",
  to_place_id: 1, to_place_name: "Home", to_place_kind: "home", trip_id: null, trip_name: null,
  carrier: "Test Post", tracking: null, sent_at: null, received_at: null, notes: null,
  created_at: "2026-01-02T00:00:00Z", line_count: 1, unit_count: 2, lot_ids: [40], cost_count: 0,
  cost_usd: 0, unallocated_cost_usd: 0,
};
const db = {
  shipments: [
    { ...SUMMARY, shipment_id: 11, status: "planned" },
    { ...SUMMARY, shipment_id: 12, status: "received", sent_at: "2026-01-01", received_at: "2026-01-04" },
  ],
  items: [{ shipment_item_id: 1, shipment_id: 11, game: "pokemon", line_id: 500, quantity: 2 }],
  lines: [
    { line_id: 500, lot_id: 40, card_id: 900, condition_id: 1, psa_grade: 0, quantity: 3, qty_remaining: 3 },
    { line_id: 501, lot_id: 41, card_id: 901, condition_id: 1, psa_grade: 0, quantity: 3, qty_remaining: null },
    { line_id: 502, lot_id: 40, card_id: 900, condition_id: 1, psa_grade: 0, quantity: 1, qty_remaining: 1 },
  ],
  cards: [
    { card_id: 900, regional_name: "Test Card", english_name: null, set_code: "TST", card_number: "1", misc_info: null, edition: null, foil_treatment: null },
    { card_id: 901, regional_name: "Other Card", english_name: null, set_code: "TST", card_number: "2", misc_info: null, edition: null, foil_treatment: null },
  ],
  lots: [
    { lot_id: 40, shop_label: "Fixture Shop", acquired_at: "2026-01-01", lines_imported: true },
    { lot_id: 41, shop_label: "Draft Shop", acquired_at: "2026-01-01", lines_imported: false },
  ],
  // What lot_line_location_v holds at the partner: a finalized line, and a
  // draft's line, which the backend will not ship.
  held: [
    { game: "pokemon", line_id: 502, lot_id: 40, qty: 1, finalized: true },
    { game: "pokemon", line_id: 501, lot_id: 41, qty: 3, finalized: false },
  ],
  conflicts: [{
    game: "pokemon", line_id: 501, lot_id: 41, quantity: 3, qty_remaining: 0, qty_shipped_away: 3,
    qty_over_shipped: 0, reason: "draft_in_shipment", finalized: false,
  }],
  rpcErrors: {} as Record<string, { code: string; message: string }>,
};
const rpcCalls: { fn: string; body: Record<string, unknown> }[] = [];
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function handle(input: string, init?: RequestInit): Response {
  const url = new URL(input);
  const name = url.pathname.split("/").at(-1)!;
  if (url.pathname.includes("/rpc/")) {
    rpcCalls.push({ fn: name, body: JSON.parse(String(init?.body ?? "{}")) });
    const error = db.rpcErrors[name];
    return error ? json({ ...error, details: null, hint: null }, 400) : json(null);
  }
  if (Number(url.searchParams.get("offset") ?? 0) > 0) return json([]);
  const ids = (col: string) => (url.searchParams.get(col) ?? "").replace(/^in\.\(|\)$/g, "").split(",").map(Number);
  switch (name) {
    case "stock_places": return json([
      { place_id: 1, kind: "home", partner_id: null, name: "Home", region: "NA", active: true },
      { place_id: 2, kind: "partner", partner_id: 1, name: "Partner A", region: "JP", active: true },
    ]);
    case "partners": return json([{ partner_id: 1, name: "Partner A", region: "JP", customer_id: null, active: true, notes: null }]);
    case "shipment_summary_v": return json(db.shipments);
    case "shipment_items": return json(url.searchParams.get("shipment_id") === "eq.11" ? db.items : []);
    case "shipments": return json([]);
    case "pokemon_lot_lines": return json(db.lines.filter((l) => ids("line_id").includes(l.line_id)));
    case "pokemon_card_definitions": return json(db.cards.filter((c) => ids("card_id").includes(c.card_id)));
    case "conditions": return json([{ condition_id: 1, code: "NM" }]);
    case "acquisition_lots": return json(url.searchParams.has("lot_id") ? db.lots.filter((l) => ids("lot_id").includes(l.lot_id)) : []);
    case "trip_expenses": return json([]);
    case "lot_line_location_conflicts_v": return json(db.conflicts);
    case "lot_line_location_v": return json(db.held);
    default: return json([]);
  }
}

beforeEach(() => {
  rpcCalls.length = 0;
  db.rpcErrors = {};
  mocks.nav.openLot.mockReset();
  mocks.fetch.mockReset().mockImplementation((input: string, init?: RequestInit) => Promise.resolve(handle(input, init)));
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
  localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function openShipment() {
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <LanguageProvider><ShipmentsView /></LanguageProvider>
    </SWRConfig>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /^#11/ }));
  const detail = await screen.findByTestId("shipment-detail");
  await within(detail).findByText("Test Card");
  return detail;
}

describe("the Shipments page", () => {
  it("lists open shipments and opens one with what it carries", async () => {
    const detail = await openShipment();
    // A received shipment is not open.
    expect(screen.queryByRole("button", { name: /^#12/ })).toBeNull();
    const qty = within(detail).getByRole("spinbutton", { name: "Quantity of Test Card" }) as HTMLInputElement;
    expect(qty.value).toBe("2");
    expect(within(detail).getByText("of 3")).toBeTruthy();
    expect(within(detail).getByText("TST 1 · NM · Raw")).toBeTruthy();
  });

  it("marks a planned shipment sent on the date given", async () => {
    const detail = await openShipment();
    fireEvent.change(within(detail).getByLabelText("Sent on"), { target: { value: "2026-01-06" } });
    fireEvent.click(within(detail).getByRole("button", { name: "Mark sent" }));
    await waitFor(() => expect(rpcCalls).toContainEqual({ fn: "mark_shipment_sent", body: { p_shipment_id: 11, p_sent_at: "2026-01-06" } }));
  });

  it("changes a line's quantity and removes a lot through the RPCs", async () => {
    const detail = await openShipment();
    const qty = within(detail).getByRole("spinbutton", { name: "Quantity of Test Card" });
    fireEvent.change(qty, { target: { value: "1" } });
    fireEvent.blur(qty);
    await waitFor(() => expect(rpcCalls).toContainEqual({
      fn: "set_shipment_item", body: { p_shipment_id: 11, p_game: "pokemon", p_line_id: 500, p_quantity: 1 },
    }));
    fireEvent.click(within(detail).getByRole("button", { name: "Remove lot" }));
    await waitFor(() => expect(rpcCalls).toContainEqual({ fn: "remove_lot_from_shipment", body: { p_shipment_id: 11, p_lot_id: 40 } }));
  });

  it("takes a cost by hand and never fills in the rate it was paid at", async () => {
    const detail = await openShipment();
    fireEvent.click(within(detail).getByRole("button", { name: "Add cost" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Amount paid"), { target: { value: "1500" } });
    fireEvent.change(within(dialog).getByLabelText("Currency"), { target: { value: "JPY" } });
    const rate = within(dialog).getByLabelText("Rate paid (USD per JPY)") as HTMLInputElement;
    expect(rate.value).toBe("");
    expect(within(dialog).getByText("Enter the rate it was paid at. Today's market rate is 0.0065.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("A cost in another currency needs the rate it was paid at.");
    expect(rpcCalls.some((c) => c.fn === "add_shipment_cost")).toBe(false);
    fireEvent.change(rate, { target: { value: "0.0067" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(rpcCalls).toContainEqual({
      fn: "add_shipment_cost",
      body: {
        p_shipment_id: 11, p_category: "postage", p_amount_orig: 1500, p_orig_currency: "JPY", p_fx_rate: 0.0067,
        p_incurred_at: null, p_description: null, p_notes: null,
      },
    }));
  });

  it("offers to finalize a draft first instead of shipping it", async () => {
    const detail = await openShipment();
    fireEvent.click(within(detail).getByRole("button", { name: "Add lots or cards" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Fixture Shop");
    expect(within(dialog).getByText("Free here: 1 · lines: 1")).toBeTruthy();
    // The draft is never offered to the RPC; it is offered to finalize.
    const draftRow = within(dialog).getByText("Draft Shop").closest("li")!;
    expect(within(draftRow).queryByRole("button", { name: "Add lot" })).toBeNull();
    fireEvent.click(within(draftRow).getByRole("button", { name: "Finalize first" }));
    expect(mocks.nav.openLot).toHaveBeenCalledWith(41);
  });

  it("turns the backend's draft refusal into finalize first", async () => {
    db.rpcErrors.add_lot_to_shipment = {
      code: "P0001", message: "lot 40 is not finalized; finalize it before adding it to a shipment",
    };
    const detail = await openShipment();
    fireEvent.click(within(detail).getByRole("button", { name: "Add lots or cards" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Fixture Shop");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add lot" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toContain("Lot #40 is a draft. Finalize it first, then add it.");
    await act(async () => { fireEvent.click(within(alert).getByRole("button", { name: "Open lot #40" })); });
    expect(mocks.nav.openLot).toHaveBeenCalledWith(40);
  });

  it("shows a location conflict in words, with its lot one tap away", async () => {
    await openShipment();
    const panel = screen.getByRole("region", { name: "Location records that disagree with the books (1)" });
    expect(within(panel).getByText("Draft in a shipment: this lot was unfinalized after it was shipped. Finalize it again.")).toBeTruthy();
    expect(within(panel).getByText("Other Card")).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Open lot #41" }));
    expect(mocks.nav.openLot).toHaveBeenCalledWith(41);
  });
});
