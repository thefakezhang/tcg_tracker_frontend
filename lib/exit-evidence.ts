import type { TranslationKey } from "@/lib/i18n";

// WHY an exit price is the number it is. Mirrors the backend's
// exit_evidence_enum (migration 000597), written by aggregate-prices onto
// best_buy_evidence.
//
// This is a different question from PriceKind, and the distinction is the
// point. A kind says WHAT a number is (a sale, an offer, an estimate). The
// evidence says whether we have grounds to believe it is still true.
//
//   bid              someone has committed to pay this. Needs nothing further:
//                    the quote IS the buyer.
//   sale_measured    a completed sale backed by evidence it still trades - a
//                    comp spread, or recent sales clearing the supply.
//   sale_unmeasured  a completed sale with no such evidence. Still the best
//                    available figure for that card, so it is NOT hidden; it
//                    simply must not look like the two above.
//   sale_condition_stepped
//                    a played-tier (tier 2) exit with no sale in its own
//                    condition, valued from 130point's all-condition median at
//                    the measured moderately-played step, x 0.672 / 0.906
//                    (backend migration 000716, #3270). A sale of other
//                    copies, so it is marked and is not "measured".
//   estimate         a third party's valuation. Nobody transacted.
//   unclassified     the source has no price_kind, so the row cannot reach a
//                    decision at all.
export type ExitEvidence =
  | "bid"
  | "sale_measured"
  | "sale_unmeasured"
  | "sale_condition_stepped"
  | "estimate"
  | "unclassified";

export const EXIT_EVIDENCE: readonly ExitEvidence[] = [
  "bid",
  "sale_measured",
  "sale_unmeasured",
  "sale_condition_stepped",
  "estimate",
  "unclassified",
];

// The values an exit may have and still be worth acting on. Used by the
// browse filter, and keyed on the evidence rather than a list of sources so a
// new feed is judged the day it lands.
export const MEASURED_EXIT_EVIDENCE: readonly ExitEvidence[] = [
  "bid",
  "sale_measured",
];

export function isExitEvidence(value: unknown): value is ExitEvidence {
  return (
    typeof value === "string" &&
    (EXIT_EVIDENCE as readonly string[]).includes(value)
  );
}

// NULL is not "fine". The column is written by aggregate-prices, so a null
// means that pass has not run since migration 000597 - and a figure whose
// provenance we have not computed must not be presented as one we have.
// Treating null as unmeasured is the fail-closed reading.
export function exitIsMeasured(
  evidence: ExitEvidence | null | undefined,
): boolean {
  return evidence === "bid" || evidence === "sale_measured";
}

// The marker shown beside an exit price when it needs qualifying.
//
// Only the qualified cases get one: an unmeasured sale, and a played copy
// valued from other copies' sales at a condition step. `bid` and
// `sale_measured` already carry the PriceKind marker, and adding a second
// badge saying "this one is fine" to 243,002 of 321,281 rows would be noise
// that trains the eye to ignore badges - which is how the operator stops
// seeing the one that matters. `estimate` is already marked by its kind.
export function exitEvidenceMarkerKey(
  evidence: ExitEvidence | null | undefined,
): TranslationKey | null {
  if (evidence === "sale_unmeasured") return "exitEvidence.unmeasured";
  if (evidence === "sale_condition_stepped") return "exitEvidence.stepped";
  return null;
}

// The marker's tooltip: what the marked exit is.
//
// An unmeasured exit's usual title says nothing shows the printing still
// trades. That is the MTG reading, where the liquidity bar decides it, and it
// is false beside a sales line: a Pokemon TCGplayer exit is unmeasured because
// no comp spread backs its price, while the line under it says how many copies
// sold in the last 30 days. So an unmeasured exit that shows its own sales
// gets a title without that clause.
export function exitEvidenceTitleKey(
  evidence: ExitEvidence | null | undefined,
  sales: ExitSaleEvidence | null = null,
): TranslationKey | null {
  if (evidence === "sale_unmeasured") {
    return sales ? "exitEvidence.unmeasured.withSalesTitle" : "exitEvidence.unmeasured.title";
  }
  if (evidence === "sale_condition_stepped") return "exitEvidence.stepped.title";
  return null;
}

