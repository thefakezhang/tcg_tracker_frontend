// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SWRConfig } from "swr";
import { LanguageProvider } from "../LanguageContext";
import { TripProvider } from "../TripContext";
import LotManager from "./LotManager";
import { fetchRoiLines } from "../theoretical-roi";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient("http://127.0.0.1:54321", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (...args) => mocks.fetch(...args) },
  });
  return { createClient: () => client };
});
vi.mock("../LotPickerContext", () => ({ useLotPicker: () => ({ refresh: mocks.refresh }) }));
vi.mock("./LotReceipts", () => ({ default: () => null }));
vi.mock("@/lib/use-fx-rate", () => ({ useFxRate: () => ({ rateFor: () => null }), fmtRate: String }));

const lots = [2, 1].map((id) => ({
  lot_id: id, leg: "import", acquired_at: "2026-01-01", shop_label: `Lot ${id === 1 ? "A" : "B"}`,
  orig_currency: "USD", total_cost_orig: id * 100, total_cost_usd: id * 100,
  fx_rate_used: 1, lines_imported: true,
}));
const line = (id: number) => ({
  line_id: id * 100, card_id: id * 100, condition_id: 1, psa_grade: 0, quantity: 2,
  price_override_usd: 10, direct_purchase_cost_usd: 20, acquisition_cost_alloc_usd: 0,
  allocated_cost_usd: 20, qty_remaining: 1,
});
const roi = (id: number) => ({
  line_key: `pokemon:${id * 100}`, lot_line_id: id * 100, lot_id: id, trip_id: 7,
  game: "pokemon", leg: "import", qty_on_hand: 1, priced: true, on_hand_cost_usd: 20,
  exit_net_usd: id * 1111, exit_unit_usd: id * 1111, theoretical_roi_pct: 10, net_pct: 1,
});
const cost = (id: number) => ({
  cost_id: id * 100, category: "shipping", custom_type: null, amount_orig: id * 11,
  amount_usd: id * 11, orig_currency: "USD", fx_rate_used: 1, note: `Cost ${id === 1 ? "A" : "B"}`,
});
const requests: { table: string; lotId: number | null; signal?: AbortSignal; offset: number; method: string }[] = [];
type HeldRead = { table: string; lotId: number | null; method: string; taken: boolean; promise: Promise<Response>; reply: (rows: unknown, status?: number) => void };
const held: HeldRead[] = [];
const response = (rows: unknown, status = 200) => new Response(JSON.stringify(rows), {
  status, headers: { "Content-Type": "application/json" },
});
function hold(table: string, lotId: number | null, method = "GET") {
  let resolve!: (value: Response) => void;
  const read: HeldRead = {
    table, lotId, method, taken: false, promise: new Promise((done) => { resolve = done; }),
    reply: (rows, status) => resolve(response(rows, status)),
  };
  held.push(read);
  return read;
}
// One MTG printing's four catalog rows (Rhystic Study, WOT 25, as on cloud):
// they share a name, set and number and differ only in language and finish.
const rhystic = [
  { card_id: 378364, card_uid: "371aa70b-0000-4000-8000-000000000001", language: "en", is_foil: false },
  { card_id: 378361, card_uid: "f800f461-0000-4000-8000-000000000002", language: "en", is_foil: true },
  { card_id: 378363, card_uid: "d6e0a842-0000-4000-8000-000000000003", language: "jp", is_foil: false },
  { card_id: 378362, card_uid: "22f6072c-0000-4000-8000-000000000004", language: "jp", is_foil: true },
].map((c) => ({
  ...c, regional_name: "RHYSTIC STUDY", set_code: "WOT", card_number: "25",
  misc_info: "UNKNOWN", foil_type: "STANDARD", image_url: null,
}));
let mtgLines: unknown[] = [];
function rowsFor(table: string, lotId: number | null, url: URL): unknown[] {
  if (table === "acquisition_lots") return lots;
  if (table === "mtg_card_definitions_v") {
    const ids = url.searchParams.get("card_id");
    return ids == null ? rhystic : rhystic.filter((c) => ids.includes(String(c.card_id)));
  }
  if (table === "mtg_lot_lines") return lotId === 1 ? mtgLines : [];
  if (table === "conditions") return [{ condition_id: 1, code: "NM", display_name: "Near Mint" }];
  if (table === "pokemon_card_definitions") {
    const ids = url.searchParams.get("card_id") ?? "";
    return [1, 2, 9].filter((id) => ids.includes(String(id * 100))).map((id) => ({
      card_id: id * 100, regional_name: id === 9 ? "Obsolete card" : `Card ${id === 1 ? "A" : "B"}`,
      english_name: null, set_code: "TEST", card_number: String(id), image_url: null,
    }));
  }
  if (lotId == null) return [];
  if (table === "pokemon_lot_lines") return [line(lotId)];
  if (table === "inventory_theoretical_roi_v") return [roi(lotId)];
  if (table === "inventory_economics_v") return [{
    line_key: `pokemon:${lotId * 100}`, lot_line_id: lotId * 100, qty_sold: 1,
    lifecycle_status: "partially_sold", gross_usd: lotId * 3333, profit_usd: 10,
  }];
  if (table === "acquisition_costs") return [cost(lotId)];
  return [];
}

