// @vitest-environment jsdom

import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every MTG read path must carry the language predicate itself, so the count,
// the sort and the pages describe the chosen language's rows. Three paths
// share no SQL: the flat browse view, the per-source view with its card embed,
// and the search RPC (AGENTS.md, "Both read paths, or the label silently
// disappears"). A path that drops the predicate does not fail; it quietly
// shows every language under a control that says otherwise.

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
  mtgLanguage: "all", cuteOnly: false, minBuyPrice: null, minSellPrice: null, roiFloor: null, roiCeiling: null,
  sortColumn: "roi", sortAsc: false, exitPercentile: 25, page: 0, pageSize: 50,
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

function languageFilters(read: { calls: Call[] }) {
  return read.calls
    .filter((call) => call.method === "eq" && String(call.args[0]).endsWith("language"))
    .map((call) => call.args);
}

afterEach(cleanup);
beforeEach(() => {
  mock.lookup.mockReset().mockResolvedValue([]);
  mock.reads = [];
  mock.rpcs = [];
});

describe("MTG language filter on every read path", () => {
  it("filters the flat browse view's own column, on the read that is counted and paged", async () => {
    await load({ mtgLanguage: "jp" });
    const read = pageRead();
    expect(read.table).toBe("mtg_price_summaries_browser_v");
    expect(languageFilters(read)).toEqual([["language", "jp"]]);
    expect(read.calls.find((call) => call.method === "select")?.args[1]).toEqual({ count: "estimated" });
    expect(mock.rpcs).toEqual([]);
  });

  it("filters a source-filtered browse through the inner card embed", async () => {
    await load({ mtgLanguage: "en", requiredSource: "shop_a", sourceSide: "buy" });
    const read = pageRead();
    expect(read.table).toBe("mtg_price_summaries_by_source_v");
    expect(String(read.calls.find((call) => call.method === "select")?.args[0]))
      .toContain("mtg_card_definitions_v!inner(");
    expect(languageFilters(read)).toEqual([["mtg_card_definitions_v.language", "en"]]);
    expect(read.calls).toContainEqual({ method: "eq", args: ["source", "shop_a"] });
  });

  it("passes the language to the search RPC, which builds its own query", async () => {
    await load({ mtgLanguage: "jp", search: "probe card" });
    expect(mock.rpcs).toHaveLength(1);
    expect(mock.rpcs[0].name).toBe("search_mtg_price_summaries");
    expect(mock.rpcs[0].args).toMatchObject({ p_tokens: ["probe", "card"], p_language: "jp" });
  });

  it("passes it on a search by set code or card number alone, which also uses the RPC", async () => {
    await load({ mtgLanguage: "en", searchSetCode: "ABC" });
    expect(mock.rpcs[0].args).toMatchObject({ p_set_code: "ABC", p_language: "en" });
  });

  it("filters a source-filtered search, which the RPC does not model, through the embed", async () => {
    await load({ mtgLanguage: "jp", search: "probe", requiredSource: "shop_a" });
    expect(mock.rpcs).toEqual([]);
    const read = pageRead();
    expect(read.table).toBe("mtg_price_summaries_by_source_v");
    expect(languageFilters(read)).toEqual([["mtg_card_definitions_v.language", "jp"]]);
  });

  it("adds nothing for every language, and the search request is the one sent before the parameter existed", async () => {
    await load({ mtgLanguage: "all" });
    expect(languageFilters(pageRead())).toEqual([]);

    mock.reads = [];
    await load({ mtgLanguage: "all", search: "probe" });
    expect(mock.rpcs).toHaveLength(1);
    expect(mock.rpcs[0].args).not.toHaveProperty("p_language");
  });

  it("never filters a Pokemon browse by the MTG control", async () => {
    await load({ activeGame: "pokemon", mtgLanguage: "jp" });
    expect(languageFilters(pageRead())).toEqual([]);
  });
});
