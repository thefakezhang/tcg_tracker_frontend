import { describe, expect, it } from "vitest";
import {
  bothLegs,
  fetchJapanStock,
  importSellThroughOf,
  releaseOfAll,
  soldShareOf,
  tripRelease,
  isJapanPlace,
  japanBuyersOf,
  japanBySegment,
  japanMarginOfTrip,
  japanStockOf,
  segmentKey,
  soldInJapan,
  splitLine,
  type JapanLayer,
  type JapanSale,
  type SegmentLine,
} from "./japan-stock";

// Every buyer, card and amount here is invented.

describe("which buyers are in Japan", () => {
  it("reads the country or a Japanese city out of free text, in English or Japanese", () => {
    for (const place of ["Japan", "Tokyo", "Akihabara, Tokyo (Example Bldg 2F)", "Chiyoda, TOKYO", "Osaka", "東京都千代田区", "日本", "JP"]) {
      expect(isJapanPlace(place)).toBe(true);
    }
  });

  it("does not take a US place, an empty location or a word that only contains a city", () => {
    for (const place of ["LAX", "Alabama", "Portland, OR", "", null, undefined, "Kobeville", "Tokyoite Street"]) {
      expect(isJapanPlace(place)).toBe(false);
    }
  });

  it("keeps only the customers located in Japan", () => {
    expect(japanBuyersOf([
      { customer_id: 1, location: "Tokyo" },
      { customer_id: 2, location: "Ohio" },
      { customer_id: 3, location: null },
    ])).toEqual(new Set([1]));
  });
});

describe("which sales were made in Japan", () => {
  const buyers = new Set([7]);

  it("counts a sale paid in yen, whatever the buyer", () => {
    expect(soldInJapan({ gross_usd: 50, orig_currency: "JPY", customer_id: null }, buyers)).toBe(true);
    expect(soldInJapan({ gross_usd: 50, orig_currency: "jpy", customer_id: 9 }, buyers)).toBe(true);
  });

  it("counts a sale booked in dollars to a buyer in Japan", () => {
    expect(soldInJapan({ gross_usd: "50.00", orig_currency: "USD", customer_id: 7 }, buyers)).toBe(true);
  });

  it("leaves a dollar sale to anyone else, or with no buyer, as sold for dollars", () => {
    expect(soldInJapan({ gross_usd: 50, orig_currency: "USD", customer_id: 9 }, buyers)).toBe(false);
    expect(soldInJapan({ gross_usd: 50, orig_currency: "USD", customer_id: null }, buyers)).toBe(false);
  });

  it("leaves a $0 write-off with the dollars, since nothing came back to buy stock with", () => {
    expect(soldInJapan({ gross_usd: 0, orig_currency: "JPY", customer_id: 7 }, buyers)).toBe(false);
  });
});

const sale = (over: Partial<JapanSale>): JapanSale => ({
  game: "pokemon", kind: "single", sale_id: 1, leg: "export",
  gross_usd: 100, fees_usd: 0, cogs_usd: 60, margin_usd: 40, ...over,
});
const layer = (over: Partial<JapanLayer>): JapanLayer => ({
  game: "pokemon", sale_id: 1, trip_id: 5, lot_line_id: 11, margin_usd: 40, net_usd: 100, ...over,
});

describe("summing the sales made in Japan", () => {
  it("sums by leg, and per trip by each layer's trip", () => {
    const stock = japanStockOf(
      [
        sale({ sale_id: 1, margin_usd: 40, gross_usd: 100, fees_usd: 5 }),
        sale({ sale_id: 2, leg: "import", margin_usd: -3, gross_usd: 20 }),
        sale({ game: "mtg", sale_id: 1, margin_usd: 10, gross_usd: 30 }),
      ],
      [
        // Sale 1 drew from two trips' lots.
        layer({ sale_id: 1, trip_id: 5, margin_usd: 25 }),
        layer({ sale_id: 1, trip_id: 6, margin_usd: 15 }),
        layer({ sale_id: 2, trip_id: 6, margin_usd: -3 }),
        layer({ game: "mtg", sale_id: 1, trip_id: null, margin_usd: 10 }),
        // A layer of a sale not made in Japan is ignored.
        layer({ sale_id: 99, trip_id: 5, margin_usd: 1000 }),
      ],
    );
    expect(stock.margin).toEqual({ import: -3, export: 50 });
    expect(stock.net).toEqual({ import: 20, export: 125 });
    expect(japanMarginOfTrip(stock, 5)).toEqual({ import: 0, export: 25 });
    expect(japanMarginOfTrip(stock, 6)).toEqual({ import: -3, export: 15 });
    expect(japanMarginOfTrip(stock, 8)).toEqual({ import: 0, export: 0 });
    expect(stock.marginByTrip.get(null)).toEqual({ import: 0, export: 10 });
    expect(bothLegs(stock.margin)).toBe(47);
    expect(stock.keys).toEqual(new Set(["pokemon-1", "pokemon-2", "mtg-1"]));
  });
});

