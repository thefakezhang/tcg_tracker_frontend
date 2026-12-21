// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LanguageProvider } from "./LanguageContext";
import {
  HOLDS_READ_ATTEMPTS,
  JP_DEAL_BUILD_COLS,
  JP_DEAL_BUILD_COLS_V2,
  JP_DEAL_COLS,
  JP_DEAL_COLS_V2,
  JP_DEAL_COLS_V3,
  JP_DEAL_HOLD_COLS,
  type JpDealBuildRow,
  type JpDealHoldRow,
  type JpDealRow,
} from "./mtg-jp-deals";

// Every card, price and count below is made up.

type DbError = { code: string; message: string };

// A fake of the three PostgREST reads the view makes. It records what each
// read selected, and it plays the database states the page must survive.
const db: {
  build: JpDealBuildRow | null;
  lines: JpDealRow[];
  holds: JpDealHoldRow[];
  // Before migration 000720: every newer column is refused with 42703 and
  // the holds view does not exist.
  before000720: boolean;
  // Only the lines view lacks the newer columns.
  linesBefore000720: boolean;
  // Before migration 000726: the lines view refuses the trip6-v4 columns.
  before000726: boolean;
  // The lines read fails this way.
  linesError: DbError | null;
  // The build row's second read (its Card Kingdom totals) fails this way.
  buildRereadError: DbError | null;
  // The next n holds reads fail with holdsError.
  holdsFailures: number;
  holdsError: DbError;
} = {
  build: null, lines: [], holds: [], before000720: false, linesBefore000720: false, before000726: false, linesError: null, buildRereadError: null,
  holdsFailures: 0, holdsError: { code: "57014", message: "canceling statement due to statement timeout" },
};
const reads: { table: string; select: string }[] = [];

const NEW_COLS = [...JP_DEAL_COLS.split(","), ...JP_DEAL_BUILD_COLS.split(",")]
  .filter((c) => !JP_DEAL_COLS_V2.split(",").includes(c) && !JP_DEAL_BUILD_COLS_V2.split(",").includes(c));
const refused = (select: string) => select.split(",").find((c) => NEW_COLS.includes(c));
const V4_COLS = JP_DEAL_COLS.split(",").filter((c) => !JP_DEAL_COLS_V3.split(",").includes(c));
const refusedBefore000726 = (select: string) => select.split(",").find((c) => V4_COLS.includes(c));

// Only the selected columns come back, as from PostgREST.
const pick = (rows: object[], select: string) => {
  const cols = select.split(",");
  return rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => cols.includes(k))));
};

function answer(table: string, select: string): { rows: unknown[]; error: DbError | null } {
  const { rows, error } = respond(table, select);
  return { rows: pick(rows as object[], select), error };
}

function respond(table: string, select: string): { rows: unknown[]; error: DbError | null } {
  reads.push({ table, select });
  if (db.before000720) {
    if (table === "mtg_jp_shop_deal_holds_v") return { rows: [], error: { code: "PGRST205", message: "Could not find the table" } };
    const unknown = refused(select);
    if (unknown) return { rows: [], error: { code: "42703", message: `column ${unknown} does not exist` } };
  }
  if (table === "mtg_jp_shop_deal_builds") {
    if (db.buildRereadError && select === JP_DEAL_BUILD_COLS) return { rows: [], error: db.buildRereadError };
    return { rows: db.build ? [db.build] : [], error: null };
  }
  if (table === "mtg_jp_shop_deals_v") {
    const unknown = db.linesBefore000720 ? refused(select) : db.before000726 ? refusedBefore000726(select) : undefined;
    if (unknown) return { rows: [], error: { code: "42703", message: `column mtg_jp_shop_deals_v.${unknown} does not exist` } };
    return { rows: db.lines, error: db.linesError };
  }
  if (table === "mtg_jp_shop_deal_holds_v") {
    if (db.holdsFailures > 0) {
      db.holdsFailures -= 1;
      return { rows: [], error: db.holdsError };
    }
    return { rows: db.holds, error: null };
  }
  return { rows: [], error: { code: "PGRST205", message: `no ${table}` } };
}

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => ({
      select: (select: string) => {
        const result = answer(table, select);
        const builder = {
          __result: result,
          order: () => builder,
          eq: () => builder,
          limit: async () => ({ data: result.rows, error: result.error }),
        };
        return builder;
      },
    }),
  }),
}));
vi.mock("@/lib/supabase/select-all", () => ({
  selectAll: vi.fn(async (build: () => { __result: { rows: unknown[]; error: unknown } }) => {
    const { rows, error } = build().__result;
    if (error) throw error;
    return rows;
  }),
}));

import JapanShopDealsView from "./JapanShopDealsView";

const BUILT = "2026-12-17T07:30:00.000000+00:00";

function build(over: Partial<JpDealBuildRow>): JpDealBuildRow {
  return {
    build_id: 8,
    built_at: BUILT,
    rules_version: "trip6-v3",
    fx_jpy_usd: 0.0064,
    lines: 40,
    copies: 70,
    cost_jpy: 300000,
    profit_usd: 950.4,
    shop_oldest_read: { hareruya_mtg: "2026-12-17T00:45:00Z" },
    counts: { on_list: 40, held_no_room: 3, marketplace_offer: 7, rechecked_out: 1, cardkingdom_bid_cards: 1200 },
    cardkingdom_lines: 6,
    cardkingdom_copies: 6,
    cardkingdom_cost_jpy: 21000,
    cardkingdom_profit_usd: 80.7,
    ...over,
  };
}

// A build row as the database before migration 000720 returns it.
function v2Build(over: Partial<JpDealBuildRow>): JpDealBuildRow {
  const row = build({ build_id: 7, rules_version: "trip6-v2", lines: 30, copies: 55, cost_jpy: 210000, profit_usd: 640.6, counts: { on_list: 30, rechecked_out: 2 }, ...over });
  delete row.cardkingdom_lines;
  delete row.cardkingdom_copies;
  delete row.cardkingdom_cost_jpy;
  delete row.cardkingdom_profit_usd;
  return row;
}

