import { describe, expect, it } from "vitest";
import {
  buildBulkSaleRequest,
  bulkSaleGrossUsd,
  bulkSaleLabel,
  grossUsdCents,
  type BulkSaleDraft,
} from "./bulk-sale-model";

const draft = (over: Partial<BulkSaleDraft> = {}): BulkSaleDraft => ({
  soldAt: "2026-12-09",
  customerId: 44,
  leg: "import",
  currency: "JPY",
  proceeds: "12550",
  fxRate: "0.0067",
  fees: "",
  cardCount: "251",
  platformLabel: " Bokurano buylist ",
  notes: "",
  tripId: 6,
  ...over,
});

describe("grossUsdCents", () => {
  it("rounds half away from zero like the database, not like binary floats", () => {
    // 650 * 0.0065 = 4.225 exactly, which Postgres rounds to 4.23; binary
    // float math holds 4.2249999... and rounds it down to 4.22.
    expect(Math.round(650 * 0.0065 * 100)).toBe(422);
    expect(grossUsdCents(650, 0.0065)).toBe(423);
    expect(grossUsdCents(12550, 0.0067)).toBe(8409);
  });

  it("is exact for a USD amount at a rate of 1", () => {
    expect(grossUsdCents(25.5, 1)).toBe(2550);
    expect(grossUsdCents(0.29, 1)).toBe(29);
  });

  it("uses the rate to 8 places, as fx_rate_used stores it", () => {
    expect(grossUsdCents(10000, 0.00616793)).toBe(6168);
  });
});

describe("buildBulkSaleRequest", () => {
  it("builds record_bulk_sale's named arguments for a JPY shop sale", () => {
    const request = buildBulkSaleRequest(draft());
    expect(request).toEqual({
      ok: true,
      grossUsd: 84.09,
      args: {
        p_sold_at: "2026-12-09",
        p_customer_id: 44,
        p_orig_currency: "JPY",
        p_proceeds_orig: 12550,
        p_fx_rate: 0.0067,
        p_fees_usd: 0,
        p_card_count: 251,
        p_leg: "import",
        p_trip_id: 6,
        p_platform_label: "Bokurano buylist",
        p_notes: null,
      },
    });
  });

  it("sends no rate for USD, whatever the rate box holds", () => {
    const request = buildBulkSaleRequest(draft({
      currency: "usd", proceeds: "40", fxRate: "0.0067", fees: "3.25", cardCount: "", tripId: null,
    }));
    expect(request.ok).toBe(true);
    if (!request.ok) return;
    expect(request.args.p_orig_currency).toBe("USD");
    expect(request.args.p_fx_rate).toBeNull();
    expect(request.args.p_fees_usd).toBe(3.25);
    expect(request.args.p_card_count).toBeNull();
    expect(request.args.p_trip_id).toBeNull();
    expect(request.grossUsd).toBe(40);
  });

  it.each([
    [{ soldAt: "" }, "date"],
    [{ customerId: null }, "customer"],
    [{ proceeds: "" }, "proceeds"],
    [{ proceeds: "0" }, "proceeds"],
    [{ proceeds: "-5" }, "proceeds"],
    [{ proceeds: "abc" }, "proceeds"],
    [{ fxRate: "" }, "fx"],
    [{ fxRate: "0" }, "fx"],
    [{ fees: "-1" }, "fees"],
    [{ fees: "x" }, "fees"],
    [{ cardCount: "0" }, "cardCount"],
    [{ cardCount: "2.5" }, "cardCount"],
    [{ proceeds: "0.01", fxRate: "0.0067" }, "zeroUsd"],
  ] as const)("refuses %o as %s", (over, problem) => {
    expect(buildBulkSaleRequest(draft(over))).toEqual({ ok: false, problem });
  });

  it("previews the same USD figure it books", () => {
    expect(bulkSaleGrossUsd(draft())).toBe(84.09);
    expect(bulkSaleGrossUsd(draft({ fxRate: "" }))).toBeNull();
    expect(bulkSaleGrossUsd(draft({ currency: "USD", proceeds: "12.5", fxRate: "" }))).toBe(12.5);
  });
});

describe("bulkSaleLabel", () => {
  const words = { bulk: "Bulk", cards: (n: number) => `${n} cards` };

  it("names the count and platform when known", () => {
    expect(bulkSaleLabel({ card_count: 251, platform_label: "Bokurano buylist" }, words))
      .toBe("Bulk · 251 cards · Bokurano buylist");
  });

  it("is just Bulk when nothing else is known or details have not loaded", () => {
    expect(bulkSaleLabel({ card_count: null, platform_label: "  " }, words)).toBe("Bulk");
    expect(bulkSaleLabel(undefined, words)).toBe("Bulk");
  });
});
