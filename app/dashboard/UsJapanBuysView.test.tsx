// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SWRConfig } from "swr";

import { formatJpy } from "@/lib/money";
import { US_JP_BUILD_COLS, US_JP_BUY_COLS, type UsJpBuildRow, type UsJpBuyRow } from "./mtg-us-jp-buys";
import {
  ALL_ROWS,
  BIG_CARD_OLD_BID,
  BUILT_AT,
  CENSORED_ROW,
  CHEAP_ROW,
  HELD_ROWS,
  LISTED_ROWS,
  NO_SALE_ROW,
  TAX_EXEMPT_BUILD,
  TAX_EXEMPT_ROW,
  buildRow,
  buyRow,
} from "./mtg-us-jp-buys.test-fixtures";

// Most tests read the key and its parameters, so they do not move with the
// wording. With `english` set the real English strings are rendered instead,
// for the tests that are about the wording itself.
const i18n = vi.hoisted(() => ({ english: false }));

vi.mock("@/lib/i18n", async () => {
  const en = (await vi.importActual<{ default: Record<string, string> }>("@/lib/i18n/en")).default;
  return {
    useTranslation: () => ({
      t: (key: string, params?: Record<string, string | number>) => {
        if (i18n.english) return (en[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(params?.[k] ?? `{${k}}`));
        return params ? `${key}:${Object.values(params).join(",")}` : key;
      },
      language: "en",
    }),
  };
});

// The two reads the view makes, answered as PostgREST would. `rows` is paged
// through the real selectAll, so the fake honours order() and range().
const db: {
  builds: { data: UsJpBuildRow[] | null; error: { code: string; message: string } | null };
  rows: UsJpBuyRow[];
  selects: Record<string, string>;
} = { builds: { data: [], error: null }, rows: [], selects: {} };

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => ({
      select: (cols: string) => {
        db.selects[table] = cols;
        if (table === "mtg_us_jp_buy_builds") {
          return { order: () => ({ limit: async () => db.builds }) };
        }
        return {
          eq: (col: keyof UsJpBuyRow, value: unknown) => {
            const matched = db.rows.filter((r) => r[col] === value).sort((a, b) => a.card_id - b.card_id);
            const builder = {
              order: () => builder,
              range: async (from: number, to: number) => ({ data: matched.slice(from, to + 1), error: null }),
            };
            return builder;
          },
        };
      },
    }),
  }),
}));

import UsJapanBuysView from "./UsJapanBuysView";

const HOUR_MS = 3_600_000;
const scrollIntoView = vi.fn();

function renderView() {
  // A cache of its own per render: SWR would otherwise hand one test's build
  // to the next.
  return render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, errorRetryCount: 0 }}>
      <UsJapanBuysView />
    </SWRConfig>,
  );
}

function serve(build: UsJpBuildRow | null, rows: UsJpBuyRow[] = []) {
  db.builds = { data: build ? [build] : [], error: null };
  db.rows = rows;
}

const rowNames = (table: HTMLElement) =>
  within(table).queryAllByTestId("us-jp-buys-row").map((r) => r.querySelector("span.font-medium")?.textContent);

beforeEach(() => {
  db.selects = {};
  i18n.english = false;
  // An hour after the build, whenever the suite runs.
  vi.spyOn(Date, "now").mockReturnValue(Date.parse(BUILT_AT) + HOUR_MS);
  Element.prototype.scrollIntoView = scrollIntoView;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { cb(0); return 0; });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  scrollIntoView.mockReset();
});

describe("UsJapanBuysView before the first build", () => {
  it("loads without an error while the tables do not exist yet", async () => {
    // What the API answers today, before backend migration 000717.
    db.builds = {
      data: null,
      error: { code: "PGRST205", message: "Could not find the table 'public.mtg_us_jp_buy_builds' in the schema cache" },
    };
    renderView();
    expect((await screen.findByTestId("us-jp-buys-empty")).textContent).toBe("usJpBuys.empty");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByTestId("us-jp-buys-table")).toBeNull();
    // The rows are never asked for.
    expect(Object.keys(db.selects)).toEqual(["mtg_us_jp_buy_builds"]);
  });

  it("says no build has been written when the table is there and empty", async () => {
    serve(null);
    renderView();
    expect((await screen.findByTestId("us-jp-buys-empty")).textContent).toBe("usJpBuys.empty");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps any other failure an error", async () => {
    db.builds = { data: null, error: { code: "42501", message: "permission denied for table mtg_us_jp_buy_builds" } };
    renderView();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByTestId("us-jp-buys-empty")).toBeNull();
  });
});

