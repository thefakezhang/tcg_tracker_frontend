// The period summary on All sales (docs/sales_period_profit.md): what the
// sales in a date range brought in, cost by cost, down to the profit the books
// record for that range.
//
// The books (the general ledger) count every sale at its gross, its purchase
// cost (COGS) and its fees and postage on the day it sold, and every other cost
// on the day it was paid: trip travel, partner shipment costs, and the running
// costs of the business (subscriptions, supplies, equipment, shrinkage). The
// sale rows already tie to the ledger to the cent over any range, so the sales
// part of the chain is summed from the rows on screen, and only the costs that
// are not attached to a sale are read from the ledger (gl_all_lines_v).
//
// Trip and shipment costs are split from the running costs by the trip_expenses
// row behind each ledger line: a row with a trip or a shipment is a pooled cost
// that the per-sale overhead share spreads over cards; one with neither is a
// running cost no sale carries.

import { selectAll, selectAllByIds } from "@/lib/supabase/select-all";

export type PeriodPreset = "last30" | "thisMonth" | "lastMonth" | "thisYear" | "all" | "custom";

export const PERIOD_PRESETS: readonly PeriodPreset[] = ["last30", "thisMonth", "lastMonth", "thisYear", "all", "custom"];

/** Inclusive ISO dates; null means open-ended. */
export type DateRange = { from: string | null; to: string | null };

function parseIso(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The range a preset covers, ending today (the operator's local date). */
export function presetRange(preset: Exclude<PeriodPreset, "custom">, today: string): DateRange {
  const t = parseIso(today);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  switch (preset) {
    case "last30":
      return { from: toIso(new Date(Date.UTC(y, m, t.getUTCDate() - 29))), to: today };
    case "thisMonth":
      return { from: toIso(new Date(Date.UTC(y, m, 1))), to: today };
    case "lastMonth":
      return { from: toIso(new Date(Date.UTC(y, m - 1, 1))), to: toIso(new Date(Date.UTC(y, m, 0))) };
    case "thisYear":
      return { from: toIso(new Date(Date.UTC(y, 0, 1))), to: today };
    case "all":
      return { from: null, to: null };
  }
}

/** A ledger line that is not a sale's own. */
export type CostLine = {
  type: string;
  code: string;
  source: string;
  source_ref: string | null;
  amount_usd: number | string;
};

export type PeriodCosts = {
  /** Trip travel and partner shipment costs paid in the range. */
  tripCosts: number;
  /** Every other cost paid in the range: no sale carries it. */
  runningCosts: number;
  /** Income that is not a sale (none today); shown only when nonzero. */
  otherIncome: number;
};

const cents = (n: number) => Math.round(n * 100) / 100;

/** The expense id behind a ledger line booked from trip_expenses. */
export function expenseIdOf(line: Pick<CostLine, "source" | "source_ref">): number | null {
  if (line.source !== "expense" || !line.source_ref?.startsWith("expense:")) return null;
  const id = Number(line.source_ref.slice("expense:".length));
  return Number.isInteger(id) ? id : null;
}

/** Splits the non-sale ledger lines into trip costs, running costs and other income. */
export function classifyCosts(lines: ReadonlyArray<CostLine>, pooledExpenseIds: ReadonlySet<number>): PeriodCosts {
  let tripCosts = 0;
  let runningCosts = 0;
  let otherIncome = 0;
  for (const line of lines) {
    const amount = Number(line.amount_usd);
    if (line.type === "income") {
      otherIncome -= amount; // income is a credit, stored negative
      continue;
    }
    const id = expenseIdOf(line);
    if (id !== null && pooledExpenseIds.has(id)) tripCosts += amount;
    else runningCosts += amount;
  }
  return { tripCosts: cents(tripCosts), runningCosts: cents(runningCosts), otherIncome: cents(otherIncome) };
}

// A structural client, so this module does not pin the Supabase SDK generics.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = { from: (table: string) => any };

/** The costs paid in a range that are not attached to a sale, from the ledger. */
export async function fetchPeriodCosts(supabase: Client, range: DateRange): Promise<PeriodCosts> {
  const lines = await selectAll<CostLine>(() => {
    let q = supabase.from("gl_all_lines_v")
      .select("entry_id, account_id, type, code, source, source_ref, amount_usd")
      .in("type", ["income", "expense"])
      .neq("source", "sale");
    if (range.from) q = q.gte("entry_date", range.from);
    if (range.to) q = q.lte("entry_date", range.to);
    return q;
  }, ["entry_id", "account_id"]);
  const ids = lines.map(expenseIdOf).filter((id): id is number => id !== null);
  const expenses = await selectAllByIds<{ expense_id: number; trip_id: number | null; shipment_id: number | null }>(
    ids, ["expense_id"],
    (chunk) => supabase.from("trip_expenses").select("expense_id, trip_id, shipment_id").in("expense_id", chunk),
  );
  const pooled = new Set(expenses.filter((e) => e.trip_id != null || e.shipment_id != null).map((e) => Number(e.expense_id)));
  return classifyCosts(lines, pooled);
}

export type SalesTotals = {
  gross: number;
  fees: number;
  cogs: number;
  /** The sales' summed overhead share; null when it could not be read. */
  overhead: number | null;
};

export type PeriodSummary = {
  gross: number;
  cogs: number;
  fees: number;
  tripCosts: number;
  runningCosts: number;
  otherIncome: number;
  afterCost: number;
  afterFees: number;
  afterTrips: number;
  /** What the books record for the range: afterTrips less running costs, plus other income. */
  profit: number;
  /** The sales' own overhead share and the real profit they show, for the note under the chain. */
  overhead: number | null;
  realProfit: number | null;
  /** Running costs as a share of sales: the real profit a sale needs to add to the bottom line. */
  runningRatePct: number | null;
};

/** The chain from sales to the books' profit for a range. */
export function periodSummary(sales: SalesTotals, costs: PeriodCosts): PeriodSummary {
  const afterCost = cents(sales.gross - sales.cogs);
  const afterFees = cents(afterCost - sales.fees);
  const afterTrips = cents(afterFees - costs.tripCosts);
  const profit = cents(afterTrips - costs.runningCosts + costs.otherIncome);
  return {
    gross: cents(sales.gross), cogs: cents(sales.cogs), fees: cents(sales.fees),
    tripCosts: costs.tripCosts, runningCosts: costs.runningCosts, otherIncome: costs.otherIncome,
    afterCost, afterFees, afterTrips, profit,
    overhead: sales.overhead === null ? null : cents(sales.overhead),
    realProfit: sales.overhead === null ? null : cents(afterFees - sales.overhead),
    runningRatePct: sales.gross > 0 ? Math.round((costs.runningCosts / sales.gross) * 1000) / 10 : null,
  };
}

/** A figure as a share of sales, to one decimal. */
export function pctOf(amount: number, gross: number): number {
  return gross ? Math.round((amount / gross) * 1000) / 10 : 0;
}

/**
 * Whether a sale's real profit adds to the bottom line: "loss" below zero,
 * "short" when it covers its own costs but not its part of the running costs,
 * "covers" otherwise. Unknown overhead or an unknown running rate says nothing.
 */
export type ProfitStanding = "loss" | "short" | "covers" | null;

export function profitStanding(realProfitPct: number, overheadKnown: boolean, runningRatePct: number | null): ProfitStanding {
  if (!overheadKnown) return null;
  if (realProfitPct < 0) return "loss";
  if (runningRatePct === null) return null;
  return realProfitPct < runningRatePct ? "short" : "covers";
}