function v2Line(over: Partial<JpDealRow>): JpDealRow {
  return {
    build_id: 8,
    built_at: BUILT,
    card_id: 1,
    name: "QUILLBACK HERALD",
    set_code: "TSA",
    card_number: "114",
    language: "en",
    is_foil: true,
    foil_type: "STANDARD",
    art_type: "NON_FULL_ART",
    misc_info: "UNKNOWN",
    location_id: 10,
    shop: "hareruya_mtg",
    condition_id: 45,
    condition_code: "NM",
    listing_url: "https://shop.example/hareruya_mtg/listing/1",
    price_jpy: 1500,
    ask_usd: 9.6,
    ask_observed_at: "2026-12-17T00:45:30.500000",
    available_quantity: null,
    anchor_usd: 44,
    anchor_source: "tcgplayer_sold",
    anchor_window_days: 14,
    anchor_last_sale: "2026-12-15",
    net_usd: 31.95,
    profit_usd: 22.35,
    copies: 1,
    copy_cap: 2,
    sales_60d: 12,
    sell_through_60d: 0.2,
    japan_exclusive: false,
    first_seen_at: "2026-12-10T02:00:00+00:00",
    rechecked_at: null,
    ...over,
  };
}

// A trip6-v3 TCGplayer line with a checked bid that also covers the ask.
function v3Line(over: Partial<JpDealRow>): JpDealRow {
  return v2Line({
    exit_channel: "tcgplayer",
    tcgplayer_net_usd: 31.95,
    tcgplayer_gap: null,
    cardkingdom_bid_usd: 30,
    cardkingdom_qty_buying: 4,
    cardkingdom_bid_at: "2026-12-17T03:02:10.5",
    cardkingdom_url: "https://cardkingdom.example/purchasing/1",
    cardkingdom_net_usd: 23.95,
    cardkingdom_check: "ok",
    cardkingdom_profit_usd: 14.35,
    cardkingdom_over_tcgplayer_usd: -8,
    us_low_ask_usd: 42.5,
    cardkingdom_over_us_low: false,
    us_listing_read_at: "2026-12-17T03:12:44",
    held_qty: 0,
    us_supply_qty: 44,
    us_days_of_supply: 220,
    identity_basis: "numbered",
    ...over,
  });
}

// A Card Kingdom line on a card with no sold anchor: the row the old page
// threw on, because it built the anchor label from a NULL source.
const CK_ONLY = v3Line({
  card_id: 2,
  name: "HOLLOW BELL RINGER",
  set_code: "TSB",
  card_number: "88",
  exit_channel: "cardkingdom",
  anchor_usd: null,
  anchor_source: null,
  anchor_window_days: null,
  anchor_last_sale: null,
  tcgplayer_net_usd: null,
  tcgplayer_gap: "no_sale_30d",
  cardkingdom_bid_usd: 16,
  cardkingdom_qty_buying: 1,
  cardkingdom_net_usd: 12.61,
  cardkingdom_profit_usd: 3.01,
  cardkingdom_over_tcgplayer_usd: null,
  net_usd: 12.61,
  profit_usd: 3.01,
  sales_60d: 0,
  us_supply_qty: 7,
  us_days_of_supply: null,
});

const CONFLICT = v3Line({
  card_id: 3,
  name: "CINDERFALL ORACLE",
  set_code: "TSE",
  card_number: "301",
  cardkingdom_bid_usd: 95,
  cardkingdom_qty_buying: null,
  cardkingdom_net_usd: 76.6,
  cardkingdom_check: "conflict",
  cardkingdom_profit_usd: null,
  cardkingdom_over_tcgplayer_usd: null,
  us_days_of_supply: 60,
});

function hold(over: Partial<JpDealHoldRow>): JpDealHoldRow {
  return {
    build_id: 8,
    card_id: 90,
    name: "ASHEN COURIER",
    set_code: "TSA",
    card_number: "121★",
    language: "en",
    is_foil: true,
    foil_type: "STANDARD",
    art_type: "NON_FULL_ART",
    misc_info: "UNKNOWN",
    location_id: 17,
    shop: "johnny",
    condition_id: 45,
    condition_code: "NM",
    listing_url: "https://shop.example/johnny/listing/90",
    price_jpy: 800,
    ask_usd: 5.12,
    ask_observed_at: "2026-12-17T00:54:21",
    reason: "other_finish",
    exit_channel: "cardkingdom",
    net_usd: 36.32,
    profit_usd: 31.2,
    cardkingdom_bid_usd: 45,
    cardkingdom_url: "https://cardkingdom.example/purchasing/90",
    us_reference_usd: 50,
    ...over,
  };
}

function show() {
  return render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
      <LanguageProvider>
        <JapanShopDealsView />
      </LanguageProvider>
    </SWRConfig>,
  );
}

const lineOf = (name: string) => screen.getAllByTestId("jp-deals-row").find((r) => r.textContent?.includes(name))!;
// The row under a line, shown on a phone.
const lineMore = (name: string) => lineOf(name).nextElementSibling as HTMLElement;
const holdsReads = () => reads.filter((r) => r.table === "mtg_jp_shop_deal_holds_v").length;

beforeEach(() => {
  reads.length = 0;
  Object.assign(db, {
    build: null, lines: [], holds: [], before000720: false, linesBefore000720: false, before000726: false, linesError: null, buildRereadError: null,
    holdsFailures: 0, holdsError: { code: "57014", message: "canceling statement due to statement timeout" },
  });
  window.localStorage.clear();
});
afterEach(cleanup);

