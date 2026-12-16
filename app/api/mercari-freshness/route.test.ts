// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: mocks.getUser },
    rpc: mocks.rpc,
  }),
}));

import { GET } from "./route";

const ROW = {
  lead_published_at: "2026-12-16T16:12:21.318127+00:00",
  lead_scan_at: "2026-12-16T16:12:21.318127+00:00",
  status_recheck_queued_rows: 255,
  status_confirmed_at: "2026-12-16T16:10:26.25205+00:00",
  deal_published_at: null,
};

// The operator check answers `operator`, and mercari_feed_freshness answers
// `freshness`.
function serve(freshness: { data: unknown; error: unknown }, operator: unknown = true) {
  mocks.rpc.mockImplementation(async (name: string) => (
    name === "source_run_is_operator" ? { data: operator, error: null } : freshness
  ));
}

describe("protected Mercari freshness route", () => {
  beforeEach(() => {
    mocks.getUser.mockReset();
    mocks.rpc.mockReset();
    mocks.getUser.mockResolvedValue({ data: { user: { id: "operator" } } });
  });

  it("refuses a caller with no session before reading anything", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    const response = await GET();
    expect(response.status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("refuses a non-operator rather than answering a row of nulls", async () => {
    serve({ data: [ROW], error: null }, false);
    const response = await GET();
    expect(response.status).toBe(403);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  // The function still answers deal_published_at for the Verified feed the
  // tab retired on 2026-12-16; the route passes on only what the tab reads.
  it("answers the Leads fields of the function's one row, uncached", async () => {
    serve({ data: [ROW], error: null });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      lead_published_at: ROW.lead_published_at,
      lead_scan_at: ROW.lead_scan_at,
      status_recheck_queued_rows: ROW.status_recheck_queued_rows,
      status_confirmed_at: ROW.status_confirmed_at,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("mercari_feed_freshness");
  });

  it("answers the same whatever the retired Verified field holds", async () => {
    for (const deal_published_at of ["2026-12-15T10:00:00+00:00", "not a time", undefined]) {
      serve({ data: [{ ...ROW, deal_published_at }], error: null });
      const response = await GET();
      expect(response.status).toBe(200);
      expect(await response.json()).not.toHaveProperty("deal_published_at");
    }
  });

  it("answers 500 without detail when the read fails or the row is malformed", async () => {
    for (const freshness of [
      { data: null, error: { message: "function mercari_feed_freshness() does not exist" } },
      { data: [], error: null },
      { data: [ROW, ROW], error: null },
      { data: [{ ...ROW, lead_scan_at: "soon" }], error: null },
    ]) {
      serve(freshness);
      const response = await GET();
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "Mercari freshness is unavailable" });
    }
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "permission denied" } });
    expect((await GET()).status).toBe(500);
  });
});
