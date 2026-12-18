// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../LanguageContext";
import ExpensesTab from "./ExpensesTab";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient("http://127.0.0.1:54321", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (...args) => mocks.fetch(...args) },
  });
  return { createClient: () => client };
});
vi.mock("@/lib/use-fx-rate", () => ({ useFxRate: () => ({ rateFor: () => null }), fmtRate: String }));
vi.mock("../Receipts", () => ({ default: () => null }));

const json = (rows: unknown) => new Response(JSON.stringify(rows), { status: 200, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  mocks.fetch.mockReset().mockImplementation(() => Promise.resolve(json([
    { expense_id: 1, description: "Hotel", category: "lodging", incurred_at: "2026-01-02", orig_currency: "USD", amount_orig: 100, amount_usd: 100 },
  ])));
  localStorage.clear();
});
afterEach(() => cleanup());

const expenseRead = () => new URL(mocks.fetch.mock.calls.find(([input]) => new URL(input).pathname.endsWith("/trip_expenses"))![0]);

// A trip_expenses row with a shipment_id is a shipment cost (backend 000723):
// it belongs to its shipment, never to a trip's tab or to general overhead.
describe("Expenses leave shipment costs to their shipment", () => {
  it("lists a trip's expenses without shipment costs", async () => {
    render(<LanguageProvider><ExpensesTab tripId={7} /></LanguageProvider>);
    await screen.findByText("Hotel");
    const url = expenseRead();
    expect(url.searchParams.get("trip_id")).toBe("eq.7");
    expect(url.searchParams.get("shipment_id")).toBe("is.null");
  });

  it("lists general overhead as the rows with neither a trip nor a shipment", async () => {
    render(<LanguageProvider><ExpensesTab tripId={null} /></LanguageProvider>);
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled());
    const url = expenseRead();
    expect(url.searchParams.get("trip_id")).toBe("is.null");
    expect(url.searchParams.get("shipment_id")).toBe("is.null");
  });
});
