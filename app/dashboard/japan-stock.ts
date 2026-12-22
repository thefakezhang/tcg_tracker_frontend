// Which sales came back as dollars, and which sit in Japanese stock
// (backend issue #3473, docs/real_profit.md "Sold for dollars").
//
// The business buys cards in Japan and sells them in the US (the import leg),
// and buys cards in the US to sell in Japan (the export leg). The yen from a
// sale made in Japan is spent there at once on Japanese cards, so its margin
// does not come back as cash: it sits in the cost of the Japanese stock until
// those cards sell in the US. So a trip's margin sold in Japan is released
// into its real profit only as its import stock sells for dollars, pro rata
// by purchase cost (tripRelease); the rest is shown as still in Japanese
// stock. A loss sold in Japan is released at once. Totals over a set of sales
// or lines count sales made for dollars only, and say so.
//
// The rule, per sale (sales_ledger_v):
// - made in Japan: something came back (gross_usd > 0), and it was paid in yen
//   (orig_currency JPY) or sold to a buyer in Japan (the customer's location
//   names Japan or a Japanese city). The buyer test catches a sale to a
//   buyer in Japan that was booked in dollars.
// - sold for dollars: everything else, including a $0 write-off, whose cost is
//   a dollar loss because nothing came back to buy stock with.
// The leg is not part of the rule: an import-leg card sold back to a shop in
// Japan for yen sits in Japanese stock too, and an export-leg card sold on eBay
// is sold for dollars.
//
// Nothing here changes the books: COGS, the general ledger and every statement
// are untouched. This only decides which line a margin is shown on.

import { selectAll, selectAllByIds } from "@/lib/supabase/select-all";
import { saleKey } from "./sale-trip-overhead";

export type Leg = "import" | "export";
export type LegAmounts = { import: number; export: number };

const cents = (n: number) => Math.round(n * 100) / 100;
const zero = (): LegAmounts => ({ import: 0, export: 0 });

/** The sum of both legs, to the cent. */
export const bothLegs = (amounts: LegAmounts) => cents(amounts.import + amounts.export);

// A location in Japan: the country, a city or district a buyer is in, in
// English or Japanese. customers.location is free text ("Tokyo", "Chiyoda,
// Tokyo (Example Bldg 3F)", "Japan"), so a Japanese buyer needs a location
// for a dollar-booked sale to them to count as made in Japan.
const JAPAN_PLACE = new RegExp(
  [
    "\\b(?:japan|jp|tokyo|osaka|kyoto|yokohama|nagoya|fukuoka|sapporo|kobe|sendai|akihabara|ikebukuro|nakano|shinjuku|shibuya)\\b",
    "日本|東京|大阪|京都|横浜|名古屋|福岡|札幌|神戸|仙台|秋葉原|池袋|中野|新宿|渋谷",
  ].join("|"),
  "i",
);

/** True when a customer's location is in Japan. */
export function isJapanPlace(location: string | null | undefined): boolean {
  return !!location && JAPAN_PLACE.test(location);
}

/** The customers located in Japan. */
export function japanBuyersOf(customers: ReadonlyArray<{ customer_id: number; location?: string | null }>): Set<number> {
  return new Set(customers.filter((c) => isJapanPlace(c.location)).map((c) => Number(c.customer_id)));
}

export type ClassifiedSale = {
  gross_usd: number | string;
  orig_currency: string | null;
  customer_id: number | null;
};

/** True when the sale was made in Japan: its yen bought Japanese stock. */
export function soldInJapan(sale: ClassifiedSale, japanBuyers: ReadonlySet<number>): boolean {
  if (!(Number(sale.gross_usd) > 0)) return false; // a write-off: nothing came back
  if ((sale.orig_currency ?? "").toUpperCase() === "JPY") return true;
  return sale.customer_id != null && japanBuyers.has(Number(sale.customer_id));
}

// A structural client, so this module does not pin the Supabase SDK generics.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = { from: (table: string) => any };

