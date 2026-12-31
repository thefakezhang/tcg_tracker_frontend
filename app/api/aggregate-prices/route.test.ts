// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RebuildOutcome } from "@/supabase/functions/aggregate-prices/protocol";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  invoke: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: mocks.getUser },
    functions: { invoke: mocks.invoke },
  }),
}));

import { POST } from "./route";

function post(body?: string): Request {
  return new Request("http://localhost/api/aggregate-prices", { method: "POST", body });
}

// The function's streamed body: a start line, a keep-alive, and the final line.
function stream(outcome: RebuildOutcome): string {
  return [
    JSON.stringify({ event: "start", parts: outcome.parts.map((part) => part.part) }),
    "",
    JSON.stringify(outcome),
    "",
  ].join("\n");
}

describe("aggregate-prices refresh route", () => {
  beforeEach(() => {
    mocks.getUser.mockReset();
    mocks.invoke.mockReset();
    mocks.getUser.mockResolvedValue({ data: { user: { id: "operator" } } });
  });

  it("refuses a caller with no session before invoking anything", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    const response = await POST(post('{"games": ["mtg"]}'));
    expect(response.status).toBe(401);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("refuses a body the function would refuse, without calling it", async () => {
    const response = await POST(post('{"games": ["magic"]}'));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/unknown game "magic"/);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  // The route deploys on merge and the function by hand, so the route forwards
  // the names it was given rather than the parts they expand to: a function
  // older than the Magic split reads "mtg" and {} as it always did.
  it("forwards the names it was given, not the parts they expand to, and {} for every part", async () => {
    const ok: RebuildOutcome = { event: "done", success: true, seconds: 1, parts: [] };
    mocks.invoke.mockResolvedValue({ data: stream(ok), error: null });

    await POST(post('{"games": ["pokemon_sealed"]}'));
    await POST(post('{"games": ["mtg"]}'));
    await POST(post('{"games": ["mtg_other", "mtg_nm", "mtg_other"]}'));
    await POST(post());
    await POST(post("{}"));
    expect(mocks.invoke.mock.calls).toEqual([
      ["aggregate-prices", { body: { games: ["pokemon_sealed"] } }],
      ["aggregate-prices", { body: { games: ["mtg"] } }],
      ["aggregate-prices", { body: { games: ["mtg_nm", "mtg_other"] } }],
      ["aggregate-prices", { body: {} }],
      ["aggregate-prices", { body: {} }],
    ]);
  });

  it("answers the final line when every part rebuilt", async () => {
    const ok: RebuildOutcome = {
      event: "done",
      success: true,
      seconds: 4,
      parts: [
        { part: "mtg_nm", status: "ok", seconds: 3, rows: { summaries: 1, by_source: 2 } },
        { part: "mtg_other", status: "ok", seconds: 1, rows: { summaries: 2, by_source: 3 } },
      ],
    };
    mocks.invoke.mockResolvedValue({ data: stream(ok), error: null });

    const response = await POST(post('{"games": ["mtg"]}'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(ok);
  });

  it("answers 500 naming the failed part, and 409 when a part was only busy", async () => {
    const failed: RebuildOutcome = {
      event: "done",
      success: false,
      seconds: 2,
      parts: [
        { part: "pokemon", status: "busy", seconds: 0 },
        { part: "mtg_other", status: "failed", seconds: 2, error: "PostgresError: boom" },
      ],
    };
    mocks.invoke.mockResolvedValue({ data: stream(failed), error: null });
    const failure = await POST(post('{"games": ["pokemon", "mtg"]}'));
    expect(failure.status).toBe(500);
    expect((await failure.json()).error).toBe(
      "pokemon: already being rebuilt by another run; mtg_other: PostgresError: boom",
    );

    const busy: RebuildOutcome = { ...failed, parts: [failed.parts[0]] };
    mocks.invoke.mockResolvedValue({ data: stream(busy), error: null });
    const skipped = await POST(post('{"games": ["pokemon"]}'));
    expect(skipped.status).toBe(409);
  });

  it("says the rebuild may still be running when the stream ends without a final line", async () => {
    mocks.invoke.mockResolvedValue({ data: JSON.stringify({ event: "start", parts: ["mtg_nm", "mtg_other"] }) + "\n", error: null });
    const response = await POST(post('{"games": ["mtg"]}'));
    expect(response.status).toBe(502);
    expect((await response.json()).error).toMatch(/may still be running/);
  });

  it("passes on an invoke error", async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: new Error("Edge Function returned a non-2xx status code") });
    const response = await POST(post('{"games": ["mtg"]}'));
    expect(response.status).toBe(500);
    expect((await response.json()).error).toMatch(/non-2xx/);
  });
});