describe("JapanShopDealsView on the database before migration 000720", () => {
  beforeEach(() => {
    db.before000720 = true;
    db.build = v2Build({});
    db.lines = [v2Line({ build_id: 7 })];
  });

  it("reads a trip6-v2 build with the old column lists and never the holds view", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    expect(reads).toEqual([
      { table: "mtg_jp_shop_deal_builds", select: JP_DEAL_BUILD_COLS_V2 },
      { table: "mtg_jp_shop_deals_v", select: JP_DEAL_COLS_V2 },
    ]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders the build as before: five columns, one exit, the old rules note", async () => {
    show();
    const table = await screen.findByTestId("jp-deals-table");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Card", "Shop", "Ask (your cost)", "Profit a copy, after costs", "Sold price, before 85%"]);
    expect(screen.getByTestId("jp-deals-summary").textContent).toContain("30 deals, 55 copies, ¥210,000 for $641 profit");
    expect(screen.getByTestId("jp-deals-summary").textContent).toContain("2 dropped by today's re-check");
    const line = lineOf("QUILLBACK HERALD");
    // Every figure says whether the 85% was taken: the sold price before it,
    // the net and the profit after it.
    expect(within(line).getByTestId("jp-deals-us-value").textContent).toBe("$44.00sold, before 85% (TCGplayer sold, 14-day median)nets $31.95 a copy after 85% and fees12 sold in 60 days");
    // The chain is also in the cell, shown only between the phone row and the
    // US value column's widths.
    expect(within(line).getByTestId("jp-deals-profit").textContent).toBe(
      "+$22.35a copy, after 85%, fees and cost1 copySold $44.00 (before 85%) · net $31.95 after 85% and fees",
    );
    expect(within(line).getByTestId("jp-deals-chain-mid").className).toMatch(/\bhidden @xl:block @\[40rem\]:hidden\b/);
    // Where the US value column is hidden, the profit cell's tooltip carries the chain and the sales.
    expect(within(line).getByTestId("jp-deals-profit").getAttribute("title")).toBe("Sold $44.00 (before 85%) · net $31.95 after 85% and fees · 12 sold in 60 days");
    for (const id of ["jp-deals-exit", "jp-deals-ck-bid", "jp-deals-supply", "jp-deals-supply-short", "jp-deals-fast-only", "jp-deals-ck-only", "jp-deals-holds", "jp-deals-holds-failed", "jp-deals-no-ck-bids", "jp-deals-summary-cardkingdom", "jp-deals-summary-tcgplayer", "jp-deals-schema-behind"]) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
    expect(screen.queryByRole("option", { name: "Fastest (days of supply)" })).toBeNull();
    expect(screen.getByTestId("jp-deals-rules").textContent).toMatch(/^Near Mint only\. Profit per copy is 85% of the sold price/);
  });
});

// Migration 000720 rolled back under a kept trip6-v3 build: the build says
// trip6-v3, the database no longer has its columns. The page reads the build
// with the older lists and says so, instead of blanking with a schema error.
describe("JapanShopDealsView on a trip6-v3 build the database no longer has columns for", () => {
  it("reads the build again with the older lists when the build row's columns are refused", async () => {
    db.before000720 = true;
    db.build = v2Build({ build_id: 8, rules_version: "trip6-v3" });
    db.lines = [v2Line({})];
    show();
    await screen.findByTestId("jp-deals-table");
    expect(reads).toEqual([
      { table: "mtg_jp_shop_deal_builds", select: JP_DEAL_BUILD_COLS_V2 },
      { table: "mtg_jp_shop_deal_builds", select: JP_DEAL_BUILD_COLS },
      { table: "mtg_jp_shop_deals_v", select: JP_DEAL_COLS_V2 },
    ]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("jp-deals-schema-behind").textContent).toMatch(/^This build was made under newer rules than the database now has columns for/);
    expect(within(screen.getByTestId("jp-deals-table")).getAllByRole("columnheader")).toHaveLength(5);
    expect(lineOf("QUILLBACK HERALD")).toBeTruthy();
    expect(screen.queryByTestId("jp-deals-summary-cardkingdom")).toBeNull();
    // The rules note still describes the rules the build was made under.
    expect(screen.getByTestId("jp-deals-rules").textContent).toContain("Card Kingdom figures are 81% of its cash bid");
  });

  it("reads the lines again with the older list when only the lines view refuses them", async () => {
    db.linesBefore000720 = true;
    db.build = build({});
    db.lines = [v2Line({})];
    show();
    await screen.findByTestId("jp-deals-table");
    expect(reads).toEqual([
      { table: "mtg_jp_shop_deal_builds", select: JP_DEAL_BUILD_COLS_V2 },
      { table: "mtg_jp_shop_deal_builds", select: JP_DEAL_BUILD_COLS },
      { table: "mtg_jp_shop_deals_v", select: JP_DEAL_COLS_V3 },
      { table: "mtg_jp_shop_deals_v", select: JP_DEAL_COLS_V2 },
    ]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("jp-deals-schema-behind")).toBeTruthy();
    expect(screen.queryByTestId("jp-deals-summary-cardkingdom")).toBeNull();
    expect(screen.getAllByTestId("jp-deals-row")).toHaveLength(1);
  });

  it("keeps the list and the total when the second build read fails for another reason", async () => {
    db.buildRereadError = { code: "57014", message: "canceling statement due to statement timeout" };
    db.build = build({});
    db.lines = [v3Line({}), CK_ONLY];
    show();
    await screen.findByTestId("jp-deals-table");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByTestId("jp-deals-schema-behind")).toBeNull();
    // A trip6-v3 build still: its lines, its columns and its holds.
    expect(reads.map((r) => r.table)).toEqual(["mtg_jp_shop_deal_builds", "mtg_jp_shop_deal_builds", "mtg_jp_shop_deals_v", "mtg_jp_shop_deal_holds_v"]);
    expect(within(lineOf("HOLLOW BELL RINGER")).getByTestId("jp-deals-badge-ck")).toBeTruthy();
    // The first row's total stands; the exit split it could not read is left out.
    expect(screen.getByTestId("jp-deals-summary").textContent).toContain("40 deals, 70 copies, ¥300,000 for $950 profit");
    expect(screen.queryByTestId("jp-deals-summary-cardkingdom")).toBeNull();
  });

  // A lines read that times out is a real failure, not an older database: the
  // page says so with a Retry rather than reading the build as an older one.
  it("still fails loudly when the lines read fails for any other reason", async () => {
    db.build = build({});
    db.linesError = { code: "57014", message: "canceling statement due to statement timeout" };
    show();
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryByTestId("jp-deals-table")).toBeNull();
    expect(reads.filter((r) => r.table === "mtg_jp_shop_deals_v").map((r) => r.select)).toEqual([JP_DEAL_COLS_V3]);
  });
});

