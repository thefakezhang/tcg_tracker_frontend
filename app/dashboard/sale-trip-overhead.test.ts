import { describe, expect, it } from "vitest";
import {
  fetchAllSaleTripOverhead, fetchSaleTripOverhead, figureMark, loadedFigures, saleKey, shownFigures, sumTravel,
  travelOf, travelProvisional,
} from "./sale-trip-overhead";

type Row = { game: string; sale_id: number; overhead_alloc_usd: string; overhead_status: string };

// A PostgREST stand-in that honours eq/in/range and clamps every response at
// `cap` rows, the way the real server clamps at max_rows without saying so.
function fakeClient(rows: Row[], opts: { cap?: number; fail?: boolean } = {}) {
  const reads: { eq: [string, unknown][]; in: [string, unknown[]][] }[] = [];
  return {
    reads,
    from: (table: string) => {
      expect(table).toBe("sales_ledger_trip_overhead_v");
      const read = { eq: [] as [string, unknown][], in: [] as [string, unknown[]][] };
      reads.push(read);
      let start = 0;
      let end = Infinity;
      const query = {
        select: () => query,
        eq: (col: string, v: unknown) => { read.eq.push([col, v]); return query; },
        in: (col: string, v: unknown[]) => { read.in.push([col, v]); return query; },
        order: () => query,
        range: (from: number, to: number) => { start = from; end = to; return query; },
        then: (resolve: (r: unknown) => unknown) => {
          if (opts.fail) return Promise.resolve({ data: null, error: { message: "relation does not exist" } }).then(resolve);
          const hit = rows.filter((r) =>
            read.eq.every(([c, v]) => (r as Record<string, unknown>)[c] === v)
            && read.in.every(([c, v]) => v.includes((r as Record<string, unknown>)[c])));
          const page = hit.slice(start, Math.min(end + 1, start + (opts.cap ?? Infinity)));
          return Promise.resolve({ data: page, error: null }).then(resolve);
        },
      };
      return query;
    },
  };
}

describe("loadedFigures", () => {
  it("adds the travel share to COGS and takes it from the margin, in cents", () => {
    // $60 gross, $30 COGS, $20 margin after $10 fees; $15 of travel.
    expect(loadedFigures({ gross: 60, cogs: 30, margin: 20 }, 15)).toEqual({ cost: 45, margin: 5, marginPct: 8.3 });
    expect(loadedFigures({ gross: 0.3, cogs: 0.1, margin: 0.2 }, 0.1)).toEqual({ cost: 0.2, margin: 0.1, marginPct: 33.3 });
  });

  it("leaves a sale with no travel at its plain figures", () => {
    expect(loadedFigures({ gross: 40, cogs: 10, margin: 25 }, 0)).toEqual({ cost: 10, margin: 25, marginPct: 62.5 });
  });

  it("is unknown, not zero, when the travel share is unknown", () => {
    expect(loadedFigures({ gross: 40, cogs: 10, margin: 25 }, null)).toBeNull();
  });

  it("can go negative, which is the point of showing it", () => {
    expect(loadedFigures({ gross: 20, cogs: 15, margin: 3 }, 5)?.margin).toBe(-2);
  });
});

describe("shownFigures", () => {
  it("is the fully loaded figure when the travel share is known", () => {
    expect(shownFigures({ gross: 60, cogs: 30, margin: 20 }, 15)).toEqual({ cost: 45, margin: 5, marginPct: 8.3, travelKnown: true, provisional: false });
    expect(shownFigures({ gross: 60, cogs: 30, margin: 20 }, 15, true).provisional).toBe(true);
  });

  it("falls back to the figures before travel, flagged, when it is not", () => {
    expect(shownFigures({ gross: 60, cogs: 30, margin: 20 }, null)).toEqual({ cost: 30, margin: 20, marginPct: 33.3, travelKnown: false, provisional: false });
    expect(shownFigures({ gross: 0, cogs: 0, margin: 0 }, null).marginPct).toBe(0);
  });
});

