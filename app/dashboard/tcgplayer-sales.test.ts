import { describe, expect, it } from "vitest";
import { isoDaysBefore, summarizeTcgSales, type TcgSaleRow } from "./tcgplayer-sales";

const asOf = new Date(2026, 11, 15, 18, 0); // 2026-12-15, local
const row = (condition_code: string, bucket_date: string, qty: number, low: number, high = low, txn: number | null = qty): TcgSaleRow => ({
  condition_code,
  bucket_date,
  quantity_sold: qty,
  transaction_count: txn,
  low_sale_price: String(low),
  high_sale_price: String(high),
});

// Slowbro, Vending Series 3 (card 816565) as stored on 2026-12-15.
const slowbro: TcgSaleRow[] = [
  row("NM", "2026-12-10", 1, 49.99),
  row("MP", "2026-12-04", 1, 32.9),
  row("MP", "2026-11-10", 1, 35.99),
  row("DAMAGED", "2026-11-08", 1, 20.29),
  row("LP", "2026-11-02", 1, 41.99),
  row("LP", "2026-10-27", 1, 41.99),
  row("HP", "2026-10-09", 1, 30),
  row("MP", "2026-10-08", 1, 31.2),
  row("LP", "2026-10-03", 1, 41.9),
  row("MP", "2026-10-02", 2, 34.59, 35),
  row("NM", "2026-10-02", 1, 47.99),
  row("HP", "2026-09-30", 1, 30),
  row("NM", "2026-09-23", 3, 42.89, 44.32),
];

describe("summarizeTcgSales", () => {
  it("summarizes each condition, NM first, and marks those under 3 sales in 60 days thin", () => {
    const { conditions } = summarizeTcgSales(slowbro, asOf);
    expect(conditions.map((c) => [c.condition, c.sales60d, c.thin])).toEqual([
      ["NM", 1, true],
      ["LP", 2, true],
      ["MP", 2, true],
      ["HP", 0, true],
      ["DAMAGED", 1, true],
    ]);
    const nm = conditions[0];
    expect(nm.last).toMatchObject({ date: "2026-12-10", low: 49.99 });
    expect([nm.low, nm.high]).toEqual([42.89, 49.99]);
  });

  it("lists sale buckets newest first, NM before played on the same day", () => {
    const { buckets } = summarizeTcgSales(slowbro, asOf);
    expect(buckets[0]).toMatchObject({ condition: "NM", date: "2026-12-10" });
    const oct2 = buckets.filter((b) => b.date === "2026-10-02").map((b) => b.condition);
    expect(oct2).toEqual(["NM", "MP"]);
  });

  it("counts transactions, not copies, toward the bar, and falls back to copies when unknown", () => {
    const { conditions } = summarizeTcgSales(
      [row("NM", "2026-12-01", 4, 10, 12, 1), row("NM", "2026-11-20", 2, 11, 11, null)],
      asOf,
    );
    expect(conditions[0].sales60d).toBe(3);
    expect(conditions[0].thin).toBe(false);
  });

  it("leaves out buckets older than the window and buckets with no sale", () => {
    const { buckets, conditions } = summarizeTcgSales(
      [row("NM", "2026-09-10", 1, 40), row("LP", "2026-12-01", 0, 0), row("MP", "2026-12-01", 1, 0)],
      asOf,
    );
    expect(buckets).toEqual([]);
    expect(conditions).toEqual([]);
  });

  it("counts a sale exactly 60 days back toward the bar", () => {
    expect(isoDaysBefore(asOf, 60)).toBe("2026-10-16");
    const { conditions } = summarizeTcgSales([row("LP", "2026-10-16", 1, 5), row("LP", "2026-10-15", 1, 5)], asOf);
    expect(conditions[0].sales60d).toBe(1);
  });
});