describe("JapanShopDealsView on a trip6-v3 build", () => {
  beforeEach(() => {
    db.build = build({});
    db.lines = [v3Line({}), CK_ONLY, CONFLICT];
    db.holds = [hold({})];
  });

  it("reads the build row again for its Card Kingdom totals, then the lines and the holds", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    expect(reads).toEqual([
      { table: "mtg_jp_shop_deal_builds", select: JP_DEAL_BUILD_COLS_V2 },
      { table: "mtg_jp_shop_deal_builds", select: JP_DEAL_BUILD_COLS },
      { table: "mtg_jp_shop_deals_v", select: JP_DEAL_COLS_V3 },
      { table: "mtg_jp_shop_deal_holds_v", select: JP_DEAL_HOLD_COLS },
    ]);
  });

  it("shows the two exits apart and marks the Card Kingdom part not proven", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    expect(screen.getByTestId("jp-deals-summary").textContent).toContain("40 deals, 70 copies, ¥300,000 for $950 profit");
    expect(screen.getByTestId("jp-deals-summary-tcgplayer").textContent).toBe("TCGplayer 34 lines, +$869 after 85%, fees and cost");
    expect(screen.getByTestId("jp-deals-summary-cardkingdom").textContent).toBe("Card Kingdom 6 lines, +$81 after its own allowances and cost, not the 85% (not proven: no Card Kingdom sale yet)");
    expect(screen.getByTestId("jp-deals-held-no-room").textContent).toBe("3 asks skipped: you already hold enough");
    expect(screen.getByTestId("jp-deals-marketplace").textContent).toBe("7 Suruga-ya marketplace offers left out");
    expect(screen.queryByTestId("jp-deals-no-ck-bids")).toBeNull();
    expect(screen.getByTestId("jp-deals-rules").textContent).toContain(
      "Card Kingdom figures are 81% of its cash bid (10% allowed for the bid falling before the copies arrive and 10% for grading) less $0.35 postage a copy. These are allowances: no Card Kingdom sale has tested them yet.",
    );
  });

  // Rounded apart, 100.4 and 50.7 would read $100, $50 and $51.
  it("shows exit parts that add up to the total beside them", async () => {
    db.build = build({ profit_usd: 100.4, cardkingdom_profit_usd: 50.7 });
    show();
    await screen.findByTestId("jp-deals-table");
    expect(screen.getByTestId("jp-deals-summary").textContent).toContain("for $100 profit");
    expect(screen.getByTestId("jp-deals-summary-tcgplayer").textContent).toBe("TCGplayer 34 lines, +$49 after 85%, fees and cost");
    expect(screen.getByTestId("jp-deals-summary-cardkingdom").textContent).toMatch(/^Card Kingdom 6 lines, \+\$51 /);
  });

  it("says so when the build read no fresh Card Kingdom bid", async () => {
    db.build = build({ counts: { on_list: 40, cardkingdom_bid_cards: 0 }, cardkingdom_lines: 0, cardkingdom_copies: 0, cardkingdom_cost_jpy: 0, cardkingdom_profit_usd: 0 });
    show();
    await screen.findByTestId("jp-deals-table");
    expect(screen.getByTestId("jp-deals-no-ck-bids").textContent).toBe("No fresh Card Kingdom bids in this build");
    expect(screen.getByTestId("jp-deals-summary-cardkingdom").textContent).toBe("Card Kingdom: no lines");
    expect(screen.getByTestId("jp-deals-summary-tcgplayer").textContent).toBe("TCGplayer 40 lines, +$950 after 85%, fees and cost");
  });

  it("puts the bid and quantity in the ask cell, never in a column a phone hides", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    const line = lineOf("QUILLBACK HERALD");
    const ask = within(line).getByTestId("jp-deals-ask");
    expect(within(ask).getByTestId("jp-deals-ck-bid").textContent).toBe("CK $30.00 x4");
    expect(within(ask).getByRole("link", { name: "CK $30.00 x4" }).getAttribute("href")).toBe("https://cardkingdom.example/purchasing/1");
    expect(within(line).getAllByTestId("jp-deals-ck-bid")).toHaveLength(1);
    // The ask cell is shown at every width; the wide-only cells do not hold the bid line.
    expect(ask.className).not.toMatch(/hidden/);
    for (const id of ["jp-deals-us-value", "jp-deals-supply"]) {
      const cell = within(line).getByTestId(id);
      expect(cell.className).toMatch(/\bhidden\b/);
      expect(cell.textContent).not.toContain("CK $30.00");
    }
    expect(within(line).getByTestId("jp-deals-exit").textContent).toBe("sell on TCGplayer");
    expect(within(line).getByTestId("jp-deals-ck-note").textContent).toBe("Card Kingdom covers the ask: +$14.35 a copy after its own allowances and cost");
    expect(within(line).getByTestId("jp-deals-us-value").textContent).toBe("$44.00sold, before 85% (TCGplayer sold, 14-day median)nets $31.95 a copy after 85% and feesCard Kingdom bids $30.00 for 4 and nets $23.95 a copy after its own allowances, not the 85%");
    expect(within(line).getByTestId("jp-deals-supply").textContent).toBe("220 days44 listed, 12 sold in 60 days");
    expect(within(line).getByTestId("jp-deals-supply-short").textContent).toBe("220 d supply");
    // The one-line figure names the sales it is computed from in its tooltip.
    expect(within(line).getByTestId("jp-deals-supply-short").getAttribute("title")).toBe("44 listed, 12 sold in 60 days");
    // A newer build shows the sales with the days of supply, not in the profit tooltip.
    expect(within(line).getByTestId("jp-deals-profit").getAttribute("title")).toBe("Sold $44.00 (before 85%) · net $31.95 after 85% and fees");
    // On a phone the same chain is the row under the line.
    expect(within(lineMore("QUILLBACK HERALD")).getByTestId("jp-deals-chain-short").textContent).toBe("Sold $44.00 (before 85%) · net $31.95 after 85% and fees");
  });

  it("keeps a large bid's label short and its sentence exact", async () => {
    db.lines = [v3Line({ price_jpy: 128000, ask_usd: 819.2, cardkingdom_bid_usd: 3100, cardkingdom_qty_buying: 12, cardkingdom_net_usd: 2510.65 })];
    show();
    await screen.findByTestId("jp-deals-table");
    const line = lineOf("QUILLBACK HERALD");
    expect(within(line).getByTestId("jp-deals-ck-bid").textContent).toBe("CK $3,100 x12");
    expect(within(line).getByTestId("jp-deals-us-value").textContent).toContain("Card Kingdom bids $3,100.00 for 12 and nets $2,510.65 a copy after its own allowances, not the 85%");
  });

  it("renders a Card Kingdom line with no sold anchor and says why TCGplayer is not an exit", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    const line = lineOf("HOLLOW BELL RINGER");
    expect(within(line).getByTestId("jp-deals-badge-ck").textContent).toBe("Card Kingdom, second exit");
    expect(within(line).getByTestId("jp-deals-badge-ck").getAttribute("title")).toContain("Not proven: no Card Kingdom sale is on the books yet");
    expect(within(line).getByTestId("jp-deals-exit").textContent).toBe("sell to Card Kingdom");
    expect(within(line).getByTestId("jp-deals-ck-note").textContent).toBe("Card Kingdom only: no TCGplayer sale in 30 days");
    expect(within(line).getByTestId("jp-deals-us-value").textContent).toBe("no TCGplayer sale in 30 daysCard Kingdom bids $16.00 for 1 and nets $12.61 a copy after its own allowances, not the 85%");
    expect(within(line).getByTestId("jp-deals-supply").textContent).toBe("no sale in 60 days7 listed");
    expect(within(line).getByTestId("jp-deals-profit").getAttribute("title")).toBe("Card Kingdom bids $16.00 for 1 and nets $12.61 a copy after its own allowances, not the 85%");
    expect(within(line).getByTestId("jp-deals-profit-stage").textContent).toBe("a copy, after Card Kingdom's allowances and cost, not the 85%");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("strikes a conflicting bid through and never prints a profit for it", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    const line = lineOf("CINDERFALL ORACLE");
    const bid = within(line).getByTestId("jp-deals-ck-bid");
    expect(bid.textContent).toBe("CK $95.00");
    expect(bid.className).toContain("line-through");
    expect(bid.getAttribute("title")).toBe("Card Kingdom lists $95.00 for this card, more than 1.5 times its TCGplayer price. One of the two is probably another printing. Not counted; open the Card Kingdom page to see which product it names.");
    expect(within(line).getByTestId("jp-deals-badge-conflict").textContent).toBe("Card Kingdom bid conflict");
    expect(within(line).getByTestId("jp-deals-ck-note").textContent).toBe("Card Kingdom bid conflict: not counted");
    expect(within(line).getByTestId("jp-deals-us-value").textContent).toBe("$44.00sold, before 85% (TCGplayer sold, 14-day median)nets $31.95 a copy after 85% and fees");
    expect(line.textContent).not.toMatch(/Card Kingdom (covers|beats|pays|nets|bids)/);
  });

  it("marks held copies, an unread title, a US-wide gap and stale listing figures", async () => {
    db.lines = [
      v3Line({ held_qty: 1, identity_basis: "unread", us_listing_read_at: "2026-12-14T09:10:00" }),
      { ...CK_ONLY, us_low_ask_usd: 14.5, cardkingdom_over_us_low: true },
      // A conflicting bid is above the cheapest listing too: that is the conflict, not a gap.
      { ...CONFLICT, cardkingdom_over_us_low: true },
    ];
    show();
    await screen.findByTestId("jp-deals-table");
    const line = lineOf("QUILLBACK HERALD");
    expect(within(line).getByTestId("jp-deals-badge-held").textContent).toBe("you hold 1");
    expect(within(line).getByTestId("jp-deals-badge-unread").textContent).toBe("title not checked");
    expect(within(line).getByTestId("jp-deals-supply-stale").textContent).toBe("read Dec 14, 2026");
    expect(within(line).getByTestId("jp-deals-supply-short").className).toContain("text-amber-600");
    expect(within(line).getByTestId("jp-deals-supply-short").getAttribute("title")).toBe("44 listed, 12 sold in 60 days TCGplayer's listing figures were read more than 36 hours before this build.");
    expect(within(line).queryByTestId("jp-deals-badge-us-gap")).toBeNull();
    const gap = within(lineOf("HOLLOW BELL RINGER")).getByTestId("jp-deals-badge-us-gap");
    expect(gap.textContent).toBe("US-wide gap");
    expect(gap.getAttribute("title")).toBe("Card Kingdom pays $16.00; TCGplayer's cheapest listing is $14.50 delivered. The card can be bought in the US for less than Card Kingdom pays, so this is Card Kingdom paying up, not a Japan price. Still a profit if the bid holds.");
    expect(within(lineOf("HOLLOW BELL RINGER")).queryByTestId("jp-deals-supply-stale")).toBeNull();
    expect(within(lineOf("CINDERFALL ORACLE")).queryByTestId("jp-deals-badge-us-gap")).toBeNull();
  });

  it("filters to 90 days of supply or less and to Card Kingdom exits, and sorts by days of supply", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    const names = () => screen.getAllByTestId("jp-deals-row").map((r) => r.querySelector("td span")?.textContent);
    // By profit per copy; the two $22.35 lines tie and fall back to the line key.
    expect(names()).toEqual(["QUILLBACK HERALD", "CINDERFALL ORACLE", "HOLLOW BELL RINGER"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Sort" }), { target: { value: "supply" } });
    expect(names()).toEqual(["CINDERFALL ORACLE", "QUILLBACK HERALD", "HOLLOW BELL RINGER"]);
    const fast = screen.getByTestId("jp-deals-fast-only");
    expect(fast.textContent).toBe("90 days or less (1)");
    fireEvent.click(fast);
    expect(names()).toEqual(["CINDERFALL ORACLE"]);
    fireEvent.click(fast);
    const ck = screen.getByTestId("jp-deals-ck-only");
    expect(ck.textContent).toBe("Card Kingdom exit (1)");
    fireEvent.click(ck);
    expect(names()).toEqual(["HOLLOW BELL RINGER"]);
  });

  it("lists the held asks under Check before buying, outside the totals", async () => {
    db.holds = [
      hold({}),
      hold({ card_id: 91, name: "SKYLIGHT FORGER", set_code: "TSE", card_number: "134", location_id: 16, shop: "enndal", reason: "cardkingdom_conflict", cardkingdom_bid_usd: 90, us_reference_usd: 40, profit_usd: 25.5 }),
      hold({ card_id: 92, name: "MIRRORED STRATAGEM", set_code: "TSC", card_number: "1200", location_id: 12, shop: "bigweb", reason: "numberless_ambiguous", exit_channel: "tcgplayer", cardkingdom_bid_usd: null, cardkingdom_url: null, us_reference_usd: null, profit_usd: 18.9 }),
    ];
    show();
    await screen.findByTestId("jp-deals-table");
    const section = screen.getByTestId("jp-deals-holds");
    expect((section as HTMLDetailsElement).open).toBe(false);
    // The header says the count and that these are outside the totals, while closed.
    expect(within(section).getByTestId("jp-deals-holds-title").textContent).toBe("Check before buying (3)");
    expect(section.querySelector("summary")?.textContent).toBe("Check before buying (3)not in the totals above");
    expect(section.textContent).toContain("They are not in the totals above");
    const items = within(section).getAllByTestId("jp-deals-hold");
    expect(items.map((i) => i.querySelector("span")?.textContent)).toEqual(["ASHEN COURIER", "SKYLIGHT FORGER", "MIRRORED STRATAGEM"]);
    expect(within(items[0]).getByTestId("jp-deals-hold-reason").textContent).toBe("listed as the other finish");
    expect(items[0].textContent).toContain("would be +$31.20 a copy via Card Kingdom");
    expect(items[0].textContent).toContain("CK $45.00");
    expect(within(items[0]).getByRole("link", { name: "Card Kingdom page" }).getAttribute("href")).toBe("https://cardkingdom.example/purchasing/90");
    expect(within(items[1]).getByTestId("jp-deals-hold-reason").textContent).toBe("Card Kingdom lists $90.00, more than 1.5 times the card's US price of $40.00; one of the two is probably another printing");
    expect(within(items[2]).getByTestId("jp-deals-hold-reason").textContent).toBe("the shop gives no collector number and more than one printing matches");
    expect(items[2].textContent).toContain("would be +$18.90 a copy via TCGplayer");
    expect(within(items[2]).queryByRole("link", { name: "Card Kingdom page" })).toBeNull();
    // A hold is never a line and never in the totals.
    expect(screen.getAllByTestId("jp-deals-row")).toHaveLength(3);
    expect(screen.getByTestId("jp-deals-summary").textContent).toContain("40 deals, 70 copies, ¥300,000 for $950 profit");
    // It follows the shop filter and the search.
    fireEvent.change(screen.getByPlaceholderText("Card, set or number"), { target: { value: "tse" } });
    expect(within(section).getByTestId("jp-deals-holds-title").textContent).toBe("Check before buying (1)");
  });

  it("reads the holds again when the first read fails, and shows them", async () => {
    db.holdsFailures = 1;
    show();
    await screen.findByTestId("jp-deals-holds");
    expect(holdsReads()).toBe(2);
    expect(screen.queryByTestId("jp-deals-holds-failed")).toBeNull();
  });

  it("says a failed holds read in a note with a Retry, keeps the list, and recovers on Retry", async () => {
    db.holdsFailures = HOLDS_READ_ATTEMPTS;
    show();
    await screen.findByTestId("jp-deals-table");
    expect(holdsReads()).toBe(HOLDS_READ_ATTEMPTS);
    expect(screen.getAllByTestId("jp-deals-row")).toHaveLength(3);
    const note = screen.getByTestId("jp-deals-holds-failed");
    expect(note.textContent).toBe("The check-before-buying list could not be loaded. The deals above are complete.Retry");
    expect(screen.queryByTestId("jp-deals-holds")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(within(note).getByRole("button", { name: "Retry" }));
    await screen.findByTestId("jp-deals-holds");
    expect(screen.queryByTestId("jp-deals-holds-failed")).toBeNull();
    expect(screen.getAllByTestId("jp-deals-row")).toHaveLength(3);
  });

  it("does not read a missing holds view twice", async () => {
    db.holdsFailures = 5;
    db.holdsError = { code: "PGRST205", message: "Could not find the table" };
    show();
    await screen.findByTestId("jp-deals-holds-failed");
    expect(holdsReads()).toBe(1);
  });

  it("renders every string in Japanese too", async () => {
    window.localStorage.setItem("language", "ja");
    show();
    await screen.findByTestId("jp-deals-table");
    // The exit words sit under the profit, and in the phone layout's second row.
    expect(await screen.findAllByText("Card Kingdomに売却")).toHaveLength(2);
    expect(screen.getByTestId("jp-deals-summary-cardkingdom").textContent).toContain("未実証");
    expect(document.body.textContent).not.toMatch(/\{[a-z]+\}/i);
  });
});

