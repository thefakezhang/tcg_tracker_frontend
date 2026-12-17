// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "./LanguageContext";
import { CurrencyProvider } from "./CurrencyContext";
import { PriceCell } from "./columns";
import type { PriceEntry } from "./use-card-data";

// CurrencyProvider only reaches Supabase once a display currency is chosen;
// the default ("none") never does, but the client module still needs to load.
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));

function entry(overrides: Partial<PriceEntry> = {}): PriceEntry {
  return {
    price: 21.12,
    symbol: "$",
    currencyCode: "USD",
    normalizedPrice: 21.12,
    locationName: "collectr",
    marketRegion: "NA",
    ...overrides,
  };
}

function renderCell(e: PriceEntry | null) {
  return render(
    <LanguageProvider>
      <CurrencyProvider>
        <PriceCell entry={e} />
      </CurrencyProvider>
    </LanguageProvider>,
  );
}

afterEach(cleanup);

describe("PriceCell price-kind marker", () => {
  it("labels an estimate so a guess is never read as evidence", () => {
    renderCell(entry({ kind: "valuation" }));
    const marker = screen.getByText("est.");
    expect(marker.getAttribute("title")).toMatch(/estimate/i);
    expect(screen.getByText("$21.12")).toBeTruthy();
    expect(screen.getByText("collectr")).toBeTruthy();
    expect(screen.getByText("NA")).toBeTruthy();
  });

  it("labels a completed sale and a shop's offer", () => {
    renderCell(entry({ kind: "sold", locationName: "tcgplayer" }));
    expect(screen.getByText("sold").getAttribute("title")).toMatch(/completed sales/i);
    cleanup();
    renderCell(entry({ kind: "bid", locationName: "expedition_gaming" }));
    expect(screen.getByText("offer").getAttribute("title")).toMatch(/offer to buy/i);
  });

  it("shows no marker for an ask or for an entry that carries no kind", () => {
    renderCell(entry({ kind: "ask", locationName: "cardrush", marketRegion: "JP" }));
    for (const word of ["sold", "offer", "est."]) {
      expect(screen.queryByText(word)).toBeNull();
    }
    cleanup();
    renderCell(entry());
    for (const word of ["sold", "offer", "est."]) {
      expect(screen.queryByText(word)).toBeNull();
    }
  });

  it("renders a dash for a missing side", () => {
    renderCell(null);
    expect(screen.getByText("—")).toBeTruthy();
  });
});

describe("PriceCell exit evidence (#3270)", () => {
  it("marks a condition-stepped exit and says what it is", () => {
    renderCell(entry({ kind: "sold", evidence: "sale_condition_stepped", locationName: "130point" }));
    const marker = screen.getByText("MP step");
    expect(marker.getAttribute("title")).toMatch(/moderately-played step/i);
  });

  it("shows the sales an exit rests on, with the window and the newest sale", () => {
    renderCell(entry({
      kind: "sold", evidence: "sale_measured", locationName: "130point",
      saleCount: 9, saleWindowDays: 45, lastSaleDate: "2026-12-01",
    }));
    const line = screen.getByText(/^9 sold · 45d · last /);
    expect(line.className).toMatch(/text-muted-foreground/);
    expect(line.getAttribute("title")).toMatch(/9 in its 45-day window/);
  });

  it("shows a thin exit in amber rather than hiding it", () => {
    renderCell(entry({
      kind: "sold", evidence: "sale_measured", locationName: "130point",
      saleCount: 2, saleWindowDays: 90, lastSaleDate: null, thin: true,
    }));
    const line = screen.getByText("2 sold · 90d");
    expect(line.className).toMatch(/text-amber-600/);
    expect(line.getAttribute("title")).toMatch(/^Thin/);
  });

  // Thin is the backend's verdict on a 130point median. A TCGplayer exit's
  // two copies in 30 days are not a thin median and must not read as one.
  it("keeps a TCGplayer exit's sales neutral and drops the liquidity-bar wording", () => {
    renderCell(entry({
      kind: "sold", evidence: "sale_unmeasured", locationName: "tcgplayer",
      saleCount: 2, saleWindowDays: 30, lastSaleDate: "2026-12-10", qty30d: 2, thin: false,
    }));
    const line = screen.getByText(/^2 sold · 30d · last /);
    expect(line.className).toMatch(/text-muted-foreground/);
    expect(line.getAttribute("title")).not.toMatch(/^Thin/);
    const marker = screen.getByText("unverified");
    expect(marker.getAttribute("title")).not.toMatch(/liquidity bar/);
  });

  // A stepped exit is flagged when the 130point median under its MP step is
  // thin, but it never ranks below a TCGplayer exit on that account (it
  // already ranks after every sale of its tier), so its tooltip names the
  // median and stops.
  it("explains a thin stepped exit without the ranking sentence", () => {
    renderCell(entry({
      kind: "sold", evidence: "sale_condition_stepped", locationName: "130point",
      saleCount: 3, saleWindowDays: 180, lastSaleDate: null, thin: true,
    }));
    const line = screen.getByText("3 sold · 180d");
    expect(line.className).toMatch(/text-amber-600/);
    const title = line.getAttribute("title") ?? "";
    expect(title).toBe("Thin: the 130point median this MP step is taken from rests on 3 sales over 180 days.");
    expect(title).not.toMatch(/ranks below/);
  });

  it("keeps the ranking sentence on a thin 130point exit that is not stepped", () => {
    renderCell(entry({
      kind: "sold", evidence: "sale_measured", locationName: "130point",
      saleCount: 3, saleWindowDays: 180, lastSaleDate: null, thin: true,
    }));
    expect(screen.getByText("3 sold · 180d").getAttribute("title")).toMatch(/ranks below a TCGplayer exit with recent sales/);
  });

  // The unmeasured title's "nothing shows this printing still trades - no
  // recent sale" contradicts a line reading "4 sold · 30d" under it.
  it("does not say nothing trades beside an unmeasured exit that shows its sales", () => {
    renderCell(entry({
      kind: "sold", evidence: "sale_unmeasured", locationName: "tcgplayer",
      saleCount: 4, saleWindowDays: 30, lastSaleDate: "2026-12-10", qty30d: 4, thin: false,
    }));
    const title = screen.getByText("unverified").getAttribute("title") ?? "";
    expect(title).not.toMatch(/still trades|no recent sale/);
    expect(title).toMatch(/no comp spread backs this price/);
  });

  it("keeps the no-recent-sale title where no sales line is shown", () => {
    renderCell(entry({ kind: "sold", evidence: "sale_unmeasured", locationName: "tcgplayer", qty30d: 0 }));
    expect(screen.getByText("unverified").getAttribute("title")).toMatch(/nothing shows this printing still trades/);
  });

  it("does not claim nothing sold when the count is unknown", () => {
    renderCell(entry({ kind: "sold", evidence: "sale_unmeasured", locationName: "tcgplayer" }));
    expect(screen.getByText("unverified").getAttribute("title")).not.toMatch(/No copy has sold/);
  });

  it("shows nothing for an exit with no published count", () => {
    renderCell(entry({ kind: "sold", evidence: "sale_measured", locationName: "130point", lastSaleDate: "2026-12-01" }));
    expect(screen.queryByText(/ sold · /)).toBeNull();
  });
});