describe("splitting a lot line's sold copies", () => {
  const line = {
    game: "pokemon",
    quantity: 4,
    trip_overhead_alloc_usd: 8,
    shipment_overhead_alloc_usd: 0,
    // 3 copies sold: 2 in Japan (sale 1), 1 for dollars (sale 2); $6 of the
    // $8 share is on the sold copies, so profit is 30 + 20 - 6.
    net_proceeds_usd: 130,
    profit_usd: 44,
    sale_activity: [
      { sale_id: 1, quantity: 2, gross_usd: 90, expenses_usd: 0, cogs_usd: 60, profit_usd: 30 },
      { sale_id: 2, quantity: 1, gross_usd: 45, expenses_usd: 5, cogs_usd: 20, profit_usd: 20 },
    ],
  };

  it("gives the copies sold in Japan their margin less their part of the overhead share", () => {
    expect(splitLine(line, new Set(["pokemon-1"]))).toEqual({
      japanQty: 2, japanNet: 90, japanCost: 64, japanProfit: 26, dollarNet: 40, dollarProfit: 18,
    });
  });

  it("leaves a line with no sale in Japan wholly sold for dollars", () => {
    expect(splitLine(line, new Set(["mtg-1"]))).toEqual({
      japanQty: 0, japanNet: 0, japanCost: 0, japanProfit: 0, dollarNet: 130, dollarProfit: 44,
    });
  });

  it("files the copies sold in Japan under the segment row business_segment_economics_v has", () => {
    const lines: SegmentLine[] = [
      { ...line, line_key: "pokemon:11", trip_id: 5, leg: "export", item_type: "single", psa_grade: 10 },
      { ...line, line_key: "pokemon:12", trip_id: 5, leg: "export", item_type: "single", psa_grade: 10 },
      { ...line, line_key: "pokemon:13", trip_id: 5, leg: "export", item_type: "single", psa_grade: null },
    ];
    const bySegment = japanBySegment(lines, new Set(["pokemon-1"]));
    const slab = bySegment.get(segmentKey({ trip_id: 5, leg: "export", game: "pokemon", segment: "slab" }));
    expect(slab?.japanProfit).toBe(52);
    expect(slab?.japanQty).toBe(4);
    expect(bySegment.get(segmentKey({ trip_id: 5, leg: "export", game: "pokemon", segment: "raw single" }))?.japanProfit).toBe(26);
  });
});

describe("reading the sales made in Japan", () => {
  // A transport that honours nothing but paging, like the browser fixtures:
  // the rule is applied again to whatever comes back.
  function client(tables: Record<string, Record<string, unknown>[]>) {
    return {
      from: (table: string) => {
        let start = 0;
        let end = Infinity;
        const q = {
          select: () => q, eq: () => q, gt: () => q, or: () => q, in: () => q, order: () => q,
          range: (from: number, to: number) => { start = from; end = to; return q; },
          then: (resolve: (r: unknown) => unknown) =>
            Promise.resolve({ data: (tables[table] ?? []).slice(start, end + 1), error: null }).then(resolve),
        };
        return q;
      },
    };
  }

  it("finds the yen sales and the dollar sales to buyers in Japan, and files them by trip", async () => {
    const ledger = (over: Record<string, unknown>) => ({
      game: "pokemon", kind: "single", sale_id: 1, leg: "export", gross_usd: 100, fees_usd: 0, cogs_usd: 60,
      margin_usd: 40, orig_currency: "JPY", customer_id: null, is_reverted: false, ...over,
    });
    const stock = await fetchJapanStock(client({
      customers: [{ customer_id: 7, location: "Tokyo" }, { customer_id: 8, location: "Texas" }],
      sales_ledger_v: [
        ledger({ sale_id: 1 }),
        ledger({ sale_id: 2, orig_currency: "USD", customer_id: 7, margin_usd: 12 }),
        ledger({ sale_id: 3, orig_currency: "USD", customer_id: 8, margin_usd: 500 }), // eBay-style, for dollars
        ledger({ sale_id: 4, is_reverted: true, margin_usd: 900 }), // reverted
        ledger({ sale_id: 5, gross_usd: 0, margin_usd: -30 }), // written off
      ],
      pokemon_sale_layers: [
        { sale_layer_id: 1, sale_id: 1, trip_id: 5, lot_line_id: 11, margin_usd: 40, gross_alloc_usd: 100, fees_alloc_usd: 0 },
        { sale_layer_id: 2, sale_id: 2, trip_id: 5, lot_line_id: 12, margin_usd: 12, gross_alloc_usd: 100, fees_alloc_usd: 0 },
        { sale_layer_id: 3, sale_id: 3, trip_id: 5, lot_line_id: 13, margin_usd: 500, gross_alloc_usd: 100, fees_alloc_usd: 0 },
      ],
    }));
    expect(stock.keys).toEqual(new Set(["pokemon-1", "pokemon-2"]));
    expect(japanMarginOfTrip(stock, 5)).toEqual({ import: 0, export: 52 });
  });
});

