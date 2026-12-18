// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SWRConfig } from "swr";
import { LanguageProvider } from "../LanguageContext";
import LotDialog, { type DialogLot } from "./LotDialog";
import type { Arrival } from "./lot-arrival";

type OnSaved = (lotId: number, arrival: Arrival) => Promise<void>;

// Every trip, place, lot and amount here is made up.
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), rates: new Map<string, number>() }));
vi.mock("@/lib/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient("http://127.0.0.1:54321", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (...args) => mocks.fetch(...args) },
  });
  return { createClient: () => client };
});
vi.mock("../TripContext", () => ({
  useTrips: () => ({
    trips: [
      { trip_id: 3, name: "Trip Alpha", status: "active" },
      { trip_id: 2, name: "Trip Beta", status: "closed" },
    ],
  }),
}));
vi.mock("@/lib/use-fx-rate", () => ({
  useFxRate: () => ({ rateFor: (c: string) => (c.toUpperCase() === "USD" ? 1 : mocks.rates.get(c.toUpperCase()) ?? null) }),
  fmtRate: String,
}));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const writes: { method: string; name: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  writes.length = 0;
  mocks.rates = new Map([["JPY", 0.0065]]);
  mocks.fetch.mockReset().mockImplementation((input: string, init?: RequestInit) => {
    const url = new URL(input);
    const method = init?.method ?? "GET";
    const name = url.pathname.split("/").at(-1)!;
    if (method !== "GET") writes.push({ method, name, body: JSON.parse(String(init?.body ?? "{}")) });
    if (name === "stock_places") {
      return Promise.resolve(json([
        { place_id: 1, kind: "home", partner_id: null, name: "Home", region: "NA", active: true },
        { place_id: 5, kind: "partner", partner_id: 1, name: "Partner A", region: "JP", active: true },
        { place_id: 6, kind: "partner", partner_id: 2, name: "Partner B", region: "JP", active: true },
      ]));
    }
    if (name === "acquisition_lots" && method === "POST") return Promise.resolve(json({ lot_id: 77 }, 201));
    if (name === "acquisition_lots" && method === "PATCH") return Promise.resolve(new Response(null, { status: 204 }));
    return Promise.resolve(json([]));
  });
});
afterEach(() => cleanup());

const draftOnClosedTrip: DialogLot = {
  lot_id: 21, leg: "import", acquired_at: "2026-01-04", shop_label: "Fixture Shop", orig_currency: "JPY",
  total_cost_orig: 1000, fx_rate_used: 0.0067, trip_id: 2, origin_place_id: null,
};

function mount(props: { lot: DialogLot | null; tripId?: number | null; onSaved?: OnSaved }) {
  const onSaved = props.onSaved ?? vi.fn<OnSaved>().mockResolvedValue(undefined);
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <LanguageProvider>
        <LotDialog
          open
          onOpenChange={() => {}}
          lot={props.lot}
          tripId={props.tripId ?? null}
          leg={props.tripId != null ? "import" : null}
          onSaved={onSaved}
        />
      </LanguageProvider>
    </SWRConfig>,
  );
  return onSaved;
}
const lotWrites = (method: string) => writes.filter((w) => w.name === "acquisition_lots" && w.method === method);
// The places arrive through SWR after the dialog opens.
async function partnersLoaded() {
  await waitFor(() => expect(mocks.fetch.mock.calls.some(([input]) => String(input).includes("/stock_places"))).toBe(true));
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
}
async function choosePartner(placeId: string) {
  fireEvent.click(screen.getByRole("radio", { name: "Via a partner" }));
  await screen.findByRole("option", { name: "Partner A" });
  fireEvent.change(screen.getByRole("combobox", { name: "Partner" }), { target: { value: placeId } });
}