beforeEach(() => {
  requests.length = 0; held.length = 0; mtgLines = [];
  lots.sort((a, b) => b.lot_id - a.lot_id).forEach((lot) => { lot.lines_imported = true; });
  mocks.refresh.mockReset().mockResolvedValue(undefined);
  mocks.fetch.mockReset().mockImplementation((input: string, init?: RequestInit) => {
    const url = new URL(input);
    const table = url.pathname.split("/").at(-1)!;
    const filter = url.searchParams.get("lot_id");
    const lotId = filter ? Number(filter.replace("eq.", "")) : null;
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const method = init?.method ?? "GET";
    requests.push({ table, lotId, signal: init?.signal ?? undefined, offset, method });
    const pending = held.find((read) => !read.taken && read.table === table && read.lotId === lotId && read.method === method && offset === 0);
    if (pending) {
      pending.taken = true;
      // Deliberately ignore abort: stale-result fencing must work even when a
      // transport has already delivered its response or cannot cancel it.
      return pending.promise;
    }
    return Promise.resolve(response(offset > 0 ? [] : rowsFor(table, lotId, url)));
  });
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
  localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function mount() {
  return render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <LanguageProvider><TripProvider><LotManager tripId={7} leg="import" /></TripProvider></LanguageProvider>
    </SWRConfig>,
  );
}
async function selectLot(name: "A" | "B") {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^Lot ${name} USD`) }));
}
async function waitForB() {
  await screen.findByText("Card B");
  await screen.findByText("Cost B");
  await waitFor(() => expect(document.body.textContent).toContain("$2,222.00"));
}

describe("LotManager selection lifecycle", () => {
  it.each([
    ["pokemon_lot_lines", [line(9)]],
    ["inventory_theoretical_roi_v", [roi(1)]],
    ["inventory_economics_v", [{ line_key: "pokemon:100", qty_sold: 1, gross_usd: 3333, profit_usd: 10 }]],
    ["acquisition_costs", [cost(1)]],
  ])("does not publish an old %s response under the newly selected lot", async (table, rows) => {
    const old = hold(table as string, 1);
    mount();
    await waitFor(() => expect(old.taken).toBe(true));
    await selectLot("B");
    await waitForB();
    const oldReadCount = requests.filter((r) => r.lotId === 1).length;
    await act(async () => { old.reply(rows as unknown[]); });
    expect(requests.filter((r) => r.lotId === 1)).toHaveLength(oldReadCount);
    await waitFor(() => {
      expect(screen.queryByText("Obsolete card")).toBeNull();
      expect(screen.queryByText("Cost A")).toBeNull();
      expect(document.body.textContent).not.toContain("$1,111.00");
      expect(document.body.textContent).toContain("$6,666.00");
      expect(screen.queryByText("Card B")).not.toBeNull();
    });
    expect(requests.find((r) => r.table === table && r.lotId === 1)?.signal?.aborted).toBe(true);
  });

  it("distinguishes the first and second visit when selection goes A to B to A", async () => {
    const old = hold("pokemon_lot_lines", 1);
    mount();
    await waitFor(() => expect(old.taken).toBe(true));
    await selectLot("B");
    await waitForB();
    await selectLot("A");
    await screen.findByText("Card A");
    await act(async () => { old.reply([line(9)]); });
    expect(screen.queryByText("Obsolete card")).toBeNull();
    expect(screen.queryByText("Card A")).not.toBeNull();
  });

  it("aborts on close and does not start downstream work after a late response", async () => {
    const old = hold("pokemon_lot_lines", 1);
    const view = mount();
    await waitFor(() => expect(old.taken).toBe(true));
    view.unmount();
    const count = requests.length;
    await act(async () => { old.reply([line(1)]); });
    expect(requests).toHaveLength(count);
    expect(requests.find((r) => r.table === "pokemon_lot_lines" && r.lotId === 1)?.signal?.aborted).toBe(true);
  });

  it("clears the previous snapshot while the newly selected lot is loading", async () => {
    mount();
    await screen.findByText("Card A");
    const next = hold("pokemon_lot_lines", 2);
    await selectLot("B");
    await waitFor(() => expect(next.taken).toBe(true));
    expect(screen.queryByText("Card A")).toBeNull();
    expect(document.body.textContent).not.toContain("$1,111.00");
    expect(screen.queryByRole("status")).not.toBeNull();
    await act(async () => { next.reply([line(2)]); });
    await waitForB();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows the current read failure inline and retries without an unhandled rejection", async () => {
    const failed = hold("pokemon_lot_lines", 1);
    mount();
    await waitFor(() => expect(failed.taken).toBe(true));
    await act(async () => { failed.reply({ message: "Current lot unavailable" }, 500); });
    expect((await screen.findByRole("alert")).textContent).toContain("Current lot unavailable");
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Card A");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([false, true])("does not publish or refetch an old cost mutation after switching lots (error=%s)", async (fails) => {
    lots.find((lot) => lot.lot_id === 1)!.lines_imported = false;
    mount();
    const note = await screen.findByDisplayValue("Cost A");
    const write = hold("acquisition_costs", null, "PATCH");
    fireEvent.blur(note, { target: { value: "Updated A" } });
    await waitFor(() => expect(write.taken).toBe(true));
    await selectLot("B");
    await waitForB();
    const oldReadCount = requests.filter((r) => r.lotId === 1).length;
    await act(async () => { write.reply(fails ? { message: "Old lot write error" } : null, fails ? 500 : 200); });
    expect(requests.filter((r) => r.lotId === 1)).toHaveLength(oldReadCount);
    expect(screen.queryByText("Cost A")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the current cost-only refresh cheap and preserves editable input values", async () => {
    lots.find((lot) => lot.lot_id === 1)!.lines_imported = false;
    mount();
    const note = await screen.findByDisplayValue("Cost A");
    await screen.findByText("Card A");
    const write = hold("acquisition_costs", null, "PATCH");
    const refresh = hold("acquisition_costs", 1);
    const lineReadCount = requests.filter((r) => r.table === "pokemon_lot_lines").length;
    fireEvent.change(note, { target: { value: "My edit" } });
    fireEvent.blur(note);
    await waitFor(() => expect(write.taken).toBe(true));
    await act(async () => { write.reply(null); });
    await waitFor(() => expect(refresh.taken).toBe(true));
    await act(async () => { refresh.reply([{ ...cost(1), amount_usd: 44 }]); });
    await waitFor(() => expect(document.body.textContent).toContain("$44.00"));
    expect(requests.filter((r) => r.table === "pokemon_lot_lines")).toHaveLength(lineReadCount);
    expect((note as HTMLInputElement).value).toBe("My edit");
  });


  it("does not let an obsolete error finish the current lot's loading state", async () => {
    const old = hold("pokemon_lot_lines", 1);
    mount();
    await waitFor(() => expect(old.taken).toBe(true));
    const current = hold("pokemon_lot_lines", 2);
    await selectLot("B");
    await waitFor(() => expect(current.taken).toBe(true));
    await act(async () => { old.reply({ message: "Obsolete read failure" }, 500); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).not.toBeNull();
    await act(async () => { current.reply([line(2)]); });
    await waitForB();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps only the latest same-lot cost refresh", async () => {
    lots.find((lot) => lot.lot_id === 1)!.lines_imported = false;
    mount();
    const note = await screen.findByDisplayValue("Cost A");
    await screen.findByText("Card A");
    const old = hold("acquisition_costs", 1);
    fireEvent.blur(note);
    await waitFor(() => expect(old.taken).toBe(true));
    fireEvent.blur(note);
    await waitFor(() => expect(requests.filter((r) => r.table === "acquisition_costs" && r.lotId === 1)).toHaveLength(3));
    await act(async () => { old.reply([{ ...cost(1), amount_usd: 9999 }]); });
    expect(document.body.textContent).not.toContain("$9,999.00");
    expect(requests.filter((r) => r.table === "acquisition_costs" && r.lotId === 1)[1].signal?.aborted).toBe(true);
  });

  it("does not revive a mutation callback from the first visit after A to B to A", async () => {
    lots.find((lot) => lot.lot_id === 1)!.lines_imported = false;
    mount();
    const note = await screen.findByDisplayValue("Cost A");
    const write = hold("acquisition_costs", null, "PATCH");
    fireEvent.blur(note);
    await waitFor(() => expect(write.taken).toBe(true));
    await selectLot("B");
    await waitForB();
    await selectLot("A");
    await screen.findByText("Card A");
    const readCount = requests.filter((r) => r.lotId === 1).length;
    await act(async () => { write.reply({ message: "First-visit mutation failed" }, 500); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(requests.filter((r) => r.lotId === 1)).toHaveLength(readCount);
  });

  it.each([false, true])("preserves add-cost payloads and resets only the originating selection's fields (switch=%s)", async (switchLot) => {
    lots.sort((a, b) => a.lot_id - b.lot_id).forEach((lot) => { lot.lines_imported = false; });
    mount();
    await screen.findByText("Card A");
    const write = hold("acquisition_costs", null, "POST");
    fireEvent.change(screen.getByPlaceholderText("Amount"), { target: { value: "9" } });
    fireEvent.change(screen.getAllByPlaceholderText("Note").at(-1)!, { target: { value: "First A note" } });
    fireEvent.click(screen.getByRole("button", { name: "Add cost" }));
    await waitFor(() => expect(write.taken).toBe(true));
    const sent = mocks.fetch.mock.calls.find(([, init]) => init?.method === "POST")![1];
    expect(JSON.parse(sent.body)).toEqual({
      lot_id: 1, category: "shipping", custom_type: null, amount_orig: 9,
      orig_currency: "USD", fx_rate_used: 1, note: "First A note",
    });
    if (switchLot) {
      await selectLot("B");
      await screen.findByText("Card B");
      fireEvent.change(screen.getByPlaceholderText("Amount"), { target: { value: "23" } });
      fireEvent.change(screen.getAllByPlaceholderText("Note").at(-1)!, { target: { value: "Current B note" } });
    }
    await act(async () => { write.reply(null); });
    expect((screen.getByPlaceholderText("Amount") as HTMLInputElement).value).toBe(switchLot ? "23" : "");
    expect((screen.getAllByPlaceholderText("Note").at(-1) as HTMLInputElement).value).toBe(switchLot ? "Current B note" : "");
  });

});

// 2026-12-08: a quantity typed and then Finalize tapped sent the blur-save and
// the finalize RPC together; finalize read the old quantity and the save then
// landed on the finalized line (24 bought, 1 on hand, 23 "sold" with no sale).
describe("Finalize waits for the lot's in-flight saves", () => {
  const finalizeCalls = () => requests.filter((r) => r.table === "finalize_acquisition_lot");
  async function typeQuantityThenFinalize(quantity: string, tapBlursField = false) {
    lots.find((lot) => lot.lot_id === 1)!.lines_imported = false;
    mount();
    const row = (await screen.findByText(/Card A/)).closest("tr")!;
    const input = within(row).getAllByRole("spinbutton")[0] as HTMLInputElement;
    expect(input.value).toBe("2");
    const save = hold("pokemon_lot_lines", null, "PATCH");
    act(() => { input.focus(); });
    fireEvent.change(input, { target: { value: quantity } });
    // A desktop click moves focus to the button first, which starts the save;
    // otherwise focus stays in the field and finalize itself must flush it.
    if (tapBlursField) act(() => { input.blur(); });
    fireEvent.click(screen.getByRole("button", { name: "Finalize lot" }));
    await waitFor(() => expect(save.taken).toBe(true));
    return save;
  }

  it.each([false, true])("sends the quantity's save and finalizes only after it lands (tap blurs field=%s)", async (tapBlursField) => {
    const save = await typeQuantityThenFinalize("24", tapBlursField);
    const patch = mocks.fetch.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(new URL(patch[0]).searchParams.get("line_id")).toBe("eq.100");
    expect(JSON.parse(patch[1].body)).toEqual({ quantity: 24 });
    // Give finalize every chance to run early.
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    expect(finalizeCalls()).toHaveLength(0);
    await act(async () => { save.reply(null); });
    await waitFor(() => expect(finalizeCalls()).toHaveLength(1));
    const methods = requests.map((r) => `${r.table}:${r.method}`);
    expect(methods.indexOf("pokemon_lot_lines:PATCH")).toBeLessThan(methods.indexOf("finalize_acquisition_lot:POST"));
  });

  it("does not finalize when a pending save fails, and says why", async () => {
    const save = await typeQuantityThenFinalize("24");
    await act(async () => { save.reply({ message: "quantity write refused" }, 500); });
    const alert = await screen.findByRole("alert");
    await waitFor(() => expect(alert.textContent).toContain("did not save, so it was not finalized"));
    expect(alert.textContent).toContain("quantity write refused");
    expect(finalizeCalls()).toHaveLength(0);
  });
});

describe("MTG printing identity in the lot workspace", () => {
  it("tells an MTG printing's EN, JP and foil copies apart in the add-card search", async () => {
    lots.find((lot) => lot.lot_id === 1)!.lines_imported = false;
    mount();
    await screen.findByText("Card A");
    fireEvent.change(screen.getByRole("combobox", { name: "Item type" }), { target: { value: "mtg" } });
    fireEvent.change(screen.getByPlaceholderText("Search cards or sealed products to add..."), { target: { value: "rhystic" } });
    const uids = await screen.findAllByTestId("lot-search-uid");
    expect(uids.map((u) => u.textContent)).toEqual(["371aa70b", "f800f461", "d6e0a842", "22f6072c"]);
    const hits = uids.map((u) => u.closest("button")!);
    const printing = hits.map((hit) => [
      within(hit).getByTestId("mtg-language-badge").textContent,
      within(hit).queryByTestId("mtg-foil-badge") != null,
    ]);
    expect(printing).toEqual([["EN", false], ["EN", true], ["JP", false], ["JP", true]]);
    // misc_info's UNKNOWN sentinel never renders as a variant.
    expect(hits.every((hit) => !hit.textContent!.includes("UNKNOWN"))).toBe(true);
    const search = mocks.fetch.mock.calls
      .map(([input]) => new URL(input))
      .find((u) => u.pathname.endsWith("/mtg_card_definitions_v") && !u.searchParams.has("card_id"))!;
    expect(search.searchParams.get("select")!.split(",").map((c) => c.trim())).toEqual(
      expect.arrayContaining(["card_uid", "misc_info", "language", "is_foil", "foil_type"]),
    );
  });

  it("shows an MTG lot line's language, finish and uid", async () => {
    mtgLines = [{ ...line(1), line_id: 7, card_id: 378362 }];
    mount();
    const chip = await screen.findByRole("button", { name: /^22f6072c/ });
    const row = chip.closest("tr")!;
    expect(within(row).getByText(/RHYSTIC STUDY/)).not.toBeNull();
    expect(within(row).getByTestId("mtg-language-badge").textContent).toBe("JP");
    expect(within(row).queryByTestId("mtg-foil-badge")).not.toBeNull();
    // The Pokemon line has no catalog uid in this fixture, so it gets no chip.
    const pokemonRow = screen.getByText(/Card A/).closest("tr")!;
    expect(within(pokemonRow).queryByTestId("mtg-language-badge")).toBeNull();
  });
});

// These count only the requests made with the test's own signal: a component
// unmounted by an earlier test can still finish a read after beforeEach has
// cleared the log, which made a whole-log count flaky on a loaded machine.
describe("optional ROI read cancellation", () => {
  it("does not start a request for an already aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(fetchRoiLines({ lotId: 1 }, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(requests.filter((r) => r.signal === controller.signal)).toHaveLength(0);
  });

  it("stops before the next page even if transport ignores abort", async () => {
    const pending = hold("inventory_theoretical_roi_v", 1);
    const controller = new AbortController();
    const read = fetchRoiLines({ lotId: 1 }, controller.signal);
    const rejected = expect(read).rejects.toMatchObject({ name: "AbortError" });
    await waitFor(() => expect(pending.taken).toBe(true));
    controller.abort();
    pending.reply([roi(1)]);
    await rejected;
    const mine = requests.filter((r) => r.signal === controller.signal);
    expect(mine).toHaveLength(1);
    expect(mine[0].table).toBe("inventory_theoretical_roi_v");
  });
});

// Answer some requests in a test, leaving the rest to the default transport.
function route(handler: (url: URL, init?: RequestInit) => Promise<Response> | undefined) {
  const base = mocks.fetch.getMockImplementation()!;
  mocks.fetch.mockImplementation((input: string, init?: RequestInit) => handler(new URL(input), init) ?? base(input, init));
}
const call = (path: string, method = "POST") => mocks.fetch.mock.calls.find(
  ([input, init]) => new URL(input).pathname.endsWith(path) && (init?.method ?? "GET") === method,
);

// Dual-mode sourcing (backend 000723): a lot no longer has to belong to a
// trip, and a lot or line a shipment carries cannot be deleted.
describe("How a lot arrives, and lots a shipment holds", () => {
  const PLACES = [
    { place_id: 1, kind: "home", partner_id: null, name: "Home", region: "NA", active: true },
    { place_id: 2, kind: "partner", partner_id: 1, name: "Partner A", region: "JP", active: true },
  ];

  it("creates a partner's lot with no trip, its origin in the same insert", async () => {
    route((url, init) => {
      if (url.pathname.endsWith("/stock_places")) return Promise.resolve(response(PLACES));
      if (url.pathname.endsWith("/acquisition_lots") && init?.method === "POST") return Promise.resolve(response({ lot_id: 77 }, 201));
      return undefined;
    });
    mount();
    await screen.findByText("Card A");
    fireEvent.click(screen.getByRole("button", { name: "New Lot" }));
    // From a trip page the lot starts on that trip.
    expect((await screen.findByRole("radio", { name: "On a trip" })).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Via a partner" }));
    await waitFor(() => expect((screen.getByRole("combobox", { name: "Partner" }) as HTMLSelectElement).value).toBe("2"));
    fireEvent.change(screen.getByLabelText("FX rate to USD"), { target: { value: "0.0065" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Lot #77 arrives another way now, so it is listed on the Lots page instead of this trip.");
    expect(JSON.parse(String(call("/acquisition_lots")![1]!.body))).toMatchObject({
      leg: "import", trip_id: null, origin_place_id: 2, orig_currency: "JPY", fx_rate_used: 0.0065,
    });
    expect(call("/rpc/set_lot_origin")).toBeUndefined();
  });

  it("keeps a lot with both a trip and a partner on its trip page after an unchanged save", async () => {
    Object.assign(lots.find((lot) => lot.lot_id === 1)!, { lines_imported: false, trip_id: 7, origin_place_id: 2 });
    route((url, init) => {
      if (url.pathname.endsWith("/stock_places")) return Promise.resolve(response(PLACES));
      if (url.pathname.endsWith("/acquisition_lots") && init?.method === "PATCH") return Promise.resolve(new Response(null, { status: 204 }));
      return undefined;
    });
    try {
      mount();
      await screen.findByText("Card A");
      expect(screen.getByTestId("lot-arrival").textContent).toContain("Via Partner A, bought on #7");
      fireEvent.click(screen.getByRole("button", { name: "Edit lot" }));
      fireEvent.click(await screen.findByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(call("/acquisition_lots", "PATCH")).toBeDefined());
      const patch = JSON.parse(String(call("/acquisition_lots", "PATCH")![1]!.body));
      expect(patch).not.toHaveProperty("trip_id");
      expect(patch).not.toHaveProperty("origin_place_id");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.queryByText(/arrives another way now/)).toBeNull();
    } finally {
      Object.assign(lots.find((lot) => lot.lot_id === 1)!, { trip_id: undefined, origin_place_id: undefined });
    }
  });

  it("says which shipment holds a lot it cannot delete", async () => {
    route((url, init) => (url.pathname.endsWith("/acquisition_lots") && init?.method === "DELETE"
      ? Promise.resolve(response({
        code: "23503", details: null, hint: null,
        message: "lot 1 line 100 is in shipment 5 (sent): remove it from the shipment before deleting it",
      }, 409))
      : undefined));
    mount();
    await screen.findByText("Card A");
    fireEvent.click(screen.getByRole("button", { name: "Delete lot" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete lot" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("A card in this lot is in shipment #5 (Sent). Remove the lot from the shipment before deleting it.");
  });

  it("says a draft line's copies moved when its shipment was received", async () => {
    lots.find((lot) => lot.lot_id === 1)!.lines_imported = false;
    route((url, init) => (url.pathname.endsWith("/pokemon_lot_lines") && init?.method === "DELETE"
      ? Promise.resolve(response({
        code: "23503", details: null, hint: null,
        message: "lot 1 line 100 is in shipment 5, which is received: its units moved, so the line cannot be deleted",
      }, 409))
      : undefined));
    mount();
    const row = (await screen.findByText(/Card A/)).closest("tr")!;
    fireEvent.click(within(row).getAllByRole("button").at(-1)!);
    await waitFor(() => expect(screen.getByRole("alert").textContent)
      .toBe("This card is in shipment #5 (Received). Its copies have moved, so it cannot be deleted."));
  });
});

// The Lots page hands one lot in at a time. A slow answer for the lot selected
// before must not replace the current lot and blank the panel.
describe("The Lots page's single lot", () => {
  function SingleLot({ lotId }: { lotId: number }) {
    return <LotManager lotId={lotId} onSelectLot={() => {}} />;
  }
  function mountSingle(lotId: number) {
    const view = (id: number) => (
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <LanguageProvider><TripProvider><SingleLot lotId={id} /></TripProvider></LanguageProvider>
      </SWRConfig>
    );
    const result = render(view(lotId));
    return { select: (id: number) => result.rerender(view(id)) };
  }

  it("never lets an older lot's late answer replace the current lot", async () => {
    const slowA = hold("acquisition_lots", 1);
    const { select } = mountSingle(1);
    await waitFor(() => expect(slowA.taken).toBe(true));
    select(2);
    await screen.findByText("Card B");
    await act(async () => { slowA.reply([lots.find((lot) => lot.lot_id === 1)]); });
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    expect(screen.getByText("Card B")).toBeTruthy();
    expect(screen.queryByText("Card A")).toBeNull();
  });
});

// landed_overhead_alloc_v (backend 000723) has one row per line, its share of
// the trip's travel and of its shipments' costs already summed over pools. The
// line shows its purchase cost and that share side by side, never added into
// one figure.
describe("A line's overhead share", () => {
  it("shows the purchase cost and the overhead share apart", async () => {
    route((url) => (url.pathname.endsWith("/landed_overhead_alloc_v")
      ? Promise.resolve(response(Number(url.searchParams.get("offset") ?? 0) > 0 ? [] : [
        { game: "pokemon", line_id: 100, overhead_alloc_usd: 3.75 },
      ]))
      : undefined));
    mount();
    const row = (await screen.findByText(/Card A/)).closest("tr")!;
    await waitFor(() => expect(row.textContent).toContain("Overhead share $3.75"));
    // $20.00 purchase cost, and never a $23.75 sum of the two.
    expect(row.textContent).toContain("$20.00");
    expect(row.textContent).not.toContain("$23.75");
    const read = new URL(call("/landed_overhead_alloc_v", "GET")![0]);
    expect(read.searchParams.get("order")).toBe("game.asc,line_id.asc");
  });
});

// A sold line's real profit leaves out its copies sold in Japan
// (japan-stock.ts, backend #3473). When the buyers cannot be read, which
// sales were made in Japan is unknown, and the line's profit_usd may hold
// their margin: the real profit is a dash, never that figure.
describe("A sold line's real profit", () => {
  it("shows the profit of the copies sold for dollars once the sales made in Japan are known", async () => {
    mount();
    const row = (await screen.findByText(/Card A/)).closest("tr")!;
    await waitFor(() => expect(row.textContent).toContain("Real profit +$10.00"));
  });

  it("shows a dash when the buyers read fails", async () => {
    route((url) => (url.pathname.endsWith("/customers")
      ? Promise.resolve(response({ code: "XX000", message: "internal error" }, 500))
      : undefined));
    mount();
    const row = (await screen.findByText(/Card A/)).closest("tr")!;
    await waitFor(() => expect(row.textContent).toContain("Real profit -"));
    // The line's profit_usd, $10.00, is not shown as its real profit.
    expect(row.textContent).not.toContain("+$10.00");
  });
});