describe("releasing the margin sold in Japan as the Japanese stock sells", () => {
  const importLine = (over: Record<string, unknown>) => ({
    game: "pokemon", trip_id: 5, leg: "import", landed_cost_usd: 110, trip_overhead_alloc_usd: 10, shipment_overhead_alloc_usd: 0,
    sale_activity: [] as { sale_id: number; gross_usd: number; cogs_usd: number }[], ...over,
  });

  it("splits the import copies at purchase cost into sold for dollars and gone without dollars", () => {
    const byTrip = importSellThroughOf([
      // $100 of purchase cost (the $10 overhead share is not purchase cost).
      importLine({ sale_activity: [
        { sale_id: 21, gross_usd: 80, cogs_usd: 25 }, // for dollars
        { sale_id: 22, gross_usd: 0, cogs_usd: 25 }, // written off
        { sale_id: 23, gross_usd: 60, cogs_usd: 25 }, // sold in Japan
        { sale_id: 24, gross_usd: 70, cogs_usd: 25 }, // for dollars, then reverted:
        { sale_id: 25, gross_usd: -70, cogs_usd: -25 }, // its reversal cancels it
      ] }),
      importLine({ landed_cost_usd: 300, trip_overhead_alloc_usd: 0, sale_activity: [{ sale_id: 26, gross_usd: 90, cogs_usd: 75 }] }),
      // Another trip, an export line and a line on no trip are kept apart.
      importLine({ trip_id: 6, landed_cost_usd: 40, trip_overhead_alloc_usd: 0 }),
      importLine({ leg: "export", sale_activity: [{ sale_id: 27, gross_usd: 90, cogs_usd: 90 }] }),
      importLine({ trip_id: null }),
    ], new Set(["pokemon-23"]));
    expect(byTrip.get(5)).toEqual({ boughtCost: 400, soldForDollarsCost: 100, goneWithoutDollarsCost: 50 });
    expect(byTrip.get(6)).toEqual({ boughtCost: 40, soldForDollarsCost: 0, goneWithoutDollarsCost: 0 });
    expect(byTrip.size).toBe(2);
  });

  it("measures the share sold against the stock that could still sell for dollars", () => {
    expect(soldShareOf({ boughtCost: 400, soldForDollarsCost: 100, goneWithoutDollarsCost: 0 })).toBe(0.25);
    // $200 written off or sold in Japan: $100 of the $200 left has sold.
    expect(soldShareOf({ boughtCost: 400, soldForDollarsCost: 100, goneWithoutDollarsCost: 200 })).toBe(0.5);
    // All of it gone, some without dollars: 100%.
    expect(soldShareOf({ boughtCost: 400, soldForDollarsCost: 300, goneWithoutDollarsCost: 100 })).toBe(1);
    expect(soldShareOf({ boughtCost: 100, soldForDollarsCost: 0, goneWithoutDollarsCost: 100 })).toBe(1);
    // Rounding never takes it past all of it.
    expect(soldShareOf({ boughtCost: 100, soldForDollarsCost: 100.01, goneWithoutDollarsCost: 0 })).toBe(1);
    expect(soldShareOf(undefined)).toBeNull();
    expect(soldShareOf({ boughtCost: 0, soldForDollarsCost: 0, goneWithoutDollarsCost: 0 })).toBeNull();
  });

  it("releases the trip's margin sold in Japan by the share sold, a loss at once, and keeps the rest in stock", () => {
    const stock = japanStockOf(
      [
        sale({ sale_id: 1, margin_usd: 80 }), sale({ sale_id: 2, leg: "import", margin_usd: -4 }),
        sale({ sale_id: 3, margin_usd: 10 }), sale({ sale_id: 4, margin_usd: -9 }),
      ],
      [
        layer({ sale_id: 1, trip_id: 5, margin_usd: 80 }), layer({ sale_id: 2, trip_id: 5, margin_usd: -4 }),
        layer({ sale_id: 3, trip_id: null, margin_usd: 10 }), layer({ sale_id: 4, trip_id: 7, margin_usd: -9 }),
      ],
    );
    const sellThrough = new Map([
      [5, { boughtCost: 400, soldForDollarsCost: 100, goneWithoutDollarsCost: 0 }],
      [7, { boughtCost: 400, soldForDollarsCost: 100, goneWithoutDollarsCost: 0 }],
    ]);
    expect(tripRelease(stock, sellThrough, 5)).toEqual({ japanMargin: 76, soldShare: 0.25, released: 19, inStock: 57 });
    // A trip with no import stock bought releases nothing.
    expect(tripRelease(stock, new Map(), 5)).toEqual({ japanMargin: 76, soldShare: null, released: 0, inStock: 76 });
    // A loss is released at once, whatever has sold.
    expect(tripRelease(stock, sellThrough, 7)).toEqual({ japanMargin: -9, soldShare: 0.25, released: -9, inStock: 0 });
    // All trips: the $10 on no trip has no stock to release it.
    expect(releaseOfAll(stock, sellThrough)).toEqual({ released: 10, inStock: 67 });
  });

  it("releases a loss sold in Japan on no trip at once", () => {
    const stock = japanStockOf([sale({ sale_id: 3, margin_usd: -27 })], [layer({ sale_id: 3, trip_id: null, margin_usd: -27 })]);
    expect(releaseOfAll(stock, new Map())).toEqual({ released: -27, inStock: 0 });
  });
});