describe("UsJapanBuysView with a build", () => {
  it("reads the newest build, then its rows by build id with the module's column lists", async () => {
    serve(buildRow(), [...ALL_ROWS, buyRow({ build_id: 11, card_id: 999, name: "FROM AN OLDER BUILD" })]);
    renderView();
    const table = await screen.findByTestId("us-jp-buys-table");
    expect(db.selects).toEqual({ mtg_us_jp_buy_builds: US_JP_BUILD_COLS, mtg_us_jp_buys_v: US_JP_BUY_COLS });
    expect(table.textContent).not.toContain("FROM AN OLDER BUILD");
  });

  it("shows every row that clears by default, the cheapest entry included, and no held row", async () => {
    serve(buildRow(), ALL_ROWS);
    renderView();
    const table = await screen.findByTestId("us-jp-buys-table");
    // Sorted by posted spread.
    expect(rowNames(table)).toEqual(["LANTERN TYRANT", "AMBER CLOCKWORK SAGE", "LANTERN TYRANT", "MOSSGLASS SPRITE"]);
    expect(screen.getByTestId("us-jp-buys-showing").textContent).toBe("usJpBuys.showing:4,4");
    expect(table.textContent).toContain("$1.20");
    expect(screen.queryByTestId("us-jp-buys-shown-totals")).toBeNull();
    // Held rows are out of the page until asked for.
    expect(screen.queryByTestId("us-jp-buys-held-table")).toBeNull();
    expect(screen.queryByText("VOID PEARL")).toBeNull();
    expect(screen.getByRole("button", { name: "usJpBuys.aloneOnly:2" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("summarises the build with its time and rules version", async () => {
    serve(buildRow(), ALL_ROWS);
    renderView();
    const summary = await screen.findByTestId("us-jp-buys-summary");
    const text = summary.textContent ?? "";
    expect(text).toContain("usJpBuys.statAlone:2");
    for (const figure of ["$188", "$322", "+$134", "+$109", "+$50"]) expect(text).toContain(figure);
    expect(screen.getByTestId("us-jp-buys-rules").textContent).toBe("usJpBuys.rules:fixture-v1");
    expect(text).toContain("usJpBuys.candidates:50,000");
    const built = screen.getByTestId("us-jp-buys-built");
    expect(built.textContent).toMatch(/^usJpBuys\.built:/);
    expect(built.textContent).not.toContain("usJpBuys.buildStale");
    expect(screen.queryByTestId("us-jp-buys-mismatch")).toBeNull();
  });

  it("marks a build more than 30 hours old", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(BUILT_AT) + 31 * HOUR_MS);
    serve(buildRow(), ALL_ROWS);
    renderView();
    const built = await screen.findByTestId("us-jp-buys-built");
    expect(built.textContent).toContain("usJpBuys.buildStale:30");
    expect(built.className).toContain("text-amber-600");
  });

  it("narrows to rows that clear bought alone only when asked, from lines to lines_alone", async () => {
    serve(buildRow(), ALL_ROWS);
    renderView();
    const table = await screen.findByTestId("us-jp-buys-table");
    expect(within(table).getAllByTestId("us-jp-buys-row")).toHaveLength(buildRow().lines);
    fireEvent.click(screen.getByRole("button", { name: "usJpBuys.aloneOnly:2" }));
    expect(within(table).getAllByTestId("us-jp-buys-row")).toHaveLength(buildRow().lines_alone);
    expect(rowNames(table)).toEqual(["AMBER CLOCKWORK SAGE", "LANTERN TYRANT"]);
    expect(screen.getByTestId("us-jp-buys-showing").textContent).toBe("usJpBuys.showing:2,4");
    // Landed 52.50 + 31.50, posted 97.50 + 65.00, and so on.
    expect(screen.getByTestId("us-jp-buys-shown-totals").textContent).toBe("usJpBuys.shownTotals:$84,$163,+$79,+$62,+$33");
  });

  it("filters by exit shop, finish and search", async () => {
    serve(buildRow(), ALL_ROWS);
    renderView();
    const table = await screen.findByTestId("us-jp-buys-table");
    const shops = screen.getByRole("group", { name: "usJpBuys.shops" });
    expect(within(shops).getAllByRole("button").map((b) => b.textContent)).toEqual(["usJpBuys.allShops4", "Cardrush2", "Hareruya2"]);
    fireEvent.click(within(shops).getByRole("button", { name: /Hareruya/ }));
    expect(rowNames(table)).toEqual(["LANTERN TYRANT", "MOSSGLASS SPRITE"]);
    fireEvent.change(screen.getByLabelText("usJpBuys.finish"), { target: { value: "foil" } });
    expect(rowNames(table)).toEqual(["LANTERN TYRANT"]);
    fireEvent.change(screen.getByLabelText("usJpBuys.searchPlaceholder"), { target: { value: "nothing like this" } });
    expect(table.textContent).toContain("usJpBuys.noMatch");
  });

  it("sorts by the bid held longest", async () => {
    serve(buildRow(), ALL_ROWS);
    renderView();
    const table = await screen.findByTestId("us-jp-buys-table");
    fireEvent.change(screen.getByLabelText("usJpBuys.sort"), { target: { value: "held" } });
    expect(rowNames(table)).toEqual(["LANTERN TYRANT", "MOSSGLASS SPRITE", "AMBER CLOCKWORK SAGE", "LANTERN TYRANT"]);
  });

  it("shows the exit bid, the other shop's bid, the entry and its source, cost, spreads and cushion on a row", async () => {
    serve(buildRow(), [CHEAP_ROW]);
    renderView();
    const row = within(await screen.findByTestId("us-jp-buys-table")).getByTestId("us-jp-buys-row");
    const text = row.textContent ?? "";
    // Language and finish beside the name; set and number under it.
    expect(within(row).getByTestId("mtg-language-badge").textContent).toBe("EN");
    expect(within(row).queryByTestId("mtg-foil-badge")).toBeNull();
    expect(text).toContain("ZZB #045");
    // Exit shop, linked to the bid page, in yen and dollars.
    const link = within(row).getByRole("link", { name: /Hareruya/ });
    expect(link.getAttribute("href")).toBe(CHEAP_ROW.bid_listing_url);
    expect(link.getAttribute("rel")).toBe("noreferrer");
    expect(text).toContain(formatJpy(500));
    expect(text).toContain("$3.25");
    expect(within(row).getByTestId("us-jp-buys-bid-held").textContent).toBe("usJpBuys.bidHeld:27");
    expect(within(row).getByTestId("us-jp-buys-bid-change").textContent).toBe(`usJpBuys.changeCut:${formatJpy(900)},usJpBuys.agoDays:2`);
    expect(within(row).getByTestId("us-jp-buys-other-bid").textContent).toBe(`usJpBuys.otherBid:Cardrush,${formatJpy(300)}`);
    // The read time is set against the build: 25.5 hours before it, not stale.
    const read = within(row).getByTestId("us-jp-buys-bid-read");
    expect(read.textContent).toMatch(/^usJpBuys\.readBefore:.+,26$/);
    expect(read.getAttribute("data-stale")).toBe("false");
    expect(read.className).not.toContain("text-amber-600");
    // Entry and its source, in the wide column and in the phone line.
    const entry = within(row).getByTestId("us-jp-buys-entry");
    expect(entry.textContent).toContain("$1.20");
    expect(entry.textContent).toContain("usJpBuys.entrySoldMedian:7");
    expect(entry.textContent).toContain("usJpBuys.latestSold:$1.15");
    expect(entry.textContent).toContain("usJpBuys.lowestListing:$1.05");
    expect(entry.textContent).toContain("usJpBuys.lowestShipped:$2.59");
    expect(entry.textContent).toContain("usJpBuys.medianListing:$1.35");
    expect(entry.textContent).toContain("usJpBuys.sales60d:14");
    expect(entry.textContent).toContain("usJpBuys.copies:55,30");
    expect(within(entry).getByRole("link", { name: /TCGplayer/ }).getAttribute("href")).toBe("https://www.tcgplayer.com/product/100002");
    // The entry's read is set against the build like the bid's: 18 hours before it.
    const entryRead = within(entry).getByTestId("us-jp-buys-entry-read");
    expect(entryRead.textContent).toMatch(/^usJpBuys\.readBefore:.+,18$/);
    expect(entryRead.getAttribute("data-stale")).toBe("false");
    // The other shop's bid was read in time: plain, with its read in the title.
    const other = within(row).getByTestId("us-jp-buys-other-bid");
    expect(other.getAttribute("data-stale")).toBe("false");
    expect(other.getAttribute("title")).toMatch(/^usJpBuys\.readBefore:.+,3$/);
    expect(entry.className).toContain("hidden");
    expect(entry.className).toContain("md:block");
    const short = within(row).getByTestId("us-jp-buys-entry-short");
    expect(short.textContent).toBe("usJpBuys.entryShort:$1.20,usJpBuys.entrySoldMedian:7");
    expect(short.className).toContain("md:hidden");
    // Landed cost in a basket and alone, the multiple and the cushion.
    expect(text).toContain("usJpBuys.landed:$1.26");
    expect(text).toContain("usJpBuys.landedAlone:$2.72");
    expect(text).toContain("usJpBuys.multiple:2.58");
    expect(text).toContain("usJpBuys.cushion:41.8");
    // Posted spread, at the shop's paid share, and after a four-week hold.
    expect(within(row).getByTestId("us-jp-buys-spread").textContent).toBe("usJpBuys.spread +$1.99");
    const today = within(row).getByTestId("us-jp-buys-today");
    // The share and the retention are the fixtures' invented ones, read from the row.
    expect(today.textContent).toBe("usJpBuys.today:95 +$1.83");
    expect(today.getAttribute("title")).toBe("usJpBuys.todayTitle:95");
    const trip = within(row).getByTestId("us-jp-buys-trip");
    expect(trip.textContent).toBe("usJpBuys.trip +$1.21");
    expect(trip.getAttribute("title")).toBe("usJpBuys.tripTitle:80,95");
    // Labels: needs a basket, never "clears alone".
    expect(within(row).getAllByTestId("us-jp-buys-label").map((b) => b.textContent)).toEqual([
      "usJpBuys.labelNeedsBasket", "usJpBuys.labelWideCushion", "usJpBuys.labelBidCut",
    ]);
    expect(within(row).queryByTestId("us-jp-buys-clears-alone")).toBeNull();
    expect(within(row).queryByTestId("us-jp-buys-new")).toBeNull();
  });

  it("marks a censored bid run as a minimum and says when a shop has no other bid", async () => {
    serve(buildRow({ lines: 1, lines_alone: 0, held: 0 }), [CENSORED_ROW]);
    renderView();
    const row = within(await screen.findByTestId("us-jp-buys-table")).getByTestId("us-jp-buys-row");
    const heldFor = within(row).getByTestId("us-jp-buys-bid-held");
    expect(heldFor.textContent).toBe("usJpBuys.bidHeldMin:58");
    expect(heldFor.getAttribute("title")).toBe("usJpBuys.heldMinTitle");
    // The row has the change time the backend writes for such a run, and the
    // page still claims no posting date for it.
    expect(CENSORED_ROW.bid_changed_at).toBe(CENSORED_ROW.bid_held_since);
    expect(within(row).queryByTestId("us-jp-buys-bid-change")).toBeNull();
    expect(within(row).getByTestId("us-jp-buys-other-bid").textContent).toBe("usJpBuys.otherNone");
    expect(within(row).getByTestId("mtg-foil-badge")).toBeTruthy();
    // The entry is the lowest listing; the sold median stays beside it.
    const entry = within(row).getByTestId("us-jp-buys-entry");
    expect(entry.textContent).toContain("usJpBuys.entryLowestListing");
    expect(entry.textContent).toContain("usJpBuys.soldMedian:$95.00,14");
    expect(entry.textContent).not.toContain("usJpBuys.medianListing");
    // The stored cushion is a percent already: 1.06, not 106.
    expect(row.textContent).toContain("usJpBuys.cushion:1.1");
    expect(row.textContent).not.toContain("usJpBuys.cushion:106");
    expect(row.textContent).toContain("usJpBuys.landedAloneNone");
  });

  it("words a bid that has stood since the archive began as a minimum and never as posted then", async () => {
    i18n.english = true;
    const known = buyRow({ card_id: 2, bid_held_since: "2026-05-29T02:00:00.000000+00:00", bid_changed_at: "2026-05-29T02:00:00.000000+00:00", bid_prev_jpy: null, bid_held_censored: false });
    serve(buildRow({ lines: 2, lines_alone: 1, held: 0 }), [CENSORED_ROW, known]);
    renderView();
    const rows = within(await screen.findByTestId("us-jp-buys-table")).getAllByTestId("us-jp-buys-row");
    const censored = rows.find((r) => r.textContent?.includes("LANTERN TYRANT"))!;
    expect(within(censored).getByTestId("us-jp-buys-bid-held").textContent).toBe("held 58+ days");
    expect(within(censored).queryByTestId("us-jp-buys-bid-change")).toBeNull();
    expect(censored.textContent).not.toMatch(/posted/i);
    // A run with a known start and no price before it is a posting date.
    const posted = rows.find((r) => r.textContent?.includes("AMBER CLOCKWORK SAGE"))!;
    expect(within(posted).getByTestId("us-jp-buys-bid-held").textContent).toBe("held 12 days");
    expect(within(posted).getByTestId("us-jp-buys-bid-change").textContent).toBe("posted 12 days ago");
  });

  it("marks an old US entry read and an old bid at the other shop, each with its hours before the build", async () => {
    const old = buyRow({
      entry_observed_at: "2026-06-06T03:00:00.400000+00:00",
      other_bid_observed_at: "2026-06-08T00:36:00.000000+00:00",
    });
    serve(buildRow({ lines: 1, lines_alone: 1, held: 0 }), [old]);
    renderView();
    const row = within(await screen.findByTestId("us-jp-buys-table")).getByTestId("us-jp-buys-row");
    const entryRead = within(row).getByTestId("us-jp-buys-entry-read");
    expect(entryRead.textContent).toMatch(/^usJpBuys\.readBefore:.+,96$/);
    expect(entryRead.getAttribute("data-stale")).toBe("true");
    expect(entryRead.className).toContain("text-amber-600");
    expect(entryRead.getAttribute("title")).toBe("usJpBuys.inputStaleTitle:48");
    const other = within(row).getByTestId("us-jp-buys-other-bid");
    expect(other.textContent).toBe(`usJpBuys.otherBidOld:Hareruya,${formatJpy(11000)},50`);
    expect(other.getAttribute("data-stale")).toBe("true");
    expect(other.className).toContain("text-amber-600");
  });

  it("labels a row that clears alone, a new row, a median-listing entry and a label it does not know", async () => {
    serve(buildRow({ lines: 2, lines_alone: 2, held: 0 }), [
      buyRow({ labels: ["new_bid", "untitled_link"] }),
      NO_SALE_ROW,
    ]);
    renderView();
    const [sage, tyrant] = within(await screen.findByTestId("us-jp-buys-table")).getAllByTestId("us-jp-buys-row");
    expect(within(sage).getByTestId("us-jp-buys-clears-alone").textContent).toBe("usJpBuys.clearsAlone");
    expect(within(sage).getByTestId("us-jp-buys-new").textContent).toBe("usJpBuys.new");
    expect(within(sage).getAllByTestId("us-jp-buys-label").map((b) => b.textContent)).toEqual(["usJpBuys.labelNewBid", "untitled_link"]);
    expect(within(sage).getByTestId("us-jp-buys-bid-change").textContent).toBe(`usJpBuys.changeRaised:${formatJpy(12000)},usJpBuys.agoDays:6`);
    expect(sage.textContent).toContain("ZZA #212 · full art");

    expect(within(tyrant).getByTestId("us-jp-buys-entry").textContent).toContain("usJpBuys.entryMedianListing");
    // A median-listing entry always carries the median listing it rests on.
    expect(within(tyrant).getByTestId("us-jp-buys-entry").textContent).toContain("usJpBuys.medianListing:$30.00");
    // No history for this row: no days held and no change.
    expect(within(tyrant).queryByTestId("us-jp-buys-bid-held")).toBeNull();
    expect(within(tyrant).queryByTestId("us-jp-buys-bid-change")).toBeNull();
    // No product id: no TCGplayer link.
    expect(within(tyrant).queryByRole("link", { name: /TCGplayer/ })).toBeNull();
    const caution = within(tyrant).getAllByTestId("us-jp-buys-label").filter((b) => b.className.includes("text-amber-600"));
    expect(caution.map((b) => b.textContent)).toEqual(["usJpBuys.labelCardrushFoil", "usJpBuys.labelNoRecentSale"]);
  });

  it("does not link a bid page that is not https", async () => {
    serve(buildRow({ lines: 1, lines_alone: 1, held: 0 }), [buyRow({ bid_listing_url: "javascript:alert(1)" })]);
    renderView();
    const row = within(await screen.findByTestId("us-jp-buys-table")).getByTestId("us-jp-buys-row");
    expect(within(row).queryByRole("link", { name: /Cardrush/ })).toBeNull();
    expect(row.textContent).toContain("Cardrush");
  });

  it("raises a banner per shop and language with held rows and shows them on request", async () => {
    serve(buildRow(), ALL_ROWS);
    renderView();
    const banners = await screen.findAllByTestId("us-jp-buys-held-banner");
    // Hareruya English: a guard holds two rows. Hareruya Japanese: stale bids hold two.
    expect(banners.map((b) => b.getAttribute("data-stale"))).toEqual(["false", "true"]);
    expect(banners[0].textContent).toContain("usJpBuys.guardBanner:Hareruya cardLanguage.en,2");
    expect(banners[0].className).not.toContain("border-amber-500");
    expect(banners[1].textContent).toContain("usJpBuys.staleBanner:Hareruya cardLanguage.jp,50,2");
    expect(banners[1].className).toContain("border-amber-500");
    expect(screen.queryByTestId("us-jp-buys-held-table")).toBeNull();

    fireEvent.click(within(banners[1]).getByRole("button", { name: "usJpBuys.heldShow" }));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    // The banner's control opens the rows that banner counts, and only those.
    let groups = screen.getAllByTestId("us-jp-buys-held-group");
    expect(groups.map((g) => g.getAttribute("data-reason"))).toEqual(["bid_stale"]);
    expect(screen.getByTestId("us-jp-buys-held-scope").textContent).toBe("usJpBuys.heldScope:Hareruya cardLanguage.jp,2");
    expect(screen.getByRole("button", { name: `usJpBuys.heldToggle:${HELD_ROWS.length}` }).getAttribute("aria-expanded")).toBe("true");
    // From there, every held row is one press away.
    fireEvent.click(screen.getByRole("button", { name: "usJpBuys.heldScopeClear" }));
    expect(screen.queryByTestId("us-jp-buys-held-scope")).toBeNull();
    groups = screen.getAllByTestId("us-jp-buys-held-group");
    expect(groups.map((g) => g.getAttribute("data-reason"))).toEqual(["bid_stale", "bid_over_3x", "big_card"]);
    expect(groups[0].textContent).toContain("usJpBuys.heldStale");
    expect(groups[0].textContent).toContain("usJpBuys.heldStaleHint");
    expect(rowNames(groups[0])).toEqual(["HOLLOW ORACLE", "TIDEBOUND KEEP"]);
    // A row held for a stale bid shows the read against the build, in amber.
    const read = within(groups[0]).getAllByTestId("us-jp-buys-bid-read")[0];
    expect(read.textContent).toMatch(/^usJpBuys\.readBefore:.+,50$/);
    expect(read.getAttribute("data-stale")).toBe("true");
    // The listed table still holds only listed rows.
    expect(within(screen.getByTestId("us-jp-buys-table")).getAllByTestId("us-jp-buys-row")).toHaveLength(LISTED_ROWS.length);
  });

  it("opens the held rows from a guard banner too, when no bid is stale", async () => {
    const fresh = (buildRow().series as { stale: boolean }[]).filter((s) => !s.stale);
    serve(buildRow({ series: fresh, held: 2 }), ALL_ROWS.filter((r) => r.held_reason !== "bid_stale"));
    renderView();
    const banners = await screen.findAllByTestId("us-jp-buys-held-banner");
    expect(banners).toHaveLength(1);
    expect(banners[0].getAttribute("data-stale")).toBe("false");
    fireEvent.click(within(banners[0]).getByRole("button", { name: "usJpBuys.heldShow" }));
    expect(screen.getAllByTestId("us-jp-buys-held-group").map((g) => g.getAttribute("data-reason"))).toEqual(["bid_over_3x", "big_card"]);
  });

  it("opens every row a banner counts, whatever the list's filters are", async () => {
    serve(buildRow(), ALL_ROWS);
    renderView();
    const table = await screen.findByTestId("us-jp-buys-table");
    // Three filters that between them match no held row: Cardrush only,
    // clears bought alone, and a search for a listed card.
    fireEvent.click(within(screen.getByRole("group", { name: "usJpBuys.shops" })).getByRole("button", { name: /Cardrush/ }));
    fireEvent.click(screen.getByRole("button", { name: "usJpBuys.aloneOnly:2" }));
    fireEvent.change(screen.getByLabelText("usJpBuys.searchPlaceholder"), { target: { value: "amber" } });
    expect(rowNames(table)).toEqual(["AMBER CLOCKWORK SAGE"]);

    const banners = screen.getAllByTestId("us-jp-buys-held-banner");
    // The banners count every held row at their shop and language.
    expect(banners[0].textContent).toContain("usJpBuys.guardBanner:Hareruya cardLanguage.en,2");
    expect(banners[1].textContent).toContain("usJpBuys.staleBanner:Hareruya cardLanguage.jp,50,2");
    for (const [banner, names] of [[banners[0], ["AMBER CLOCKWORK SAGE", "VOID PEARL"]], [banners[1], ["HOLLOW ORACLE", "TIDEBOUND KEEP"]]] as const) {
      fireEvent.click(within(banner).getByRole("button", { name: "usJpBuys.heldShow" }));
      const held = screen.getByTestId("us-jp-buys-held");
      expect(within(held).getAllByTestId("us-jp-buys-row").map((r) => r.querySelector("span.font-medium")?.textContent)).toEqual(names);
      expect(within(held).queryByTestId("us-jp-buys-held-filtered")).toBeNull();
    }
    // The list keeps its filters.
    expect(rowNames(table)).toEqual(["AMBER CLOCKWORK SAGE"]);

    // Opened from the Held back control instead, the held rows follow the
    // filters, and the page says how many of them that leaves.
    const toggle = screen.getByRole("button", { name: `usJpBuys.heldToggle:${HELD_ROWS.length}` });
    fireEvent.click(toggle);
    expect(screen.queryByTestId("us-jp-buys-held-table")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByTestId("us-jp-buys-held-filtered").textContent).toBe(`usJpBuys.heldFiltered:0,${HELD_ROWS.length}`);
    expect(screen.queryByTestId("us-jp-buys-held-scope")).toBeNull();
    expect(screen.queryByTestId("us-jp-buys-held-table")).toBeNull();
    fireEvent.change(screen.getByLabelText("usJpBuys.searchPlaceholder"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "usJpBuys.aloneOnly:2" }));
    fireEvent.click(within(screen.getByRole("group", { name: "usJpBuys.shops" })).getByRole("button", { name: /Hareruya/ }));
    expect(screen.queryByTestId("us-jp-buys-held-filtered")).toBeNull();
    expect(within(screen.getByTestId("us-jp-buys-held")).getAllByTestId("us-jp-buys-row")).toHaveLength(HELD_ROWS.length);
  });

  it("offers a shop whose rows are all held as a filter, at zero listed rows", async () => {
    const cardrushOnly = LISTED_ROWS.filter((r) => r.exit_shop === "cardrush");
    serve(buildRow({ lines: 2, lines_alone: 2 }), [...cardrushOnly, ...HELD_ROWS]);
    renderView();
    await screen.findByTestId("us-jp-buys-table");
    const shops = screen.getByRole("group", { name: "usJpBuys.shops" });
    expect(within(shops).getAllByRole("button").map((b) => b.textContent)).toEqual(["usJpBuys.allShops2", "Cardrush2", "Hareruya0"]);
    fireEvent.click(within(shops).getByRole("button", { name: /Cardrush/ }));
    fireEvent.click(screen.getByRole("button", { name: `usJpBuys.heldToggle:${HELD_ROWS.length}` }));
    expect(screen.getByTestId("us-jp-buys-held-filtered").textContent).toBe(`usJpBuys.heldFiltered:0,${HELD_ROWS.length}`);
    fireEvent.click(within(shops).getByRole("button", { name: /Hareruya/ }));
    expect(within(screen.getByTestId("us-jp-buys-held")).getAllByTestId("us-jp-buys-row")).toHaveLength(HELD_ROWS.length);
  });

  it("words a series read in time with some old bids apart from a series that is stale as a whole", async () => {
    i18n.english = true;
    // A pass wrote only part of Hareruya English: the series was read 25.5
    // hours before the build, 40 of its bids are past the line, and one
    // clearing row rests on a bid read 98 hours before the build.
    const series = (buildRow().series as Record<string, unknown>[]).map((s) =>
      s.shop === "hareruya_mtg" && s.language === "en" && s.foil === false ? { ...s, stale_bids: 40, held_stale_rows: 1 } : s);
    const onOldBid = buyRow({ card_id: 9, name: "BRASS ORCHARD WARDEN", held_reason: "bid_stale", exit_shop: "hareruya_mtg", bid_observed_at: "2026-06-06T01:00:00.400000+00:00" });
    serve(buildRow({ series, held: 3 }), [...LISTED_ROWS, onOldBid, ...HELD_ROWS.filter((r) => r.held_reason === "bid_stale")]);
    renderView();
    const banners = await screen.findAllByTestId("us-jp-buys-held-banner");
    expect(banners.map((b) => [b.getAttribute("data-stale"), b.getAttribute("data-series-stale")])).toEqual([["true", "false"], ["true", "true"]]);
    expect(banners[0].textContent).toContain(
      "Hareruya English: some bids were read more than 36 h before this build, the oldest 98 h before it. Rows held back: 1.",
    );
    // It never gives the old bid's age as the series' read time.
    expect(banners[0].textContent).not.toContain("were last read");
    expect(banners[0].className).toContain("border-amber-500");
    // The chip beside it shows the series' own read and its count of old bids.
    const chip = screen.getAllByTestId("us-jp-buys-series").find((c) => c.textContent?.includes("Hareruya English"))!;
    expect(within(chip).getByTestId("us-jp-buys-series-part-stale").textContent).toBe("40 bids over 36 h old");
    // The series that missed its pass as a whole keeps its own wording.
    expect(banners[1].textContent).toContain("Hareruya Japanese bids were last read 50 h before this build. Rows held back: 2.");
  });

  it("does not badge a held row New, though it was first stored in this build", async () => {
    const heldToday = { ...HELD_ROWS[0], first_seen_at: BUILT_AT };
    serve(buildRow({ lines: 1, lines_alone: 1, held: 1 }), [buyRow(), heldToday]);
    renderView();
    const table = await screen.findByTestId("us-jp-buys-table");
    // The listed row first stored in this build is badged, with what the badge means.
    const badge = within(table).getByTestId("us-jp-buys-new");
    expect(badge.getAttribute("title")).toBe("usJpBuys.newHint");
    fireEvent.click(screen.getByRole("button", { name: "usJpBuys.heldToggle:1" }));
    const held = screen.getByTestId("us-jp-buys-held-table");
    expect(within(held).getAllByTestId("us-jp-buys-row")).toHaveLength(1);
    expect(within(held).queryByTestId("us-jp-buys-new")).toBeNull();
  });

  it("puts a stale series and its guard-held rows on one banner", async () => {
    const guardAtJp = buyRow({ card_id: 8, held_reason: "bid_over_own_ask", exit_shop: "hareruya_mtg", language: "jp" });
    const rows = [...LISTED_ROWS, ...HELD_ROWS.filter((r) => r.held_reason === "bid_stale"), guardAtJp];
    serve(buildRow({ held: 3 }), rows);
    renderView();
    const banners = await screen.findAllByTestId("us-jp-buys-held-banner");
    expect(banners).toHaveLength(1);
    expect(banners[0].textContent).toContain("usJpBuys.staleBanner:Hareruya cardLanguage.jp,50,2 usJpBuys.guardBannerAlso:1");
  });

  it("marks the old bid a held big card rests on, and not a fresh one", async () => {
    serve(buildRow({ held: 5 }), [...ALL_ROWS, BIG_CARD_OLD_BID]);
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "usJpBuys.heldToggle:5" }));
    const big = screen.getAllByTestId("us-jp-buys-held-group").find((g) => g.getAttribute("data-reason") === "big_card")!;
    expect(big.textContent).toContain("usJpBuys.heldBigCardHint:36");
    const [pearl, opal] = within(big).getAllByTestId("us-jp-buys-row");
    expect(pearl.textContent).toContain("VOID PEARL");
    const fresh = within(pearl).getByTestId("us-jp-buys-bid-read");
    expect(fresh.getAttribute("data-stale")).toBe("false");
    expect(fresh.getAttribute("title")).toBeNull();
    expect(opal.textContent).toContain("VOID OPAL");
    const old = within(opal).getByTestId("us-jp-buys-bid-read");
    expect(old.textContent).toMatch(/^usJpBuys\.readBefore:.+,50$/);
    expect(old.getAttribute("data-stale")).toBe("true");
    expect(old.className).toContain("text-amber-600");
    expect(old.getAttribute("title")).toBe("usJpBuys.bidStaleTitle:36");
  });

  it("keeps guard-held rows behind the Held back control, grouped by reason", async () => {
    serve(buildRow(), ALL_ROWS);
    renderView();
    const toggle = await screen.findByRole("button", { name: `usJpBuys.heldToggle:${HELD_ROWS.length}` });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    const over3x = screen.getAllByTestId("us-jp-buys-held-group").find((g) => g.getAttribute("data-reason") === "bid_over_3x")!;
    expect(over3x.textContent).toContain("usJpBuys.heldOver3xHint");
    // Both shops' bids, so the wrong match can be seen.
    expect(over3x.textContent).toContain(formatJpy(60000));
    expect(within(over3x).getByTestId("us-jp-buys-other-bid").textContent).toBe(`usJpBuys.otherBid:Cardrush,${formatJpy(10)}`);

    // A big card shows its margin in dollars and as a percent of landed cost.
    const big = screen.getAllByTestId("us-jp-buys-held-group").find((g) => g.getAttribute("data-reason") === "big_card")!;
    expect(within(big).getByTestId("us-jp-buys-today").textContent).toBe("usJpBuys.today:95 +$462.75 (29.4%)");
    expect(within(big).getByTestId("us-jp-buys-trip").textContent).toBe("usJpBuys.trip +$55.20 (3.5%)");
    // A listed row does not.
    const listed = within(screen.getByTestId("us-jp-buys-table")).getAllByTestId("us-jp-buys-today")[0];
    expect(listed.textContent).not.toContain("%)");

    fireEvent.click(toggle);
    expect(screen.queryByTestId("us-jp-buys-held-table")).toBeNull();
  });

  it("shows each series with its read time and the change in bids, and no banner when all are fresh", async () => {
    const fresh = (buildRow().series as { stale: boolean }[]).filter((s) => !s.stale);
    serve(buildRow({ series: fresh, held: 2 }), ALL_ROWS.filter((r) => r.held_reason !== "bid_stale"));
    renderView();
    const chips = await screen.findAllByTestId("us-jp-buys-series");
    expect(chips.map((c) => c.querySelector("span.font-medium")?.textContent)).toEqual([
      "Cardrush cardLanguage.en", "Cardrush cardLanguage.jp", "Hareruya cardLanguage.en",
    ]);
    expect(chips[0].textContent).toContain("usJpBuys.seriesNonFoil:4,000 (-30)");
    expect(chips[0].textContent).toContain("usJpBuys.seriesFoil:5,500 (+1,800)");
    // No previous build for this series: a count and no change.
    expect(chips[1].textContent).toContain("usJpBuys.seriesNonFoil:2,500");
    expect(chips[1].textContent).not.toContain("(");
    expect(screen.queryAllByTestId("us-jp-buys-held-banner").filter((b) => b.getAttribute("data-stale") === "true")).toEqual([]);
    expect(screen.queryByTestId("us-jp-buys-series-part-stale")).toBeNull();
    expect(screen.queryByText("usJpBuys.historyUnavailable")).toBeNull();
  });

  it("says when a pass wrote only part of a series", async () => {
    const series = (buildRow().series as Record<string, unknown>[]).map((s) =>
      s.shop === "cardrush" && s.language === "en" && s.foil === true ? { ...s, stale_bids: 310 } : s);
    serve(buildRow({ series }), ALL_ROWS);
    renderView();
    const chips = await screen.findAllByTestId("us-jp-buys-series");
    const part = within(chips[0]).getByTestId("us-jp-buys-series-part-stale");
    expect(part.textContent).toBe("usJpBuys.seriesPartStale:310,36");
    expect(part.getAttribute("title")).toBe("usJpBuys.seriesPartStaleTitle:36");
    // A series that is stale as a whole says so once, not twice.
    expect(within(chips[3]).queryByTestId("us-jp-buys-series-part-stale")).toBeNull();
  });

  it("says when the bid history, an old US price side, an old rate or a series could not be relied on", async () => {
    serve(
      buildRow({
        history_read: false,
        entry_oldest_read: "2026-06-08T02:00:00.000000+00:00",
        fx_observed_at: "2026-06-08T02:00:04.000000+00:00",
        series: [...(buildRow().series as unknown[]), { shop: "cardrush" }],
      }),
      ALL_ROWS,
    );
    renderView();
    const chips = await screen.findByRole("group", { name: "usJpBuys.series" });
    expect(within(chips).getByText("usJpBuys.historyUnavailable").getAttribute("title")).toBe("usJpBuys.historyUnavailableTitle");
    expect(within(chips).getByText("usJpBuys.seriesUnreadable:1")).toBeTruthy();
    const usPrices = within(chips).getByText(/^usJpBuys\.usPricesRead:/);
    expect(usPrices.className).toContain("text-amber-600");
    expect(usPrices.getAttribute("title")).toBe("usJpBuys.inputStaleTitle:48");
    const fx = within(chips).getByText(/^usJpBuys\.fxRead:/);
    expect(fx.className).toContain("text-amber-600");
  });

  it("says so when the rows read do not match the build header", async () => {
    serve(buildRow({ lines: 5 }), ALL_ROWS);
    renderView();
    expect((await screen.findByTestId("us-jp-buys-mismatch")).textContent).toBe("usJpBuys.headerMismatch:5,4,4,4");
  });

  it("reads the tax rate from the build and words a taxed build as a percent", async () => {
    serve(buildRow(), ALL_ROWS);
    renderView();
    const table = await screen.findByTestId("us-jp-buys-table");
    expect(screen.getByTestId("us-jp-buys-rules-note").textContent).toBe("usJpBuys.rulesNote:5");
    const row = within(table).getAllByTestId("us-jp-buys-row")[0];
    expect(within(row).getByTestId("us-jp-buys-landed").getAttribute("title")).toBe("usJpBuys.landedTitle:5");
    expect(within(row).getByTestId("us-jp-buys-landed-alone").getAttribute("title")).toBe("usJpBuys.landedAloneTitle:5");
  });

  it("follows the stored rate, whatever it is", async () => {
    serve(buildRow({ us_tax_rate: 0.0625 }), ALL_ROWS);
    renderView();
    await screen.findByTestId("us-jp-buys-table");
    expect(screen.getByTestId("us-jp-buys-rules-note").textContent).toBe("usJpBuys.rulesNote:6.25");
  });

  it("says no sales tax is added for a zero-rate build and never prints a zero rate", async () => {
    serve(TAX_EXEMPT_BUILD, [TAX_EXEMPT_ROW]);
    renderView();
    const table = await screen.findByTestId("us-jp-buys-table");
    expect(screen.getByTestId("us-jp-buys-rules-note").textContent).toBe("usJpBuys.rulesNoteNoTax");
    const row = within(table).getByTestId("us-jp-buys-row");
    expect(within(row).getByTestId("us-jp-buys-landed").getAttribute("title")).toBe("usJpBuys.landedTitleNoTax");
    expect(within(row).getByTestId("us-jp-buys-landed-alone").getAttribute("title")).toBe("usJpBuys.landedAloneTitleNoTax");
    // Landed cost is the entry price.
    expect(within(row).getByTestId("us-jp-buys-landed").textContent).toBe("usJpBuys.landed:$50.00");
    expect(within(row).getByTestId("us-jp-buys-entry").textContent).toContain("$50.00");
  });

  it("reads naturally in English at a zero rate and at a stored rate", async () => {
    i18n.english = true;
    const titles = (root: HTMLElement) => [...root.querySelectorAll("[title]")].map((e) => e.getAttribute("title")).join(" | ");

    serve(TAX_EXEMPT_BUILD, [TAX_EXEMPT_ROW]);
    const exempt = renderView();
    await screen.findByTestId("us-jp-buys-table");
    const exemptText = `${exempt.container.textContent} | ${titles(exempt.container)}`;
    expect(screen.getByTestId("us-jp-buys-rules-note").textContent).toContain(
      "No sales tax is added, so landed cost is the US entry price",
    );
    expect(screen.getByTestId("us-jp-buys-landed").getAttribute("title")).toBe(
      "The entry price. No sales tax is added, and shipping is shared across a basket.",
    );
    expect(exemptText).not.toMatch(/\b0(\.0+)?% (US )?sales tax/);
    expect(exemptText).not.toMatch(/plus\s+\S*\s*(sales )?tax/i);
    expect(exemptText).not.toContain("{tax}");
    expect(exemptText).not.toContain("5% sales tax");
    cleanup();

    serve(buildRow(), ALL_ROWS);
    const taxed = renderView();
    await screen.findByTestId("us-jp-buys-table");
    const taxedText = `${taxed.container.textContent} | ${titles(taxed.container)}`;
    expect(screen.getByTestId("us-jp-buys-rules-note").textContent).toContain("Landed cost is the US entry plus 5% sales tax");
    expect(screen.getAllByTestId("us-jp-buys-landed")[0].getAttribute("title")).toBe(
      "The entry plus 5% US sales tax, with shipping shared across a basket.",
    );
    expect(taxedText).not.toContain("No sales tax is added");
    expect(taxedText).not.toContain("{tax}");
  });

  it("fills every parameter of every string it renders", async () => {
    i18n.english = true;
    serve(buildRow({ held: 5, history_read: false }), [...ALL_ROWS, BIG_CARD_OLD_BID]);
    const view = renderView();
    await screen.findByTestId("us-jp-buys-table");
    const rendered = () => {
      const titles = [...view.container.querySelectorAll("[title]")].map((e) => e.getAttribute("title")).join(" | ");
      const labels = [...view.container.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label")).join(" | ");
      return `${view.container.textContent} | ${titles} | ${labels}`;
    };
    const check = () => {
      expect(rendered()).not.toMatch(/\{\w+\}/);
      // No key falls through untranslated.
      expect(rendered()).not.toMatch(/usJpBuys\.\w+/);
    };
    fireEvent.click(screen.getByRole("button", { name: "Held back (5)" }));
    expect(screen.getAllByTestId("us-jp-buys-held-group")).toHaveLength(3);
    check();
    // The held rows of one banner, and the held rows under a filter.
    fireEvent.click(within(screen.getAllByTestId("us-jp-buys-held-banner")[1]).getByRole("button", { name: "Show them" }));
    expect(screen.getByTestId("us-jp-buys-held-scope").textContent).toBe(
      "Held back at Hareruya Japanese: 2. The filters above do not apply to these rows.",
    );
    check();
    fireEvent.click(screen.getByRole("button", { name: "All held rows" }));
    fireEvent.change(screen.getByLabelText("Finish"), { target: { value: "foil" } });
    expect(screen.getByTestId("us-jp-buys-held-filtered").textContent).toBe("0 of 5 held rows match the filters above.");
    check();
  });

  it("says a build lists no rows", async () => {
    serve(buildRow({ lines: 0, lines_alone: 0, held: 0, series: [] }), []);
    renderView();
    expect((await screen.findByTestId("us-jp-buys-table")).textContent).toContain("usJpBuys.noRows");
    expect(screen.queryByTestId("us-jp-buys-held")).toBeNull();
  });
});