// The sales an exit price rests on (backend 000716, #3270): 130point's n and
// the window its median came from, or a TCGplayer exit's copies sold in its
// last 30 days, with the newest sale. Shown beside every exit that has them,
// so a two-sale median or a 180-day window is visible on the deal list rather
// than only on the card page. Both the count and the window, or nothing: a
// count without its window is not a statement about anything.
export interface ExitSaleEvidence {
  count: number;
  windowDays: number;
  lastSaleDate: string | null;
  // The backend's verdict (best_buy_thin, compute_price_lanes in 000716): a
  // 130point median of three sales or fewer, or over a 180-day window. Such
  // an exit ranks below a TCGplayer exit with recent sales; it is shown, not
  // hidden. Read, never recomputed here: the rule is about 130point medians,
  // and a TCGplayer exit's count is copies sold in 30 days, which the same
  // arithmetic would call thin whenever three or fewer copies sold.
  thin: boolean;
}

export function exitSaleEvidence(
  count: number | null | undefined,
  windowDays: number | null | undefined,
  lastSaleDate: string | null | undefined,
  thin: boolean | null | undefined,
): ExitSaleEvidence | null {
  if (count == null || windowDays == null) return null;
  return {
    count,
    windowDays,
    lastSaleDate: lastSaleDate ?? null,
    thin: thin === true,
  };
}

// The sales line's tooltip.
//
// Thin means one thing everywhere: the 130point median the price comes from
// rests on three sales or fewer, or on a 180-day window. What follows from it
// does not. A thin 130point exit ranks below a TCGplayer exit with recent
// sales, and its tooltip says so. A condition-stepped exit (tier 2) is flagged
// by the same test, because the median under its MP step is just as thin, but
// it already ranks after every sale of its tier, so the ranking never applies
// to it (backend 000716 keeps its rank); its tooltip names the median it is
// stepped from and stops there.
export function exitSalesTitleKey(
  evidence: ExitEvidence | null | undefined,
  sales: ExitSaleEvidence,
): TranslationKey {
  if (!sales.thin) return "exitEvidence.sales.title";
  if (evidence === "sale_condition_stepped") return "exitEvidence.sales.thinSteppedTitle";
  return "exitEvidence.sales.thinTitle";
}

// The provenance behind an unmeasured exit, which is the difference between
// "do not trust this" and "last sold on this day, this many copies".
//
// 56% of unmeasured exits DID sell something in the last 30 days and merely
// fell under the liquidity bar; the rest sold nothing, and saying so is the
// honest answer rather than silence. Returns the key and its parameters so the
// caller can interpolate through useTranslation.
//
// "Nothing sold" needs a stated zero. A null count is evidence nobody
// computed (an MTG printing with no liquidity row, a Pokemon exit before
// backend 000716), and calling that "no copy has sold" would invent a fact.
//
// When the exit carries its own sales line (a Pokemon exit since 000716), the
// line already says what sold and when, and Pokemon has no liquidity bar for
// the "under the liquidity bar" wording to refer to, so there is nothing to
// add.
export function exitEvidenceDetail(
  evidence: ExitEvidence | null | undefined,
  lastSaleDate: string | null | undefined,
  qty30d: number | null | undefined,
  sales: ExitSaleEvidence | null = null,
): { key: TranslationKey; params?: Record<string, string | number> } | null {
  if (evidence !== "sale_unmeasured" || sales) return null;
  if (lastSaleDate) {
    return {
      key: "exitEvidence.unmeasured.lastSold",
      params: { date: lastSaleDate, qty: qty30d ?? 0 },
    };
  }
  if (qty30d === 0) return { key: "exitEvidence.unmeasured.noSale" };
  return null;
}
