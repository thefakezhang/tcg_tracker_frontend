// @vitest-environment jsdom

import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The "Printed in" control (Japan-only / English-only printings) is a
// predicate on every MTG read path, like the language control: the flat browse
// view, the per-source view with its card embed, and the search RPC share no
// SQL (AGENTS.md, "Both read paths, or the label silently disappears"). A path
// that drops it does not fail; it lists every printing under a control that
// says otherwise, and the pager counts rows the page never shows.

type Call = { method: string; args: unknown[] };
const mock = vi.hoisted(() => ({
  lookup: vi.fn(),
  reads: [] as { table: string; calls: Call[] }[],
  rpcs: [] as { name: string; args: Record<string, unknown> }[],
}));

vi.mock("@/lib/card-search", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/card-search")>(),
  externalIdMatches: mock.lookup,
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => {
      const read = { table, calls: [] as Call[] };
      mock.reads.push(read);
      const query: object = new Proxy({}, {
        get: (_target, method) => method === "then"
          ? (resolve: (value: unknown) => unknown) =>
            Promise.resolve(resolve({ data: [], count: 0, error: null }))
          : (...args: unknown[]) => { read.calls.push({ method: String(method), args }); return query; },
      });
      return query;
    },
    rpc: (name: string, args: Record<string, unknown>) => {
      mock.rpcs.push({ name, args });
      return { abortSignal: async () => ({ data: [], error: null }) };
    },
  }),
}));

import { useCardData } from "./use-card-data";

const options: Parameters<typeof useCardData>[0] = {
  activeGame: "mtg", psaMode: "non-psa", search: "", searchCardNumber: "", searchSetCode: "",
  selectedTier: 1, sellRegion: "all", requiredSource: "", sourceSide: "sell", laneSources: null, rarity: null,
  promosOnly: false, soldEvidenceOnly: false, measuredExitsOnly: false, japanExclusivity: new Set(), mtgTags: new Set(),
  mtgLanguage: "all", mtgPrintedOnlyIn: "all", cuteOnly: false, minBuyPrice: null, minSellPrice: null, roiFloor: null,
  roiCeiling: null, sortColumn: "roi", sortAsc: false, exitPercentile: 25, page: 0, pageSize: 50,
};

async function load(overrides: Partial<typeof options>) {
  const { result } = renderHook(() => useCardData({ ...options, ...overrides }));
  await waitFor(() => expect(result.current.loading).toBe(false));
}

// The one summary read the page is built from: the read that is paged.
function pageRead() {
  const paged = mock.reads.filter((read) => read.calls.some((call) => call.method === "range"));
  expect(paged).toHaveLength(1);
  return paged[0];
}

function printedFilters(read: { calls: Call[] }) {
  return read.calls
    .filter((call) => call.method === "eq" && String(call.args[0]).endsWith("printed_only_in"))
    .map((call) => call.args);
}

afterEach(cleanup);
beforeEach(() => {
  mock.lookup.mockReset().mockResolvedValue([]);
  mock.reads = [];
  mock.rpcs = [];
});

describe("MTG printed-only-in filter on every read path", () => {
  it("filters the flat browse view's own column, on the read that is counted and paged", async () => {
    await load({ mtgPrintedOnlyIn: "jp" });
    const read = pageRead();
    expect(read.table).toBe("mtg_price_summaries_browser_v");
    expect(printedFilters(read)).toEqual([["printed_only_in", "jp"]]);
    expect(read.calls.find((call) => call.method === "select")?.args[1]).toEqual({ count: "estimated" });
    expect(mock.rpcs).toEqual([]);
  });

  it("filters a source-filtered browse through the inner card embed", async () => {
    await load({ mtgPrintedOnlyIn: "en", requiredSource: "shop_a", sourceSide: "buy" });
    const read = pageRead();
    expect(read.table).toBe("mtg_price_summaries_by_source_v");
    expect(String(read.calls.find((call) => call.method === "select")?.args[0]))
      .toContain("mtg_card_definitions_v!inner(");
    expect(printedFilters(read)).toEqual([["mtg_card_definitions_v.printed_only_in", "en"]]);
  });

  it("selects the column on the embed, so a row can say it is Japan only", async () => {
    await load({ requiredSource: "shop_a" });
    expect(String(pageRead().calls.find((call) => call.method === "select")?.args[0]))
      .toContain("printed_only_in");
  });

  it("passes it to the search RPC, which builds its own query", async () => {
    await load({ mtgPrintedOnlyIn: "jp", search: "probe card" });
    expect(mock.rpcs).toHaveLength(1);
    expect(mock.rpcs[0].name).toBe("search_mtg_price_summaries");
    expect(mock.rpcs[0].args).toMatchObject({ p_tokens: ["probe", "card"], p_printed_only_in: "jp" });
  });

  it("combines with the language control on every path", async () => {
    await load({ mtgPrintedOnlyIn: "jp", mtgLanguage: "en" });
    expect(pageRead().calls).toEqual(expect.arrayContaining([
      { method: "eq", args: ["language", "en"] },
      { method: "eq", args: ["printed_only_in", "jp"] },
    ]));

    await load({ mtgPrintedOnlyIn: "en", mtgLanguage: "en", searchSetCode: "ABC" });
    expect(mock.rpcs[0].args).toMatchObject({ p_set_code: "ABC", p_language: "en", p_printed_only_in: "en" });
  });

  it("filters a source-filtered search, which the RPC does not model, through the embed", async () => {
    await load({ mtgPrintedOnlyIn: "jp", search: "probe", requiredSource: "shop_a" });
    expect(mock.rpcs).toEqual([]);
    expect(printedFilters(pageRead())).toEqual([["mtg_card_definitions_v.printed_only_in", "jp"]]);
  });

  it("adds nothing for any printing, and the search request is the one sent before the parameter existed", async () => {
    await load({ mtgPrintedOnlyIn: "all" });
    expect(printedFilters(pageRead())).toEqual([]);

    mock.reads = [];
    await load({ mtgPrintedOnlyIn: "all", search: "probe" });
    expect(mock.rpcs).toHaveLength(1);
    expect(mock.rpcs[0].args).not.toHaveProperty("p_printed_only_in");
  });

  it("reads every printing when a caller predates the option", async () => {
    const legacy: Partial<typeof options> = { ...options };
    delete legacy.mtgPrintedOnlyIn;
    const { result } = renderHook(() => useCardData(legacy as typeof options));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(printedFilters(pageRead())).toEqual([]);
  });

  it("never filters a Pokemon browse by the MTG control", async () => {
    await load({ activeGame: "pokemon", mtgPrintedOnlyIn: "jp" });
    expect(printedFilters(pageRead())).toEqual([]);
  });
});
