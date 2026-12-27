import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MTG_PRINTED_ONLY_IN_FILTER,
  MTG_PRINTED_ONLY_IN_FILTERS,
  applyMtgPrintedOnlyInQuery,
  mtgSearchPrintedOnlyInArgs,
} from "./mtg-printed-only-in";

function recorder() {
  const calls: unknown[][] = [];
  const q = { eq: vi.fn((...args: unknown[]) => { calls.push(args); return q; }) };
  return { q, calls };
}

describe("applyMtgPrintedOnlyInQuery", () => {
  it("filters the top-level column when reading the flat browse view", () => {
    const { q, calls } = recorder();
    expect(applyMtgPrintedOnlyInQuery(q, null, "jp")).toBe(q);
    expect(calls).toEqual([["printed_only_in", "jp"]]);
  });

  it("filters through the embedded card table on a source-filtered browse", () => {
    const { q, calls } = recorder();
    applyMtgPrintedOnlyInQuery(q, "mtg_card_definitions_v", "en");
    expect(calls).toEqual([["mtg_card_definitions_v.printed_only_in", "en"]]);
  });

  it("adds no predicate for every printing", () => {
    const { q, calls } = recorder();
    expect(applyMtgPrintedOnlyInQuery(q, null, "all")).toBe(q);
    applyMtgPrintedOnlyInQuery(q, "mtg_card_definitions_v", "all");
    expect(calls).toEqual([]);
  });
});

describe("mtgSearchPrintedOnlyInArgs", () => {
  it("names the value for the search RPC", () => {
    expect(mtgSearchPrintedOnlyInArgs("jp")).toEqual({ p_printed_only_in: "jp" });
    expect(mtgSearchPrintedOnlyInArgs("en")).toEqual({ p_printed_only_in: "en" });
  });

  it("sends no key at all for every printing, so the default search is unchanged", () => {
    expect(mtgSearchPrintedOnlyInArgs("all")).toEqual({});
    expect("p_printed_only_in" in mtgSearchPrintedOnlyInArgs("all")).toBe(false);
  });
});

describe("the control's choices", () => {
  it("are every printing first, then Japan only and English only, as catalog codes", () => {
    expect(MTG_PRINTED_ONLY_IN_FILTERS).toEqual(["all", "jp", "en"]);
    expect(MTG_PRINTED_ONLY_IN_FILTERS).not.toContain("ja");
    expect(DEFAULT_MTG_PRINTED_ONLY_IN_FILTER).toBe("all");
  });
});
