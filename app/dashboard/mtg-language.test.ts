import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MTG_LANGUAGE_FILTER,
  MTG_LANGUAGE_FILTERS,
  applyMtgLanguageQuery,
  mtgSearchLanguageArgs,
} from "./mtg-language";

function recorder() {
  const calls: unknown[][] = [];
  const q = { eq: vi.fn((...args: unknown[]) => { calls.push(args); return q; }) };
  return { q, calls };
}

describe("applyMtgLanguageQuery", () => {
  it("filters the top-level column when reading the flat browse view", () => {
    const { q, calls } = recorder();
    expect(applyMtgLanguageQuery(q, null, "jp")).toBe(q);
    expect(calls).toEqual([["language", "jp"]]);
  });

  it("filters through the embedded card table on a source-filtered browse", () => {
    const { q, calls } = recorder();
    applyMtgLanguageQuery(q, "mtg_card_definitions_v", "en");
    expect(calls).toEqual([["mtg_card_definitions_v.language", "en"]]);
  });

  it("adds no predicate for every language", () => {
    const { q, calls } = recorder();
    expect(applyMtgLanguageQuery(q, null, "all")).toBe(q);
    applyMtgLanguageQuery(q, "mtg_card_definitions_v", "all");
    expect(calls).toEqual([]);
  });
});

describe("mtgSearchLanguageArgs", () => {
  it("names the language for the search RPC", () => {
    expect(mtgSearchLanguageArgs("jp")).toEqual({ p_language: "jp" });
    expect(mtgSearchLanguageArgs("en")).toEqual({ p_language: "en" });
  });

  it("sends no key at all for every language, so the default search is unchanged", () => {
    expect(mtgSearchLanguageArgs("all")).toEqual({});
    expect("p_language" in mtgSearchLanguageArgs("all")).toBe(false);
  });
});

describe("the control's choices", () => {
  it("are every language first, then the catalog codes, never the UI locale", () => {
    expect(MTG_LANGUAGE_FILTERS).toEqual(["all", "en", "jp"]);
    expect(MTG_LANGUAGE_FILTERS).not.toContain("ja");
    expect(DEFAULT_MTG_LANGUAGE_FILTER).toBe("all");
  });
});
