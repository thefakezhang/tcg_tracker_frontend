// @vitest-environment jsdom

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TripProvider, useTrips } from "./TripContext";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient("http://127.0.0.1:54321", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (...args) => mocks.fetch(...args) },
  });
  return { createClient: () => client };
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  mocks.fetch.mockReset().mockImplementation((input: string, init?: RequestInit) => Promise.resolve(
    init?.method === "DELETE"
      ? json({
        code: "23503", details: 'Key (trip_id)=(3) is still referenced from table "shipments".', hint: null,
        message: 'update or delete on table "trips" violates foreign key constraint "shipments_trip_id_fkey" on table "shipments"',
      }, 409)
      : json([]),
  ));
});
afterEach(() => cleanup());

// shipments.trip_id is ON DELETE RESTRICT (backend 000723): a trip a shipment
// was hand-carried on cannot be deleted. The refusal used to be swallowed, and
// the page navigated away as if the trip were gone.
describe("deleting a trip", () => {
  it("passes the database's refusal to the caller", async () => {
    let trips: ReturnType<typeof useTrips> | null = null;
    function Probe() { trips = useTrips(); return null; }
    await act(async () => { render(<TripProvider><Probe /></TripProvider>); });
    await expect(trips!.deleteTrip(3)).rejects.toMatchObject({ code: "23503", message: expect.stringContaining("shipments_trip_id_fkey") });
  });
});