describe("JapanShopDealsView in Japanese on a schema it no longer has", () => {
  it("says the fallback in Japanese", async () => {
    window.localStorage.setItem("language", "ja");
    db.before000720 = true;
    db.build = v2Build({ build_id: 8, rules_version: "trip6-v3" });
    db.lines = [v2Line({})];
    show();
    await waitFor(() => expect(screen.getByTestId("jp-deals-schema-behind").textContent).toMatch(/旧形式で表示しています/));
  });
});

// A trip6-v4 TCGplayer line: the line above, with the price its copies would
// list at, over 85% of the sold value. Every figure is made up.
function v4Line(over: Partial<JpDealRow>): JpDealRow {
  return v3Line({
    tcgplayer_list_usd: 50.01,
    tcgplayer_list_basis: "cheapest",
    tcgplayer_list_binds: false,
    tcgplayer_sales_estimate_usd: null,
    tcgplayer_realized_usd: 37.4,
    tcgplayer_exit_usd: 37.4,
    ...over,
  });
}

// The copies would list a cent under a cheaper copy, under 85% of the sold
// value: the list price is what a copy realizes.
const CAPPED = v4Line({
  card_id: 4,
  name: "MIRRORED TOLLKEEPER",
  set_code: "TSC",
  card_number: "12",
  tcgplayer_list_usd: 30,
  tcgplayer_list_binds: true,
  tcgplayer_exit_usd: 30,
  tcgplayer_net_usd: 20.86,
  net_usd: 20.86,
  profit_usd: 11.26,
});