describe("figureMark", () => {
  it("marks an unknown share *, a provisional one ~, and a booked one not at all", () => {
    expect(figureMark(shownFigures({ gross: 60, cogs: 30, margin: 20 }, null))).toBe("*");
    expect(figureMark(shownFigures({ gross: 60, cogs: 30, margin: 20 }, 15, true))).toBe("~");
    expect(figureMark(shownFigures({ gross: 60, cogs: 30, margin: 20 }, 15, false))).toBe("");
  });
});

describe("travelOf, travelProvisional and sumTravel", () => {
  const map = new Map([
    [saleKey("pokemon", 7), { usd: 12.5, provisional: true }],
    [saleKey("pokemon", 9), { usd: 4, provisional: false }],
    [saleKey("mtg", 9), { usd: 0, provisional: true }],
  ]);
  it("reads a row, treats a missing row as no travel, and a failed read as unknown", () => {
    expect(travelOf(map, "pokemon", 7)).toBe(12.5);
    expect(travelOf(map, "pokemon", 8)).toBe(0);
    expect(travelOf(map, "mtg", 7)).toBe(0);
    expect(travelOf(null, "pokemon", 7)).toBeNull();
  });
  it("calls a share provisional only when there is one and its pool has not frozen", () => {
    expect(travelProvisional(map, "pokemon", 7)).toBe(true);
    expect(travelProvisional(map, "pokemon", 9)).toBe(false);
    expect(travelProvisional(map, "mtg", 9)).toBe(false);
    expect(travelProvisional(map, "pokemon", 8)).toBe(false);
    expect(travelProvisional(null, "pokemon", 7)).toBe(false);
  });
  it("sums a lot's travel, and is unknown if any member is", () => {
    expect(sumTravel([0.1, 0.2, 0])).toBe(0.3);
    expect(sumTravel([1, null])).toBeNull();
    expect(sumTravel([])).toBe(0);
  });
});

describe("fetching the travel share", () => {
  const rows: Row[] = Array.from({ length: 5 }, (_, i) => ({
    game: "pokemon", sale_id: i + 1, overhead_alloc_usd: `${i + 1}.25`, overhead_status: "provisional",
  }));
  rows.push({ game: "mtg", sale_id: 1, overhead_alloc_usd: "9.00", overhead_status: "frozen" });

  it("pages the whole view past a row cap", async () => {
    const map = await fetchAllSaleTripOverhead(fakeClient(rows, { cap: 2 }));
    expect(map?.size).toBe(6);
    expect(map?.get("pokemon-5")).toEqual({ usd: 5.25, provisional: true });
    expect(map?.get("mtg-1")).toEqual({ usd: 9, provisional: false });
  });

  it("reads only the asked sales, per game, and never for bulk", async () => {
    const client = fakeClient(rows);
    const map = await fetchSaleTripOverhead(client, [
      { game: "pokemon", sale_id: 2 }, { game: "mtg", sale_id: 1 }, { game: "bulk", sale_id: 3 },
    ]);
    expect([...(map ?? new Map()).entries()]).toEqual([
      ["pokemon-2", { usd: 2.25, provisional: true }], ["mtg-1", { usd: 9, provisional: false }],
    ]);
    // Every read is scoped to one game (paging adds a closing empty read per game).
    expect(client.reads.every((r) => r.eq.length === 1 && r.eq[0][0] === "game")).toBe(true);
    expect(new Set(client.reads.map((r) => r.eq[0][1]))).toEqual(new Set(["pokemon", "mtg"]));
  });

  it("returns unknown when the view cannot be read", async () => {
    expect(await fetchAllSaleTripOverhead(fakeClient(rows, { fail: true }))).toBeNull();
    expect(await fetchSaleTripOverhead(fakeClient(rows, { fail: true }), [{ game: "pokemon", sale_id: 1 }])).toBeNull();
  });
});
