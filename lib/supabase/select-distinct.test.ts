import { describe, expect, it } from "vitest";
import { selectDistinct } from "./select-distinct";

// A fake table that honours not/gt/order/limit and clamps every response to
// `cap` rows, as PostgREST's max_rows does.
function fakeTable(values: (string | null)[], cap: number) {
  let requests = 0;
  const build = () => {
    let rows = values.map((source) => ({ source }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {
      not: (col: string, op: string, v: null) => {
        expect([col, op, v]).toEqual(["source", "is", null]);
        rows = rows.filter((r) => r.source !== null);
        return b;
      },
      gt: (_col: string, v: string) => {
        rows = rows.filter((r) => (r.source as string) > v);
        return b;
      },
      order: () => {
        rows = [...rows].sort((a, z) => ((a.source as string) < (z.source as string) ? -1 : 1));
        return b;
      },
      limit: (n: number) => {
        requests++;
        return Promise.resolve({ data: rows.slice(0, Math.min(n, cap)), error: null });
      },
    };
    return b;
  };
  return { build, requests: () => requests };
}

describe("selectDistinct", () => {
  it("finds a value whose rows all sort past the row cap", async () => {
    // The Pokemon source-chip bug: 1,000 rows of one source come first, and a
    // read-then-dedupe of the column never reaches the second source at all.
    const values = [...Array(1500).fill("collectr"), ...Array(10).fill("snkrdunk"), null];
    const t = fakeTable(values, 1000);
    expect(await selectDistinct(t.build, "source")).toEqual(["collectr", "snkrdunk"]);
    // One request per value plus the empty one that ends the walk.
    expect(t.requests()).toBe(3);
  });

  it("handles an empty column", async () => {
    expect(await selectDistinct(fakeTable([null], 1000).build, "source")).toEqual([]);
  });

  it("refuses a column with far more values than a chip row", async () => {
    const values = Array.from({ length: 300 }, (_, i) => `s${String(i).padStart(3, "0")}`);
    await expect(selectDistinct(fakeTable(values, 1000).build, "source")).rejects.toThrow(/more than 200 values/);
  });

  it("surfaces a query error", async () => {
    const build = () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        not: () => b,
        gt: () => b,
        order: () => b,
        limit: () => Promise.resolve({ data: null, error: { message: "boom" } }),
      };
      return b;
    };
    await expect(selectDistinct(build, "source")).rejects.toEqual({ message: "boom" });
  });
});