// The copies would list at the floor of the sales estimate, over the cheapest
// copy and under 85% of the sold value.
const FLOORED = v4Line({
  card_id: 5,
  name: "GLASSWING SCOUT",
  set_code: "TSC",
  card_number: "40",
  tcgplayer_list_usd: 36,
  tcgplayer_list_basis: "estimate_floor",
  tcgplayer_list_binds: true,
  tcgplayer_sales_estimate_usd: 40,
  tcgplayer_exit_usd: 36,
});

// The copies would list under the sold value but over 85% of it: 85% of the
// sold value is what a copy realizes, and the list price is shown beside it.
const BETWEEN = v4Line({
  card_id: 7,
  name: "AMBER STEWARD",
  set_code: "TSD",
  card_number: "19",
  tcgplayer_list_usd: 40,
});

// No TCGplayer listing read recently: Card Kingdom carries the card beside its anchor.
const NO_LIVE_ASK = v4Line({
  card_id: 6,
  name: "QUIET LANTERN",
  set_code: "TSD",
  card_number: "7",
  exit_channel: "cardkingdom",
  tcgplayer_gap: "no_live_ask",
  tcgplayer_list_usd: null,
  tcgplayer_list_basis: null,
  tcgplayer_list_binds: null,
  tcgplayer_net_usd: 13.24,
  tcgplayer_realized_usd: 17,
  tcgplayer_exit_usd: 17,
  anchor_usd: 20,
  cardkingdom_bid_usd: 30,
  cardkingdom_qty_buying: 1,
  cardkingdom_net_usd: 23.95,
  cardkingdom_profit_usd: 14.35,
  cardkingdom_over_tcgplayer_usd: 10.71,
  net_usd: 23.95,
  profit_usd: 14.35,
});

