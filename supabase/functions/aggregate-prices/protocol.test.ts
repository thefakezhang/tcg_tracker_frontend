import { describe, expect, it } from "vitest";
import {
  PARTS,
  describeUnfinishedParts,
  parseRequestBody,
  readRebuildOutcome,
  type RebuildOutcome,
} from "./protocol";

describe("parseRequestBody", () => {
  it("reads an empty body and {} as every part, so the existing cron jobs keep working", () => {
    expect(parseRequestBody("")).toEqual({ ok: true, parts: ["pokemon", "mtg", "pokemon_sealed"] });
    expect(parseRequestBody("  \n")).toEqual({ ok: true, parts: [...PARTS] });
    expect(parseRequestBody("{}")).toEqual({ ok: true, parts: [...PARTS] });
  });

  it("runs the named parts in the fixed order, once each, whatever order they were named in", () => {
    expect(parseRequestBody('{"games": ["mtg"]}')).toEqual({ ok: true, parts: ["mtg"] });
    expect(parseRequestBody('{"games": ["pokemon_sealed", "pokemon"]}')).toEqual({
      ok: true,
      parts: ["pokemon", "pokemon_sealed"],
    });
    expect(parseRequestBody('{"games": ["mtg", "mtg"]}')).toEqual({ ok: true, parts: ["mtg"] });
  });

  it("refuses a misspelt key rather than reading it as every part", () => {
    const parsed = parseRequestBody('{"game": ["mtg"]}');
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.error).toMatch(/unknown field "game"/);
  });

  it("refuses an unknown part", () => {
    const parsed = parseRequestBody('{"games": ["magic"]}');
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.error).toMatch(/unknown game "magic"/);
  });

  it.each([
    ["not JSON", "games=mtg", /not JSON/],
    ["an array", '["mtg"]', /not a JSON object/],
    ["null", "null", /not a JSON object/],
    ["a string", '"mtg"', /not a JSON object/],
    ["an empty list", '{"games": []}', /non-empty array/],
    ["a list that is a string", '{"games": "mtg"}', /non-empty array/],
    ["a part that is not a string", '{"games": [1]}', /unknown game 1/],
  ])("refuses %s", (_label, body, message) => {
    const parsed = parseRequestBody(body);
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.error).toMatch(message);
  });
});

describe("readRebuildOutcome", () => {
  const done: RebuildOutcome = {
    event: "done",
    success: false,
    seconds: 3.2,
    parts: [
      { part: "pokemon", status: "ok", seconds: 1, rows: { summaries: 2, by_source: 3 } },
      { part: "mtg", status: "failed", seconds: 2, error: "boom" },
      { part: "pokemon_sealed", status: "busy", seconds: 0.2 },
    ],
  };

  it("finds the final line among steps, parts and keep-alive blank lines", () => {
    const body = [
      JSON.stringify({ event: "start", parts: ["pokemon"] }),
      "",
      JSON.stringify({ event: "step", part: "pokemon", step: "summaries tier 1", rows: 2, seconds: 1 }),
      JSON.stringify(done),
      "",
    ].join("\n");
    expect(readRebuildOutcome(body)).toEqual(done);
  });

  it("returns null for a stream that ended before the work did, torn last line included", () => {
    const body = JSON.stringify({ event: "start", parts: ["mtg"] }) + "\n" + '{"event":"ste';
    expect(readRebuildOutcome(body)).toBeNull();
    expect(readRebuildOutcome("")).toBeNull();
  });

  it("names each part that did not rebuild and why", () => {
    expect(describeUnfinishedParts(done)).toBe("mtg: boom; pokemon_sealed: already being rebuilt by another run");
  });
});