/** Every customer located in Japan. Throws when the read fails. */
export async function fetchJapanBuyers(supabase: Client): Promise<Set<number>> {
  const rows = await selectAll<{ customer_id: number; location: string | null }>(
    () => supabase.from("customers").select("customer_id, location"),
    ["customer_id"],
  );
  return japanBuyersOf(rows);
}

/** A sale made in Japan, as sales_ledger_v has it. */
export interface JapanSale {
  game: string;
  kind: string;
  sale_id: number;
  leg: Leg;
  gross_usd: number;
  fees_usd: number;
  cogs_usd: number;
  margin_usd: number;
}

type LedgerRow = {
  game: string; kind: string; sale_id: number; leg: Leg | null;
  gross_usd: number | string; fees_usd: number | string | null; cogs_usd: number | string; margin_usd: number | string;
  orig_currency: string | null; customer_id: number | null; is_reverted: boolean;
};

/**
 * Every sale made in Japan that was not reverted. The query narrows to yen
 * sales and sales to the given buyers; the rule is applied again to what comes
 * back, so it is the one place that decides.
 */
export async function fetchJapanSales(supabase: Client, japanBuyers: ReadonlySet<number>): Promise<JapanSale[]> {
  const buyers = [...japanBuyers].sort((a, b) => a - b);
  const anyOf = buyers.length > 0
    ? `orig_currency.eq.JPY,customer_id.in.(${buyers.join(",")})`
    : "orig_currency.eq.JPY";
  const rows = await selectAll<LedgerRow>(
    () => supabase.from("sales_ledger_v")
      .select("game, kind, sale_id, leg, gross_usd, fees_usd, cogs_usd, margin_usd, orig_currency, customer_id, is_reverted")
      .eq("is_reverted", false)
      .gt("gross_usd", 0)
      .or(anyOf),
    ["game", "sale_id"],
  );
  return rows
    .filter((r) => !r.is_reverted && soldInJapan(r, japanBuyers))
    .map((r) => ({
      game: r.game,
      kind: r.kind,
      sale_id: Number(r.sale_id),
      leg: r.leg === "export" ? "export" : "import",
      gross_usd: Number(r.gross_usd),
      fees_usd: Number(r.fees_usd ?? 0),
      cogs_usd: Number(r.cogs_usd),
      margin_usd: Number(r.margin_usd),
    }));
}

/** The keys (saleKey) of every sale made in Japan. Throws when a read fails. */
export async function fetchJapanSaleKeys(supabase: Client): Promise<Set<string>> {
  const sales = await fetchJapanSales(supabase, await fetchJapanBuyers(supabase));
  return new Set(sales.map((s) => saleKey(s.game, s.sale_id)));
}

/** One cost layer of a sale made in Japan: the trip its copies were bought on. */
export interface JapanLayer {
  game: string;
  sale_id: number;
  trip_id: number | null;
  /** The lot line it drew from; null for a bulk sale. */
  lot_line_id: number | null;
  margin_usd: number;
  /** Gross less selling fees. */
  net_usd: number;
}

const LAYER_TABLES: Record<string, string> = {
  pokemon: "pokemon_sale_layers",
  mtg: "mtg_sale_layers",
  pokemon_sealed: "pokemon_sealed_sale_layers",
};

type LayerRow = {
  sale_layer_id: number; sale_id: number; trip_id: number | null; lot_line_id: number;
  margin_usd: number | string; gross_alloc_usd: number | string; fees_alloc_usd: number | string | null;
};
type BulkRow = { sale_id: number; trip_id: number | null; margin_usd: number | string; gross_usd: number | string; fees_usd: number | string | null };

/**
 * The cost layers of the given sales, each with the trip of the lot it drew
 * from, which is how the trip P&L files a sale (get_trip_pnl). A bulk sale
 * relieves no lot line; its trip is on the sale.
 */