describe("JapanShopDealsView on a trip6-v4 build", () => {
  beforeEach(() => {
    db.build = build({ rules_version: "trip6-v4" });
    db.lines = [v4Line({}), CAPPED, FLOORED, BETWEEN, NO_LIVE_ASK];
    db.holds = [hold({})];
  });

  it("reads the lines with the 000726 columns", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    expect(screen.getByTestId("jp-deals-value-head").textContent).toBe("TCGplayer: sold, used, net");
    expect(reads).toEqual([
      { table: "mtg_jp_shop_deal_builds", select: JP_DEAL_BUILD_COLS_V2 },
      { table: "mtg_jp_shop_deal_builds", select: JP_DEAL_BUILD_COLS },
      { table: "mtg_jp_shop_deals_v", select: JP_DEAL_COLS },
      { table: "mtg_jp_shop_deal_holds_v", select: JP_DEAL_HOLD_COLS },
    ]);
    expect(screen.queryByTestId("jp-deals-schema-behind")).toBeNull();
  });

  it("shows the list price as the US value where it is under 85% of what the card sold for", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    const capped = lineOf("MIRRORED TOLLKEEPER");
    // The whole chain, each figure saying what it includes; the list price
    // is used in full, so the net and the profit say the 85% was not taken.
    expect(within(capped).getByTestId("jp-deals-us-value").textContent).toBe(
      "$30.00used: the list price, lower than 85% of sold"
      + "sold $44.00, before 85% (TCGplayer sold, 14-day median)"
      + "85% of sold $37.40"
      + "list $30.00: a cent under the cheapest TCGplayer copy"
      + "nets $20.86 a copy after fees (list price, no 85%)"
      + "Card Kingdom bids $30.00 for 4 and nets $23.95 a copy after its own allowances, not the 85%",
    );
    const chain = "Sold $44.00 (before 85%) · 85% of sold $37.40 · list $30.00 · used $30.00 (list price) · net $20.86 after fees";
    expect(within(capped).getByTestId("jp-deals-profit").getAttribute("title")).toBe(chain);
    expect(within(lineMore("MIRRORED TOLLKEEPER")).getByTestId("jp-deals-chain-short").textContent).toBe(chain);
    expect(within(capped).getByTestId("jp-deals-profit-stage").textContent).toBe("a copy, after fees and cost (list price, no 85%)");
    const floored = lineOf("GLASSWING SCOUT");
    expect(within(floored).getByTestId("jp-deals-chain-used").textContent).toBe("$36.00");
    expect(within(floored).getByTestId("jp-deals-list-price").textContent).toBe(
      "list $36.00: 90% of the $40.00 sales estimate, above the cheapest TCGplayer copy",
    );
  });

  it("shows the list price beside the anchor where 85% of the sold value is lower", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    const line = lineOf("QUILLBACK HERALD");
    expect(within(line).getByTestId("jp-deals-us-value").textContent).toBe(
      "$37.40used: 85% of sold, lower than the list price"
      + "sold $44.00, before 85% (TCGplayer sold, 14-day median)"
      + "85% of sold $37.40"
      + "list $50.01: a cent under the cheapest TCGplayer copy"
      + "nets $31.95 a copy after 85% and fees"
      + "Card Kingdom bids $30.00 for 4 and nets $23.95 a copy after its own allowances, not the 85%",
    );
    expect(within(line).getByTestId("jp-deals-profit").getAttribute("title")).toBe(
      "Sold $44.00 (before 85%) · 85% of sold $37.40 · list $50.01 · used $37.40 (85% of sold) · net $31.95 after 85% and fees",
    );
    expect(within(line).getByTestId("jp-deals-profit-stage").textContent).toBe("a copy, after 85%, fees and cost");
    // Under the sold value, over 85% of it: never discounted again, so 85% of sold is used.
    const between = lineOf("AMBER STEWARD");
    expect(within(between).getByTestId("jp-deals-chain-used").textContent).toBe("$37.40");
    expect(within(between).getByTestId("jp-deals-us-value").textContent).toContain("used: 85% of sold, lower than the list price");
    expect(within(between).getByTestId("jp-deals-list-price").textContent).toBe("list $40.00: a cent under the cheapest TCGplayer copy");
  });

  it("says why TCGplayer is not an exit when no listing was read", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    const line = lineOf("QUIET LANTERN");
    expect(within(line).getByTestId("jp-deals-us-value").textContent).toContain(
      "no TCGplayer listing read in the last 36 hours, so no price to list the copies at",
    );
    expect(within(line).queryByTestId("jp-deals-list-price")).toBeNull();
    expect(within(line).getByTestId("jp-deals-badge-ck")).toBeTruthy();
  });

  it("describes the capped exit in the rules note", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    expect(screen.getByTestId("jp-deals-rules").textContent).toContain(
      "On TCGplayer a copy is expected to realize 85% of what the card sold for, or the price the copies would list at when that is lower (a cent under the cheapest TCGplayer copy, never under 90% of the sales estimate), never both;",
    );
  });

  // Migration 000726 rolled back under a kept trip6-v4 build: read as a
  // trip6-v3 build, with the note, and the holds still read.
  it("reads the lines with the trip6-v3 list when the database refuses the 000726 columns", async () => {
    db.before000726 = true;
    show();
    await screen.findByTestId("jp-deals-table");
    expect(reads.map((r) => [r.table, r.select])).toEqual([
      ["mtg_jp_shop_deal_builds", JP_DEAL_BUILD_COLS_V2],
      ["mtg_jp_shop_deal_builds", JP_DEAL_BUILD_COLS],
      ["mtg_jp_shop_deals_v", JP_DEAL_COLS],
      ["mtg_jp_shop_deals_v", JP_DEAL_COLS_V3],
      ["mtg_jp_shop_deal_holds_v", JP_DEAL_HOLD_COLS],
    ]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("jp-deals-schema-behind")).toBeTruthy();
    expect(screen.queryByTestId("jp-deals-list-price")).toBeNull();
    // The rules note still describes the rules the build was made under.
    expect(screen.getByTestId("jp-deals-rules").textContent).toContain("On TCGplayer a copy is expected to realize 85% of what the card sold for");
  });
});
// trip6-v5 lines: list prices worked from the competing TCGplayer listings,
// with the two bases that adds. Every figure and name is made up.

