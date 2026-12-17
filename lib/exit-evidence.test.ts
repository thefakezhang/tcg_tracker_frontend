import { describe, expect, it } from "vitest";
import {
  exitEvidenceDetail,
  exitEvidenceMarkerKey,
  exitEvidenceTitleKey,
  exitIsMeasured,
  exitSaleEvidence,
  exitSalesTitleKey,
  isExitEvidence,
  MEASURED_EXIT_EVIDENCE,
} from "./exit-evidence";

describe("exitIsMeasured", () => {
  it("accepts a committed bid and a measured sale", () => {
    expect(exitIsMeasured("bid")).toBe(true);
    expect(exitIsMeasured("sale_measured")).toBe(true);
  });

  // The whole point of the column: an unmeasured sale is still the best figure
  // available for that card, but it is not grounds for a decision.
  it("rejects an unmeasured sale, an estimate and an unclassified row", () => {
    expect(exitIsMeasured("sale_unmeasured")).toBe(false);
    expect(exitIsMeasured("sale_condition_stepped")).toBe(false);
    expect(exitIsMeasured("estimate")).toBe(false);
    expect(exitIsMeasured("unclassified")).toBe(false);
  });

  // Fails CLOSED. A null means aggregate-prices has not run since the column
  // was added, and a figure whose provenance was never computed must not be
  // presented as one that was.
  it("treats null and undefined as unmeasured", () => {
    expect(exitIsMeasured(null)).toBe(false);
    expect(exitIsMeasured(undefined)).toBe(false);
  });

  it("MEASURED_EXIT_EVIDENCE agrees with exitIsMeasured", () => {
    for (const value of MEASURED_EXIT_EVIDENCE) {
      expect(exitIsMeasured(value)).toBe(true);
    }
  });
});

describe("isExitEvidence", () => {
  it("guards the enum", () => {
    expect(isExitEvidence("sale_measured")).toBe(true);
    expect(isExitEvidence("sale_condition_stepped")).toBe(true);
    expect(isExitEvidence("sold")).toBe(false);
    expect(isExitEvidence(null)).toBe(false);
    expect(isExitEvidence(7)).toBe(false);
  });
});

describe("exitEvidenceMarkerKey", () => {
  // Only the unmeasured case is marked. A badge on 243,002 of 321,281 rows
  // saying "this one is fine" trains the eye to ignore badges.
  it("marks only an unmeasured sale and a condition-stepped one", () => {
    expect(exitEvidenceMarkerKey("sale_unmeasured")).toBe("exitEvidence.unmeasured");
    expect(exitEvidenceMarkerKey("sale_condition_stepped")).toBe("exitEvidence.stepped");
    expect(exitEvidenceMarkerKey("bid")).toBeNull();
    expect(exitEvidenceMarkerKey("sale_measured")).toBeNull();
    expect(exitEvidenceMarkerKey("estimate")).toBeNull();
    expect(exitEvidenceMarkerKey(null)).toBeNull();
  });
});

describe("exitEvidenceDetail", () => {
  it("names the last sale when there was one", () => {
    expect(exitEvidenceDetail("sale_unmeasured", "2026-10-09", 2)).toEqual({
      key: "exitEvidence.unmeasured.lastSold",
      params: { date: "2026-10-09", qty: 2 },
    });
  });

  // A stated zero with no date is a fact - nothing sold in the window - not an
  // absence to paper over.
  it("says nothing sold when the count is a stated zero", () => {
    expect(exitEvidenceDetail("sale_unmeasured", null, 0)).toEqual({
      key: "exitEvidence.unmeasured.noSale",
    });
  });

  // No count at all is evidence nobody computed (an MTG printing with no
  // liquidity row, a Pokemon exit before backend 000716): saying "no copy has
  // sold" there would invent the fact.
  it("says nothing when the count is unknown", () => {
    expect(exitEvidenceDetail("sale_unmeasured", null, null)).toBeNull();
    expect(exitEvidenceDetail("sale_unmeasured", undefined, undefined)).toBeNull();
  });

  it("reports a zero quantity rather than dropping the date", () => {
    expect(exitEvidenceDetail("sale_unmeasured", "2026-10-01", null)).toEqual({
      key: "exitEvidence.unmeasured.lastSold",
      params: { date: "2026-10-01", qty: 0 },
    });
  });

  // A Pokemon TCGplayer exit carries its own sales line since backend 000716,
  // and Pokemon has no liquidity bar for the detail's wording to refer to.
  it("adds nothing beside an exit that shows its own sales", () => {
    const sales = exitSaleEvidence(4, 30, "2026-12-10", false);
    expect(exitEvidenceDetail("sale_unmeasured", "2026-12-10", 4, sales)).toBeNull();
  });

  it("has nothing to add for a measured exit", () => {
    expect(exitEvidenceDetail("sale_measured", "2026-10-09", 40)).toBeNull();
    expect(exitEvidenceDetail("bid", null, null)).toBeNull();
  });
});