export async function fetchJapanLayers(supabase: Client, sales: ReadonlyArray<JapanSale>): Promise<JapanLayer[]> {
  const byGame = new Map<string, number[]>();
  for (const s of sales) {
    const ids = byGame.get(s.game);
    if (ids) ids.push(s.sale_id); else byGame.set(s.game, [s.sale_id]);
  }
  const parts = await Promise.all([...byGame].map(async ([game, ids]): Promise<JapanLayer[]> => {
    const wanted = new Set(ids);
    if (game === "bulk") {
      const rows = await selectAllByIds<BulkRow>(
        ids, ["sale_id"], (chunk) => supabase.from("bulk_sales").select("sale_id, trip_id, margin_usd, gross_usd, fees_usd").in("sale_id", chunk),
      );
      return rows.filter((r) => wanted.has(Number(r.sale_id))).map((r) => ({
        game, sale_id: Number(r.sale_id), trip_id: r.trip_id == null ? null : Number(r.trip_id), lot_line_id: null,
        margin_usd: Number(r.margin_usd), net_usd: cents(Number(r.gross_usd) - Number(r.fees_usd ?? 0)),
      }));
    }
    const table = LAYER_TABLES[game];
    if (!table) throw new Error(`no sale layers for game ${game}`);
    const rows = await selectAllByIds<LayerRow>(
      ids, ["sale_layer_id"], (chunk) => supabase.from(table)
        .select("sale_layer_id, sale_id, trip_id, lot_line_id, margin_usd, gross_alloc_usd, fees_alloc_usd").in("sale_id", chunk),
    );
    return rows.filter((r) => wanted.has(Number(r.sale_id))).map((r) => ({
      game, sale_id: Number(r.sale_id), trip_id: r.trip_id == null ? null : Number(r.trip_id),
      lot_line_id: Number(r.lot_line_id),
      margin_usd: Number(r.margin_usd), net_usd: cents(Number(r.gross_alloc_usd) - Number(r.fees_alloc_usd ?? 0)),
    }));
  }));
  return parts.flat();
}

/** The sales made in Japan, summed. Every amount is in dollars. */
export interface JapanStock {
  /** Each sale's key (saleKey: game and sale_id). */
  keys: ReadonlySet<string>;
  /** Their margin after purchase cost, by leg. */
  margin: LegAmounts;
  /** Their net proceeds (gross less selling fees), by leg. */
  net: LegAmounts;
  /** Their margin after purchase cost per trip of the lots sold from (null: no trip), by leg. */
  marginByTrip: ReadonlyMap<number | null, LegAmounts>;
  /** The cost layers behind them. */
  layers: ReadonlyArray<JapanLayer>;
}

/** Sums the sales made in Japan, per leg and per trip. */
export function japanStockOf(sales: ReadonlyArray<JapanSale>, layers: ReadonlyArray<JapanLayer>): JapanStock {
  const legOf = new Map(sales.map((s) => [saleKey(s.game, s.sale_id), s.leg]));
  const margin = zero();
  const net = zero();
  for (const s of sales) {
    margin[s.leg] = cents(margin[s.leg] + s.margin_usd);
    net[s.leg] = cents(net[s.leg] + s.gross_usd - s.fees_usd);
  }
  const marginByTrip = new Map<number | null, LegAmounts>();
  for (const layer of layers) {
    const leg = legOf.get(saleKey(layer.game, layer.sale_id));
    if (!leg) continue;
    const trip = marginByTrip.get(layer.trip_id) ?? zero();
    trip[leg] = cents(trip[leg] + layer.margin_usd);
    marginByTrip.set(layer.trip_id, trip);
  }
  return { keys: new Set(legOf.keys()), margin, net, marginByTrip, layers };
}

/** A trip's sales made in Japan; zero for a trip with none. */
export function japanMarginOfTrip(stock: JapanStock, tripId: number): LegAmounts {
  return stock.marginByTrip.get(tripId) ?? zero();
}

/** Everything above, read from the database. Throws when any read fails. */
export async function fetchJapanStock(supabase: Client): Promise<JapanStock> {
  const buyers = await fetchJapanBuyers(supabase);
  const sales = await fetchJapanSales(supabase, buyers);
  const layers = await fetchJapanLayers(supabase, sales);
  return japanStockOf(sales, layers);
}