// Four or more copies: a cent under the 4th competing copy, the playset rule,
// under 85% of the sold value and so the price used.
const PLAYSET = v4Line({
  card_id: 8,
  name: "COPPER WAYFINDER",
  set_code: "TSE",
  card_number: "3",
  tcgplayer_list_usd: 30,
  tcgplayer_list_basis: "playset",
  tcgplayer_list_binds: true,
  tcgplayer_exit_usd: 30,
  tcgplayer_net_usd: 20.86,
  net_usd: 20.86,
  profit_usd: 11.26,
});

// The same basis under the estimate's floor: the floor gave way to four
// competing copies listed under it.
const PLAYSET_UNDER_FLOOR = v4Line({
  card_id: 9,
  name: "TIDEMARK ARCHIVIST",
  set_code: "TSE",
  card_number: "11",
  tcgplayer_list_usd: 33,
  tcgplayer_list_basis: "playset",
  tcgplayer_list_binds: true,
  tcgplayer_sales_estimate_usd: 40,
  tcgplayer_exit_usd: 33,
});

// Competitors list fewer than four copies: the copies would list at the
// sales estimate, here over 85% of the sold value, which is used.
const AT_ESTIMATE = v4Line({
  card_id: 10,
  name: "SLATE MENDICANT",
  set_code: "TSE",
  card_number: "27",
  tcgplayer_list_usd: 41.5,
  tcgplayer_list_basis: "estimate",
  tcgplayer_list_binds: false,
  tcgplayer_sales_estimate_usd: 41.5,
});

describe("JapanShopDealsView on a trip6-v5 build", () => {
  beforeEach(() => {
    db.build = build({ rules_version: "trip6-v5" });
    db.lines = [v4Line({}), PLAYSET, PLAYSET_UNDER_FLOOR, AT_ESTIMATE];
    db.holds = [hold({})];
  });

  it("reads the lines with the 000726 columns, as a trip6-v4 build", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    expect(reads).toEqual([
      { table: "mtg_jp_shop_deal_builds", select: JP_DEAL_BUILD_COLS_V2 },
      { table: "mtg_jp_shop_deal_builds", select: JP_DEAL_BUILD_COLS },
      { table: "mtg_jp_shop_deals_v", select: JP_DEAL_COLS },
      { table: "mtg_jp_shop_deal_holds_v", select: JP_DEAL_HOLD_COLS },
    ]);
    expect(screen.getByTestId("jp-deals-value-head").textContent).toBe("TCGplayer: sold, used, net");
    expect(screen.queryByTestId("jp-deals-schema-behind")).toBeNull();
  });

  it("names the playset price in the chain, with what the used figure includes", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    const playset = lineOf("COPPER WAYFINDER");
    expect(within(playset).getByTestId("jp-deals-us-value").textContent).toBe(
      "$30.00used: the list price, lower than 85% of sold"
      + "sold $44.00, before 85% (TCGplayer sold, 14-day median)"
      + "85% of sold $37.40"
      + "list $30.00: a cent under the 4th competing TCGplayer copy, counted from the cheapest (the playset rule, with 4 or more of your copies)"
      + "nets $20.86 a copy after fees (list price, no 85%)"
      + "Card Kingdom bids $30.00 for 4 and nets $23.95 a copy after its own allowances, not the 85%",
    );
    expect(within(playset).getByTestId("jp-deals-profit-stage").textContent).toBe("a copy, after fees and cost (list price, no 85%)");
    expect(within(lineOf("TIDEMARK ARCHIVIST")).getByTestId("jp-deals-list-price").textContent).toBe(
      "list $33.00: a cent under the 4th competing TCGplayer copy, counted from the cheapest: 4 competing copies are listed under 90% of the $40.00 sales estimate",
    );
  });

  it("names the sales estimate where competitors list fewer than a playset", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    const line = lineOf("SLATE MENDICANT");
    expect(within(line).getByTestId("jp-deals-list-price").textContent).toBe(
      "list $41.50: the $41.50 sales estimate: competitors list fewer than 4 copies",
    );
    // Over 85% of the sold value: 85% of sold is used, and the net says so.
    expect(within(line).getByTestId("jp-deals-chain-used").textContent).toBe("$37.40");
    expect(within(line).getByTestId("jp-deals-us-value").textContent).toContain("used: 85% of sold, lower than the list price");
    expect(within(line).getByTestId("jp-deals-us-value").textContent).toContain("nets $31.95 a copy after 85% and fees");
  });

  it("describes the playset rule in the rules note", async () => {
    show();
    await screen.findByTestId("jp-deals-table");
    expect(screen.getByTestId("jp-deals-rules").textContent).toContain(
      "or the price the copies would list at when that is lower (a cent under the cheapest competing TCGplayer copy, or under the 4th when you would list 4 or more, never under 90% of the sales estimate unless 4 competing copies are listed under it), never both;",
    );
  });

  it("says the same in Japanese", async () => {
    window.localStorage.setItem("language", "ja");
    show();
    await screen.findByTestId("jp-deals-table");
    expect(within(lineOf("COPPER WAYFINDER")).getByTestId("jp-deals-list-price").textContent).toContain(
      "競合の出品を安い順に数えて4枚目より1セント安い価格 (手持ちが4枚以上のときのプレイセットの規則)",
    );
    expect(within(lineOf("SLATE MENDICANT")).getByTestId("jp-deals-list-price").textContent).toContain("販売推定額$41.50 (競合の出品が4枚未満のため)");
  });
});

