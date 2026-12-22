import { describe, expect, it } from "vitest";
import {
  fetchAllSaleTripOverhead, fetchSaleTripOverhead, figureMark, overheadOf, saleFigures, saleKey, sumOverhead,
} from "./sale-trip-overhead";

type Row = { game: string; sale_id: number; overhead_alloc_usd: string };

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

// Invented figures throughout.
describe("saleFigures", () => {
  it("puts the purchase cost, the overhead share and the real profit side by side", () => {
    // $60 gross, $10 fees, $30 purchase cost: $20 after purchase cost; $15 of
    // overhead leaves $5 of real profit, 8.3% of gross.
    expect(saleFigures({ gross: 60, cogs: 30, margin: 20 }, 15)).toEqual({
      purchaseCost: 30, overheadShare: 15, realProfit: 5, realProfitPct: 8.3, overheadKnown: true,
    });
    expect(saleFigures({ gross: 0.3, cogs: 0.1, margin: 0.2 }, 0.1).realProfit).toBe(0.1);
  });

  it("leaves a sale with no overhead at its profit after purchase cost", () => {
    expect(saleFigures({ gross: 40, cogs: 10, margin: 25 }, 0)).toMatchObject({ overheadShare: 0, realProfit: 25, realProfitPct: 62.5 });
  });

  it("flags the profit as before overhead when the share is unknown, never as real", () => {
    const f = saleFigures({ gross: 40, cogs: 10, margin: 25 }, null);
    expect(f).toEqual({ purchaseCost: 10, overheadShare: null, realProfit: 25, realProfitPct: 62.5, overheadKnown: false });
    expect(figureMark(f)).toBe("*");
    expect(figureMark(saleFigures({ gross: 40, cogs: 10, margin: 25 }, 5))).toBe("");
    expect(saleFigures({ gross: 0, cogs: 0, margin: 0 }, null).realProfitPct).toBe(0);
  });

  it("can go negative, which is the point of showing it", () => {
    expect(saleFigures({ gross: 20, cogs: 15, margin: 3 }, 5).realProfit).toBe(-2);
  });
});

describe("overheadOf and sumOverhead", () => {
  const map = new Map([[saleKey("pokemon", 7), 12.5]]);
  it("reads a row, treats a missing row as no overhead, and a failed read as unknown", () => {
    expect(overheadOf(map, "pokemon", 7)).toBe(12.5);
    expect(overheadOf(map, "pokemon", 8)).toBe(0);
    expect(overheadOf(map, "mtg", 7)).toBe(0);
    expect(overheadOf(null, "pokemon", 7)).toBeNull();
  });
  it("sums a lot's overhead, and is unknown if any member is", () => {
    expect(sumOverhead([0.1, 0.2, 0])).toBe(0.3);
    expect(sumOverhead([1, null])).toBeNull();
    expect(sumOverhead([])).toBe(0);
  });
});

describe("fetching the overhead share", () => {
  const rows: Row[] = Array.from({ length: 5 }, (_, i) => ({ game: "pokemon", sale_id: i + 1, overhead_alloc_usd: `${i + 1}.25` }));
  rows.push({ game: "mtg", sale_id: 1, overhead_alloc_usd: "9.00" });

  it("pages the whole view past a row cap", async () => {
    const map = await fetchAllSaleTripOverhead(fakeClient(rows, { cap: 2 }));
    expect(map?.size).toBe(6);
    expect(map?.get("pokemon-5")).toBe(5.25);
    expect(map?.get("mtg-1")).toBe(9);
  });

  it("reads only the asked sales, per game, and never for bulk", async () => {
    const client = fakeClient(rows);
    const map = await fetchSaleTripOverhead(client, [
      { game: "pokemon", sale_id: 2 }, { game: "mtg", sale_id: 1 }, { game: "bulk", sale_id: 3 },
    ]);
    expect([...(map ?? new Map()).entries()]).toEqual([["pokemon-2", 2.25], ["mtg-1", 9]]);
    // Every read is scoped to one game (paging adds a closing empty read per game).
    expect(client.reads.every((r) => r.eq.length === 1 && r.eq[0][0] === "game")).toBe(true);
    expect(new Set(client.reads.map((r) => r.eq[0][1]))).toEqual(new Set(["pokemon", "mtg"]));
  });

  it("returns unknown when the view cannot be read", async () => {
    expect(await fetchAllSaleTripOverhead(fakeClient(rows, { fail: true }))).toBeNull();
    expect(await fetchSaleTripOverhead(fakeClient(rows, { fail: true }), [{ game: "pokemon", sale_id: 1 }])).toBeNull();
  });
});