/** A lot line's sale activity, as inventory_economics_v has it. */
export interface LineSaleActivity {
  sale_id: number;
  quantity: number;
  gross_usd: number;
  expenses_usd: number;
  cogs_usd: number;
  profit_usd: number;
}

export interface LineForSplit {
  game: string;
  quantity: number;
  trip_overhead_alloc_usd?: number | null;
  shipment_overhead_alloc_usd?: number | null;
  net_proceeds_usd: number;
  profit_usd: number;
  sale_activity?: ReadonlyArray<LineSaleActivity> | null;
}

export interface LineSplit {
  /** Copies sold in Japan. */
  japanQty: number;
  /** Their net proceeds. */
  japanNet: number;
  /** Their purchase cost and overhead share. */
  japanCost: number;
  /** Their margin after purchase cost and overhead share: sold in Japan. */
  japanProfit: number;
  /** The rest of the line's net proceeds: sold for dollars. */
  dollarNet: number;
  /** The rest of the line's real profit: sold for dollars. */
  dollarProfit: number;
}

/**
 * Splits a lot line's sold copies into those sold in Japan and those sold for
 * dollars. inventory_economics_v.profit_usd is the line's margin less the
 * overhead share of every copy sold; the copies sold in Japan take their part
 * of that share by quantity, rounded the way the view rounds it.
 */
export function splitLine(row: LineForSplit, japanKeys: ReadonlySet<string>): LineSplit {
  let japanQty = 0;
  let japanMargin = 0;
  let japanNet = 0;
  let japanCogs = 0;
  for (const a of row.sale_activity ?? []) {
    if (!japanKeys.has(saleKey(row.game, Number(a.sale_id)))) continue;
    japanQty += Number(a.quantity);
    japanMargin += Number(a.profit_usd);
    japanNet += Number(a.gross_usd) - Number(a.expenses_usd);
    japanCogs += Number(a.cogs_usd);
  }
  const overhead = Number(row.trip_overhead_alloc_usd ?? 0) + Number(row.shipment_overhead_alloc_usd ?? 0);
  const quantity = Number(row.quantity);
  const japanOverhead = quantity > 0 ? cents((overhead * japanQty) / quantity) : 0;
  const japanProfit = cents(japanMargin - japanOverhead);
  return {
    japanQty,
    japanNet: cents(japanNet),
    japanCost: cents(japanCogs + japanOverhead),
    japanProfit,
    dollarNet: cents(Number(row.net_proceeds_usd) - japanNet),
    dollarProfit: cents(Number(row.profit_usd) - japanProfit),
  };
}

/** A lot line as Business Health's segment table groups it. */
export interface SegmentLine extends LineForSplit {
  line_key: string;
  trip_id: number | null;
  leg: Leg;
  item_type: string;
  psa_grade: number | null;
}

/** The segment business_segment_economics_v files a line under. */
export function segmentOf(line: { item_type: string; psa_grade: number | null }): string {
  if (line.item_type === "sealed") return "sealed";
  return Number(line.psa_grade) > 0 ? "slab" : "raw single";
}

/** One row of business_segment_economics_v: trip, leg, game and segment. */
export function segmentKey(row: { trip_id: number | null; leg: string; game: string; segment: string }): string {
  return `${row.trip_id ?? ""}|${row.leg}|${row.game}|${row.segment}`;
}

const LINE_COLUMNS =
  "line_key, game, lot_line_id, trip_id, leg, item_type, psa_grade, quantity, trip_overhead_alloc_usd, shipment_overhead_alloc_usd, net_proceeds_usd, profit_usd, sale_activity";

/** The lot lines the given layers drew from, as inventory_economics_v has them. */
export async function fetchJapanLines(supabase: Client, layers: ReadonlyArray<JapanLayer>): Promise<SegmentLine[]> {
  const byGame = new Map<string, number[]>();
  for (const layer of layers) {
    if (layer.lot_line_id == null) continue;
    const ids = byGame.get(layer.game);
    if (ids) ids.push(layer.lot_line_id); else byGame.set(layer.game, [layer.lot_line_id]);
  }
  const parts = await Promise.all([...byGame].map(async ([game, ids]) => {
    const wanted = new Set(ids);
    const rows = await selectAllByIds<SegmentLine & { lot_line_id: number }>(
      ids, ["line_key"], (chunk) => supabase.from("inventory_economics_v").select(LINE_COLUMNS).eq("game", game).in("lot_line_id", chunk),
    );
    return rows.filter((r) => r.game === game && wanted.has(Number(r.lot_line_id)));
  }));
  return parts.flat();
}