describe("saving a lot", () => {
  // Main closed the dialog before refreshing; with the refresh inside the save
  // a failed refresh left the dialog creating, and Save inserted a second lot.
  it("never inserts twice when the page refresh after a create fails", async () => {
    const onSaved = vi.fn<OnSaved>().mockRejectedValueOnce({ code: "57014", message: "canceling statement due to statement timeout" })
      .mockResolvedValue(undefined);
    mount({ lot: null, tripId: 3, onSaved });
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Lot #77 is saved, but the page could not refresh");
    // The dialog now edits lot 77.
    expect(screen.getByRole("heading", { name: "Edit lot" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
    expect(lotWrites("POST")).toHaveLength(1);
    expect(onSaved).toHaveBeenNthCalledWith(2, 77, { kind: "trip", tripId: 3, placeId: null });
  });

  it("writes a partner's origin in the insert itself, with no separate origin call", async () => {
    mount({ lot: null });
    await partnersLoaded();
    await choosePartner("5");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(lotWrites("POST")).toHaveLength(1));
    expect(lotWrites("POST")[0].body).toMatchObject({ trip_id: null, origin_place_id: 5, orig_currency: "JPY", fx_rate_used: 0.0065 });
    expect(writes.some((w) => w.name === "set_lot_origin")).toBe(false);
  });

  it("moves a draft's trip and origin in one update", async () => {
    mount({ lot: draftOnClosedTrip });
    await partnersLoaded();
    await choosePartner("6");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(lotWrites("PATCH")).toHaveLength(1));
    expect(lotWrites("PATCH")[0].body).toMatchObject({ trip_id: null, origin_place_id: 6 });
    expect(writes).toHaveLength(1);
  });
});

describe("choosing how a lot arrives", () => {
  it("toggling away and back on the Lots page keeps the lot's own closed trip", async () => {
    mount({ lot: draftOnClosedTrip });
    await partnersLoaded();
    fireEvent.click(screen.getByRole("radio", { name: "Via a partner" }));
    fireEvent.click(screen.getByRole("radio", { name: "On a trip" }));
    expect((screen.getByRole("combobox", { name: "Trip" }) as HTMLSelectElement).value).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(lotWrites("PATCH")).toHaveLength(1));
    // Unchanged arrival: neither column is written.
    expect(lotWrites("PATCH")[0].body).not.toHaveProperty("trip_id");
    expect(lotWrites("PATCH")[0].body).not.toHaveProperty("origin_place_id");
  });

  it("shows a lot with both a trip and a partner as both, and saves it unchanged", async () => {
    const both = { ...draftOnClosedTrip, trip_id: 3, origin_place_id: 5 };
    const onSaved = mount({ lot: both, tripId: 3 });
    await partnersLoaded();
    expect(screen.getByText("Bought on Trip Alpha and left with the partner, who ships it home. It stays listed on that trip.")).toBeTruthy();
    expect(screen.queryByText(/will no longer be listed on this trip/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(21, { kind: "partner", tripId: 3, placeId: 5 }));
    expect(lotWrites("PATCH")[0].body).not.toHaveProperty("trip_id");
    expect(lotWrites("PATCH")[0].body).not.toHaveProperty("origin_place_id");
  });

  it("changing only the partner of such a lot keeps its trip", async () => {
    mount({ lot: { ...draftOnClosedTrip, trip_id: 3, origin_place_id: 5 }, tripId: 3 });
    await partnersLoaded();
    fireEvent.change(screen.getByRole("combobox", { name: "Partner" }), { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(lotWrites("PATCH")).toHaveLength(1));
    expect(lotWrites("PATCH")[0].body).toMatchObject({ trip_id: 3, origin_place_id: 6 });
  });
});

describe("the lot's rate", () => {
  it("is cleared, not carried over, when the currency changes and no market rate is known", async () => {
    mocks.rates = new Map();
    mount({ lot: null });
    await partnersLoaded();
    fireEvent.click(screen.getByRole("radio", { name: "Already here" }));
    expect((screen.getByLabelText("FX rate to USD") as HTMLInputElement).value).toBe("1");
    await choosePartner("5");
    expect((screen.getByLabelText("Currency") as HTMLInputElement).value).toBe("JPY");
    expect((screen.getByLabelText("FX rate to USD") as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Enter the rate to USD the lot was paid at.");
    fireEvent.change(screen.getByLabelText("FX rate to USD"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("A JPY lot at rate 1"));
    expect(lotWrites("POST")).toHaveLength(0);
  });

  it("keeps a typed rate when another partner or trip in the same currency is chosen", async () => {
    mount({ lot: null });
    await partnersLoaded();
    await choosePartner("5");
    const rate = screen.getByLabelText("FX rate to USD") as HTMLInputElement;
    expect(rate.value).toBe("0.0065");
    fireEvent.change(rate, { target: { value: "0.0063" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Partner" }), { target: { value: "6" } });
    expect(rate.value).toBe("0.0063");
    fireEvent.click(screen.getByRole("radio", { name: "On a trip" }));
    expect((screen.getByLabelText("Currency") as HTMLInputElement).value).toBe("JPY");
    expect(rate.value).toBe("0.0063");
    // A real change of currency still resets it.
    fireEvent.click(screen.getByRole("radio", { name: "Already here" }));
    expect(rate.value).toBe("1");
  });

  it("keeps the currency the operator typed across renders", async () => {
    mount({ lot: null, tripId: 3 });
    await partnersLoaded();
    const currency = screen.getByLabelText("Currency") as HTMLInputElement;
    fireEvent.change(currency, { target: { value: "EUR" } });
    // More renders: the places and rates settling, a typed shop.
    fireEvent.change(screen.getByLabelText("Shop"), { target: { value: "Fixture Shop" } });
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    expect(currency.value).toBe("EUR");
  });
});