describe("exitEvidenceTitleKey", () => {
  it("explains each marked exit and nothing else", () => {
    expect(exitEvidenceTitleKey("sale_unmeasured")).toBe("exitEvidence.unmeasured.title");
    expect(exitEvidenceTitleKey("sale_condition_stepped")).toBe("exitEvidence.stepped.title");
    expect(exitEvidenceTitleKey("sale_measured")).toBeNull();
    expect(exitEvidenceTitleKey(null)).toBeNull();
  });

  // A Pokemon TCGplayer exit is unmeasured (no comp spread) while its sales
  // line shows copies sold in 30 days, so "nothing shows this printing still
  // trades" would contradict the line under it.
  it("drops the no-recent-sale clause when the exit shows its own sales", () => {
    const sales = exitSaleEvidence(4, 30, "2026-12-10", false);
    expect(exitEvidenceTitleKey("sale_unmeasured", sales)).toBe("exitEvidence.unmeasured.withSalesTitle");
    expect(exitEvidenceTitleKey("sale_unmeasured", null)).toBe("exitEvidence.unmeasured.title");
    expect(exitEvidenceTitleKey("sale_condition_stepped", sales)).toBe("exitEvidence.stepped.title");
  });
});

describe("exitSalesTitleKey", () => {
  it("is neutral for an exit that is not thin", () => {
    const sales = exitSaleEvidence(9, 45, "2026-12-01", false)!;
    expect(exitSalesTitleKey("sale_measured", sales)).toBe("exitEvidence.sales.title");
    expect(exitSalesTitleKey("sale_condition_stepped", sales)).toBe("exitEvidence.sales.title");
  });

  // Only a non-stepped 130point exit ranks below a TCGplayer exit with recent
  // sales; a stepped exit already ranks after every sale of its tier, so the
  // ranking sentence would describe a move that never happens to it.
  it("keeps the ranking sentence for a thin 130point exit and leaves it off a stepped one", () => {
    const thin = exitSaleEvidence(2, 90, "2026-11-20", true)!;
    expect(exitSalesTitleKey("sale_measured", thin)).toBe("exitEvidence.sales.thinTitle");
    expect(exitSalesTitleKey("sale_condition_stepped", thin)).toBe("exitEvidence.sales.thinSteppedTitle");
  });
});

describe("exitSaleEvidence", () => {
  it("carries the count, window and newest sale", () => {
    expect(exitSaleEvidence(9, 45, "2026-12-01", false)).toEqual({
      count: 9,
      windowDays: 45,
      lastSaleDate: "2026-12-01",
      thin: false,
    });
  });

  // Thin is the backend's verdict (best_buy_thin, 000716), read as given.
  it("takes thin from the backend rather than recomputing it", () => {
    expect(exitSaleEvidence(2, 90, "2026-11-20", true)?.thin).toBe(true);
    expect(exitSaleEvidence(8, 180, "2026-08-02", true)?.thin).toBe(true);
    expect(exitSaleEvidence(4, 90, "2026-11-20", false)?.thin).toBe(false);
  });

  // A TCGplayer exit's count is copies sold in 30 days, and the 130point rule
  // is not about it: two copies a month is not a thin median.
  it("does not call a TCGplayer exit thin on its count", () => {
    expect(exitSaleEvidence(2, 30, "2026-12-10", false)?.thin).toBe(false);
    expect(exitSaleEvidence(1, 30, "2026-12-10", null)?.thin).toBe(false);
    expect(exitSaleEvidence(3, 30, "2026-12-10", undefined)?.thin).toBe(false);
  });

  it("shows nothing without both a count and a window", () => {
    expect(exitSaleEvidence(null, 45, "2026-12-01", false)).toBeNull();
    expect(exitSaleEvidence(5, null, "2026-12-01", false)).toBeNull();
    expect(exitSaleEvidence(undefined, undefined, undefined, undefined)).toBeNull();
  });
});