/** Per segment row, what its copies sold in Japan made and cost. */
export function japanBySegment(lines: ReadonlyArray<SegmentLine>, japanKeys: ReadonlySet<string>): Map<string, LineSplit> {
  const out = new Map<string, LineSplit>();
  for (const line of lines) {
    const split = splitLine(line, japanKeys);
    if (split.japanQty === 0) continue;
    const key = segmentKey({ trip_id: line.trip_id, leg: line.leg, game: line.game, segment: segmentOf(line) });
    const sum = out.get(key);
    out.set(key, sum ? {
      japanQty: sum.japanQty + split.japanQty,
      japanNet: cents(sum.japanNet + split.japanNet),
      japanCost: cents(sum.japanCost + split.japanCost),
      japanProfit: cents(sum.japanProfit + split.japanProfit),
      dollarNet: cents(sum.dollarNet + split.dollarNet),
      dollarProfit: cents(sum.dollarProfit + split.dollarProfit),
    } : split);
  }
  return out;
}

/** A trip's import stock: what it cost to buy, and how it left. */
export interface SellThrough {
  /** Purchase cost of every import copy bought on the trip. */
  boughtCost: number;
  /** Purchase cost of the import copies sold for dollars: not written off, not sold in Japan. */
  soldForDollarsCost: number;
  /** Purchase cost of the import copies that left without dollars: written off, or sold in Japan. */
  goneWithoutDollarsCost: number;
}

/** An import lot line, as inventory_economics_v has it. */
export interface ImportLine {
  game: string;
  trip_id: number | null;
  leg: string;
  landed_cost_usd: number;
  trip_overhead_alloc_usd?: number | null;
  shipment_overhead_alloc_usd?: number | null;
  sale_activity?: ReadonlyArray<{ sale_id: number; gross_usd: number; cogs_usd: number }> | null;
}

/**
 * Per trip, the purchase cost of its import copies bought, sold for dollars,
 * and gone without dollars. A copy is sold for dollars when something came
 * back for it (a $0 write-off is not) and its sale was not made in Japan; a
 * write-off and a sale in Japan are gone without dollars. A reverted sale and
 * its reversal both count, and cancel, as they do in the line's quantities.
 */
export function importSellThroughOf(lines: ReadonlyArray<ImportLine>, japanKeys: ReadonlySet<string>): Map<number, SellThrough> {
  const byTrip = new Map<number, SellThrough>();
  for (const line of lines) {
    if (line.trip_id == null || line.leg !== "import") continue;
    const purchase = Number(line.landed_cost_usd)
      - Number(line.trip_overhead_alloc_usd ?? 0) - Number(line.shipment_overhead_alloc_usd ?? 0);
    let sold = 0;
    let gone = 0;
    for (const a of line.sale_activity ?? []) {
      const writtenOff = Number(a.gross_usd) === 0;
      if (writtenOff || japanKeys.has(saleKey(line.game, Number(a.sale_id)))) gone += Number(a.cogs_usd);
      else sold += Number(a.cogs_usd);
    }
    const trip = byTrip.get(Number(line.trip_id)) ?? { boughtCost: 0, soldForDollarsCost: 0, goneWithoutDollarsCost: 0 };
    trip.boughtCost = cents(trip.boughtCost + purchase);
    trip.soldForDollarsCost = cents(trip.soldForDollarsCost + sold);
    trip.goneWithoutDollarsCost = cents(trip.goneWithoutDollarsCost + gone);
    byTrip.set(Number(line.trip_id), trip);
  }
  return byTrip;
}

