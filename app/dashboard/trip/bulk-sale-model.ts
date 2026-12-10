// Revenue-only bulk sale: money received for bulk cards that are NOT tracked
// as inventory (backend migration 000708, docs/bulk_sales.md in the backend).
// The bulk's cost was booked as an acquisition cost on its lot and spread over
// the lot's named cards, so selling it moves no stock and carries zero cost of
// goods. This module holds the pure parts: the dialog draft -> RPC arguments
// (or the one thing wrong with it), the USD preview, and how a bulk ledger row
// is labelled. record_bulk_sale re-validates everything.

export const BULK_SALE_CURRENCIES = ["USD", "JPY"] as const;

export interface BulkSaleDraft {
  soldAt: string; // YYYY-MM-DD
  customerId: number | null;
  leg: "import" | "export";
  currency: string;
  proceeds: string; // in `currency`
  fxRate: string; // to USD; ignored for USD
  fees: string; // USD; blank means none
  cardCount: string; // blank means not counted
  platformLabel: string;
  notes: string;
  tripId: number | null; // the trip whose P&L it counts toward
}

export type BulkSaleProblem =
  | "date"
  | "customer"
  | "proceeds"
  | "fx"
  | "fees"
  | "cardCount"
  | "zeroUsd";

// record_bulk_sale's named arguments, exactly.
export interface RecordBulkSaleArgs {
  p_sold_at: string;
  p_customer_id: number;
  p_orig_currency: string;
  p_proceeds_orig: number;
  p_fx_rate: number | null;
  p_fees_usd: number;
  p_card_count: number | null;
  p_leg: "import" | "export";
  p_trip_id: number | null;
  p_platform_label: string | null;
  p_notes: string | null;
}

export type BulkSaleRequest =
  | { ok: true; args: RecordBulkSaleArgs; grossUsd: number }
  | { ok: false; problem: BulkSaleProblem };

const isUsd = (currency: string) => {
  const c = currency.trim().toUpperCase();
  return c === "" || c === "USD";
};

// "" -> null, anything unparseable -> NaN, so callers can tell blank from bad.
function parseAmount(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : Number.NaN;
}

// The database freezes gross_usd = round(proceeds_orig * fx_rate_used, 2), with
// proceeds stored to the cent and the rate to 8 places, rounding half away from
// zero. Binary floats round 650 * 0.0065 = 4.225 down to 4.22 where the
// database writes 4.23, so the preview multiplies integers instead.
export function grossUsdCents(proceeds: number, fxRate: number): number {
  const proceedsCents = BigInt(Math.round(proceeds * 100));
  const rate = BigInt(Math.round(fxRate * 100_000_000));
  const scale = BigInt(100_000_000);
  const product = proceedsCents * rate;
  const whole = product / scale;
  const rest = product % scale;
  return Number(rest * BigInt(2) >= scale ? whole + BigInt(1) : whole);
}

// What the sale will book in USD, or null while the inputs cannot say yet.
export function bulkSaleGrossUsd(draft: Pick<BulkSaleDraft, "currency" | "proceeds" | "fxRate">): number | null {
  const proceeds = parseAmount(draft.proceeds);
  if (proceeds == null || !(proceeds > 0)) return null;
  const fx = isUsd(draft.currency) ? 1 : parseAmount(draft.fxRate);
  if (fx == null || !(fx > 0)) return null;
  return grossUsdCents(proceeds, fx) / 100;
}

export function buildBulkSaleRequest(draft: BulkSaleDraft): BulkSaleRequest {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.soldAt)) return { ok: false, problem: "date" };
  if (draft.customerId == null) return { ok: false, problem: "customer" };

  const proceeds = parseAmount(draft.proceeds);
  if (proceeds == null || !(proceeds > 0)) return { ok: false, problem: "proceeds" };

  const usd = isUsd(draft.currency);
  const fx = usd ? 1 : parseAmount(draft.fxRate);
  if (fx == null || !(fx > 0)) return { ok: false, problem: "fx" };

  const fees = parseAmount(draft.fees) ?? 0;
  if (!(fees >= 0)) return { ok: false, problem: "fees" };

  const count = parseAmount(draft.cardCount);
  if (count != null && !(Number.isInteger(count) && count > 0)) {
    return { ok: false, problem: "cardCount" };
  }

  const grossUsd = grossUsdCents(proceeds, fx) / 100;
  if (!(grossUsd > 0)) return { ok: false, problem: "zeroUsd" };

  const text = (value: string) => value.trim() || null;
  return {
    ok: true,
    grossUsd,
    args: {
      p_sold_at: draft.soldAt,
      p_customer_id: draft.customerId,
      p_orig_currency: usd ? "USD" : draft.currency.trim().toUpperCase(),
      p_proceeds_orig: proceeds,
      p_fx_rate: usd ? null : fx,
      p_fees_usd: fees,
      p_card_count: count,
      p_leg: draft.leg,
      p_trip_id: draft.tripId,
      p_platform_label: text(draft.platformLabel),
      p_notes: text(draft.notes),
    },
  };
}

// The parts of a bulk_sales row the sale lists show beside the ledger row.
export interface BulkSaleDetails {
  sale_id: number;
  card_count: number | null;
  platform_label: string | null;
}

// "Bulk · 251 cards · Bokurano buylist": the label a bulk ledger row shows in
// place of a card name. A bulk row has no card, set, number or image.
export function bulkSaleLabel(
  details: Pick<BulkSaleDetails, "card_count" | "platform_label"> | undefined,
  words: { bulk: string; cards: (n: number) => string },
): string {
  const parts = [words.bulk];
  if (details?.card_count != null) parts.push(words.cards(details.card_count));
  const platform = details?.platform_label?.trim();
  if (platform) parts.push(platform);
  return parts.join(" · ");
}

export const isBulkKind = (kind: string | null | undefined): boolean => kind === "bulk";
