import { describe, expect, it } from "vitest";
import {
  classifyCosts, expenseIdOf, pctOf, periodSummary, presetRange, profitStanding, type CostLine,
} from "./sales-period";

describe("presetRange", () => {
  it("covers the last 30 days including today, across a month boundary", () => {
    expect(presetRange("last30", "2026-03-10")).toEqual({ from: "2026-02-09", to: "2026-03-10" });
  });

  it("covers this month up to today", () => {
    expect(presetRange("thisMonth", "2026-12-26")).toEqual({ from: "2026-12-01", to: "2026-12-26" });
  });

  it("covers the whole of last month, into the previous year in January", () => {
    expect(presetRange("lastMonth", "2027-01-05")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(presetRange("lastMonth", "2028-03-31")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("covers this year up to today, and all time with no bounds", () => {
    expect(presetRange("thisYear", "2026-12-26")).toEqual({ from: "2026-01-01", to: "2026-12-26" });
    expect(presetRange("all", "2026-12-26")).toEqual({ from: null, to: null });
  });
});

describe("classifyCosts", () => {
  const line = (over: Partial<CostLine>): CostLine => ({
    type: "expense", code: "6000", source: "expense", source_ref: null, amount_usd: 0, ...over,
  });

  it("reads the expense id only from a trip_expenses line", () => {
    expect(expenseIdOf({ source: "expense", source_ref: "expense:42" })).toBe(42);
    expect(expenseIdOf({ source: "inventory_adjustment", source_ref: "expense:42" })).toBeNull();
    expect(expenseIdOf({ source: "expense", source_ref: "lot:42" })).toBeNull();
  });

  it("splits trip and shipment costs from running costs by the expense behind each line", () => {
    const costs = classifyCosts([
      line({ code: "6030", source_ref: "expense:1", amount_usd: "1200.50" }), // a trip's airfare
      line({ code: "6010", source_ref: "expense:2", amount_usd: 40 }), // a shipment's postage
      line({ code: "6000", source_ref: "expense:3", amount_usd: 25 }), // a subscription, no trip
      line({ code: "6060", source: "inventory_adjustment", source_ref: "adj:9", amount_usd: 7.25 }), // shrinkage
    ], new Set([1, 2]));
    expect(costs).toEqual({ tripCosts: 1240.5, runningCosts: 32.25, otherIncome: 0 });
  });

  it("counts a non-sale income line as other income", () => {
    const costs = classifyCosts([line({ type: "income", code: "4100", source: "journal", amount_usd: -15 })], new Set());
    expect(costs).toEqual({ tripCosts: 0, runningCosts: 0, otherIncome: 15 });
  });
});

describe("periodSummary", () => {
  it("walks sales down to the books' profit, and the rows' real profit beside it", () => {
    const s = periodSummary(
      { gross: 1000, fees: 150, cogs: 600, overhead: 60 },
      { tripCosts: 100, runningCosts: 40, otherIncome: 0 },
    );
    expect(s.afterCost).toBe(400);
    expect(s.afterFees).toBe(250);
    expect(s.afterTrips).toBe(150);
    expect(s.profit).toBe(110);
    // The rows charge their own trip share (60) instead of the trip costs paid (100).
    expect(s.realProfit).toBe(190);
    expect(s.runningRatePct).toBe(4);
    expect(pctOf(s.profit, s.gross)).toBe(11);
  });

  it("still reaches the books' profit when the overhead share is unknown", () => {
    const s = periodSummary(
      { gross: 200, fees: 20, cogs: 150, overhead: null },
      { tripCosts: 10, runningCosts: 5, otherIncome: 1 },
    );
    expect(s.profit).toBe(16);
    expect(s.realProfit).toBeNull();
  });

  it("has no running-cost rate without sales", () => {
    expect(periodSummary({ gross: 0, fees: 0, cogs: 0, overhead: 0 }, { tripCosts: 0, runningCosts: 9, otherIncome: 0 }).runningRatePct).toBeNull();
  });
});

describe("profitStanding", () => {
  it("names a loss, a sale short of the running costs, and one that covers them", () => {
    expect(profitStanding(-0.1, true, 4)).toBe("loss");
    expect(profitStanding(3.9, true, 4)).toBe("short");
    expect(profitStanding(4, true, 4)).toBe("covers");
  });

  it("says nothing when the overhead share is unknown, and only a loss without a rate", () => {
    expect(profitStanding(-5, false, 4)).toBeNull();
    expect(profitStanding(-5, true, null)).toBe("loss");
    expect(profitStanding(5, true, null)).toBeNull();
  });
});