const IMPORT_LINE_COLUMNS =
  "line_key, game, trip_id, leg, landed_cost_usd, trip_overhead_alloc_usd, shipment_overhead_alloc_usd, sale_activity";

/** The import stock of every trip, or of one, read from inventory_economics_v. */
export async function fetchImportSellThrough(
  supabase: Client,
  japanKeys: ReadonlySet<string>,
  tripId?: number,
): Promise<Map<number, SellThrough>> {
  const rows = await selectAll<ImportLine & { line_key: string }>(
    () => {
      const query = supabase.from("inventory_economics_v").select(IMPORT_LINE_COLUMNS).eq("leg", "import");
      return tripId == null ? query.not("trip_id", "is", null) : query.eq("trip_id", tripId);
    },
    ["line_key"],
  );
  return importSellThroughOf(tripId == null ? rows : rows.filter((r) => Number(r.trip_id) === tripId), japanKeys);
}

/** A trip's margin sold in Japan, split into what its import sales released and what is still in stock. */
export interface TripRelease {
  /** The margin after purchase cost of the trip's cards sold in Japan, both legs. */
  japanMargin: number;
  /**
   * Share of the trip's import stock that could still sell for dollars, at
   * purchase cost, that has (0 to 1); null when the trip bought none.
   */
  soldShare: number | null;
  /** japanMargin times soldShare: counted in real profit. */
  released: number;
  /** The rest: still in Japanese stock, never in real profit. */
  inStock: number;
}

/**
 * The share of a trip's import stock sold for dollars: its purchase cost sold
 * for dollars over what it bought less what left without dollars (written
 * off, or sold in Japan), capped at 1. Once all of the stock is gone it is 1.
 * Null when the trip bought no import stock.
 */
export function soldShareOf(st: SellThrough | undefined): number | null {
  if (!st || st.boughtCost <= 0) return null;
  const sellable = st.boughtCost - st.goneWithoutDollarsCost;
  if (sellable <= 0) return 1;
  return Math.min(1, Math.max(0, st.soldForDollarsCost / sellable));
}

/**
 * The margin a trip's sales in Japan bought its Japanese stock with comes
 * back as dollars as that stock sells, so it is released in step: the
 * trip's margin sold in Japan times the share of its import stock sold for
 * dollars (soldShareOf). A trip with no import stock releases nothing. A loss
 * is released at once: a profit figure never holds a loss out.
 */
export function tripRelease(stock: JapanStock, sellThrough: ReadonlyMap<number, SellThrough>, tripId: number): TripRelease {
  const japanMargin = bothLegs(japanMarginOfTrip(stock, tripId));
  const soldShare = soldShareOf(sellThrough.get(tripId));
  const released = japanMargin < 0 ? japanMargin : cents(japanMargin * (soldShare ?? 0));
  return { japanMargin, soldShare, released, inStock: cents(japanMargin - released) };
}

/**
 * Every trip's release summed, with the margin sold in Japan on no trip:
 * released at once if it is a loss, otherwise still in stock, as it has no
 * trip's stock to sell. inStock is the sum of each trip's, so the all-time
 * figure and the per-trip column agree.
 */
export function releaseOfAll(stock: JapanStock, sellThrough: ReadonlyMap<number, SellThrough>): { released: number; inStock: number } {
  let released = 0;
  let inStock = 0;
  for (const [tripId, legs] of stock.marginByTrip) {
    if (tripId == null) {
      const margin = bothLegs(legs);
      if (margin < 0) released += margin; else inStock += margin;
      continue;
    }
    const trip = tripRelease(stock, sellThrough, tripId);
    released += trip.released;
    inStock += trip.inStock;
  }
  return { released: cents(released), inStock: cents(inStock) };
}

/** The sales made in Japan and the import stock they bought, read together. */
export async function fetchJapanRelease(
  supabase: Client,
  tripId?: number,
): Promise<{ stock: JapanStock; sellThrough: Map<number, SellThrough> }> {
  const stock = await fetchJapanStock(supabase);
  const sellThrough = await fetchImportSellThrough(supabase, stock.keys, tripId);
  return { stock, sellThrough };
}
