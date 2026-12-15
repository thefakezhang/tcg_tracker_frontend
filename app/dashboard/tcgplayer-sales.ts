// A Pokemon card's TCGplayer sales in every condition, for the card detail
// view (backend pokemon_tcgplayer_sales_v, 000714).
//
// The listing tables show a TCGplayer sold price only when the sync wrote a
// Buy row, which needs SALES_GATE_MIN sales in SALES_GATE_DAYS days in that
// condition. A card that sells about a copy a month per condition therefore
// showed nothing, though every sale is stored. These are the sales
// themselves, for reading: a condition below the bar is marked thin, and
// nothing here prices the card.

export const SALES_WINDOW_DAYS = 90; // the history TCGplayer returns
export const SALES_GATE_DAYS = 60;
export const SALES_GATE_MIN = 3; // minBuySalesCount60d in the backend sync

const CONDITION_ORDER = ["NM", "LP", "MP", "HP", "DAMAGED"] as const;

export interface TcgSaleRow {
  condition_code: string;
  bucket_date: string; // YYYY-MM-DD, the start of TCGplayer's three-day bucket
  quantity_sold: number | string | null;
  transaction_count: number | string | null;
  low_sale_price: number | string | null;
  high_sale_price: number | string | null;
}

export interface TcgSaleBucket {
  condition: string;
  date: string;
  copies: number;
  sales: number; // transactions; one buyer taking two copies is one sale
  low: number;
  high: number;
}

export interface TcgConditionSummary {
  condition: string;
  sales60d: number;
  thin: boolean; // under SALES_GATE_MIN sales in SALES_GATE_DAYS days
  last: TcgSaleBucket;
  low: number; // over the whole window
  high: number;
}

export interface TcgSalesSummary {
  conditions: TcgConditionSummary[]; // NM first
  buckets: TcgSaleBucket[]; // newest first
}

function num(v: number | string | null | undefined): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

// Days are compared as calendar dates, so the cutoff is a date string too.
export function isoDaysBefore(asOf: Date, days: number): string {
  const d = new Date(Date.UTC(asOf.getFullYear(), asOf.getMonth(), asOf.getDate()) - days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function summarizeTcgSales(rows: TcgSaleRow[], asOf: Date): TcgSalesSummary {
  const windowStart = isoDaysBefore(asOf, SALES_WINDOW_DAYS);
  const gateStart = isoDaysBefore(asOf, SALES_GATE_DAYS);
  const buckets: TcgSaleBucket[] = [];
  for (const r of rows) {
    const copies = num(r.quantity_sold);
    if (copies <= 0 || !r.bucket_date || r.bucket_date < windowStart) continue;
    const low = num(r.low_sale_price);
    const high = Math.max(num(r.high_sale_price), low);
    if (low <= 0) continue;
    const sales = num(r.transaction_count) > 0 ? num(r.transaction_count) : copies;
    buckets.push({ condition: r.condition_code.toUpperCase(), date: r.bucket_date.slice(0, 10), copies, sales, low, high });
  }
  const rank = (c: string) => {
    const i = (CONDITION_ORDER as readonly string[]).indexOf(c);
    return i === -1 ? CONDITION_ORDER.length : i;
  };
  buckets.sort((a, b) => b.date.localeCompare(a.date) || rank(a.condition) - rank(b.condition));

  const byCondition = new Map<string, TcgConditionSummary>();
  for (const b of buckets) {
    const s = byCondition.get(b.condition);
    const inGate = b.date >= gateStart ? b.sales : 0;
    if (!s) {
      byCondition.set(b.condition, { condition: b.condition, sales60d: inGate, thin: false, last: b, low: b.low, high: b.high });
    } else {
      s.sales60d += inGate;
      s.low = Math.min(s.low, b.low);
      s.high = Math.max(s.high, b.high);
    }
  }
  const conditions = [...byCondition.values()]
    .map((s) => ({ ...s, thin: s.sales60d < SALES_GATE_MIN }))
    .sort((a, b) => rank(a.condition) - rank(b.condition));
  return { conditions, buckets };
}
