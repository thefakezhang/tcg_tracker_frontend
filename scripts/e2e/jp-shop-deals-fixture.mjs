// Browser evidence for the Japan shop deals view (backend #3200; rules
// trip6-v3, backend #3272). Serves the view's PostgREST reads from
// app/e2e/jp-shop-deals/fixture-data.json, whose cards, prices and counts are
// all made up, and checks the rendered page from a 320 pixel phone to a wide
// desktop, in English and Japanese, saving screenshots. The fixture page puts
// the view beside the real sidebar and inside the shell's main pane, so the
// widths measured here are the dashboard's.
//
// Five databases are played:
// - "v2": the database before migration 000720. Any read naming a newer
//   column is refused with 42703 and the holds view does not exist, exactly as
//   PostgREST answers today, so a page that names one fails here.
// - "v3": a trip6-v3 build with its Card Kingdom lines and its holds.
// - "v3-holds-down": the same build with every holds read failing.
// - "v3-holds-flaky": the same build with the first holds read failing.
// - "v3-schema-behind": a trip6-v3 build on a database without the 000720
//   columns (the migration rolled back under a kept build).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const dependencyRoot = process.env.TCG_FRONTEND_DEPENDENCY_ROOT;
const require = dependencyRoot
  ? createRequire(`${dependencyRoot}/package.json`)
  : createRequire(import.meta.url);
const { chromium } = require("playwright");

const appUrl = process.env.APP_URL;
const artifactRoot = process.env.E2E_ARTIFACT_ROOT;
if (!appUrl || !artifactRoot) throw new Error("APP_URL and E2E_ARTIFACT_ROOT are required");
mkdirSync(artifactRoot, { recursive: true });

const fixture = JSON.parse(readFileSync(new URL("../../app/e2e/jp-shop-deals/fixture-data.json", import.meta.url), "utf8"));

// The columns migration 000720 adds, by relation. A database without the
// migration refuses a select that names one.
const NEW_BUILD_COLS = ["cardkingdom_lines", "cardkingdom_copies", "cardkingdom_cost_jpy", "cardkingdom_profit_usd"];
const NEW_LINE_COLS = [
  "exit_channel", "tcgplayer_net_usd", "tcgplayer_gap", "cardkingdom_bid_usd", "cardkingdom_qty_buying",
  "cardkingdom_bid_at", "cardkingdom_url", "cardkingdom_net_usd", "cardkingdom_check", "cardkingdom_profit_usd",
  "cardkingdom_over_tcgplayer_usd", "us_low_ask_usd", "cardkingdom_over_us_low", "us_listing_read_at",
  "held_qty", "us_supply_qty", "us_days_of_supply", "identity_basis",
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function json(route, status, body) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

// PostgREST semantics the view relies on: the select list, eq on build_id,
// ascending order on the key, and the offset/limit selectAll pages with.
function page(route, rows, forbidden) {
  const url = new URL(route.request().url());
  const selected = (url.searchParams.get("select") ?? "").split(",");
  const unknown = selected.find((c) => forbidden.includes(c));
  if (unknown) {
    return json(route, 400, { code: "42703", message: `column ${url.pathname.split("/").pop()}.${unknown} does not exist`, details: null, hint: null });
  }
  const buildId = url.searchParams.get("build_id");
  let out = buildId ? rows.filter((r) => `eq.${r.build_id}` === buildId) : rows;
  const order = url.searchParams.get("order");
  if (order) {
    const cols = order.split(",").map((c) => c.split("."));
    out = [...out].sort((a, b) => {
      for (const [c, dir] of cols) {
        if (a[c] < b[c]) return dir === "desc" ? 1 : -1;
        if (a[c] > b[c]) return dir === "desc" ? -1 : 1;
      }
      return 0;
    });
  }
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const limit = Number(url.searchParams.get("limit") ?? out.length);
  // Only the selected columns come back, as from the database.
  const body = out.slice(offset, offset + limit).map((r) => Object.fromEntries(selected.filter((c) => c in r).map((c) => [c, r[c]])));
  return json(route, 200, body);
}

const NO_HOLDS_VIEW = { code: "PGRST205", message: "Could not find the table 'public.mtg_jp_shop_deal_holds_v' in the schema cache", details: null, hint: null };

async function serve(context, database) {
  const before000720 = database === "v2" || database === "v3-schema-behind";
  const set = database === "v2" ? fixture.v2 : fixture.v3;
  // A rollback keeps only the builds whose lines all have a sold anchor.
  const lines = database === "v3-schema-behind" ? set.lines.filter((l) => l.anchor_usd != null) : set.lines;
  const requests = [];
  let holdsFailures = database === "v3-holds-down" ? Infinity : database === "v3-holds-flaky" ? 1 : 0;
  await context.route("**/rest/v1/**", (route) => {
    const url = new URL(route.request().url());
    const relation = url.pathname.split("/").pop();
    // selectAll pages until a page comes back empty: a read is the requests
    // from offset 0 on.
    requests.push({ relation, select: url.searchParams.get("select") ?? "", offset: Number(url.searchParams.get("offset") ?? 0) });
    if (relation === "mtg_jp_shop_deal_builds") return page(route, [set.build], before000720 ? NEW_BUILD_COLS : []);
    if (relation === "mtg_jp_shop_deals_v") return page(route, lines, before000720 ? NEW_LINE_COLS : []);
    if (relation === "mtg_jp_shop_deal_holds_v") {
      if (before000720) return json(route, 404, NO_HOLDS_VIEW);
      if (holdsFailures > 0) {
        holdsFailures -= 1;
        return json(route, 500, { code: "XX000", message: "fixture: the holds read fails", details: null, hint: null });
      }
      return page(route, set.holds, []);
    }
    return json(route, 404, { code: "PGRST205", message: `fixture serves no ${relation}`, details: null, hint: null });
  });
  return { requests, healHolds: () => { holdsFailures = 0; } };
}

async function assertNoOverflow(page, stage) {
  const r = await page.evaluate(() => ({
    inner: window.innerWidth,
    doc: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  assert(r.doc <= r.inner + 1 && r.body <= r.inner + 1, `${stage} overflows horizontally: ${JSON.stringify(r)}`);
}

// The table itself must fit its box: a table that scrolls sideways inside the
// page would push the profit and the Card Kingdom bid off a phone screen.
async function assertTableFits(page, stage) {
  const r = await page.getByTestId("jp-deals-table").evaluate((table) => {
    const box = table.parentElement;
    const outer = box.parentElement;
    return { scroll: box.scrollWidth, client: box.clientWidth, outerScroll: outer.scrollWidth, outerClient: outer.clientWidth };
  });
  assert(r.scroll <= r.client + 1 && r.outerScroll <= r.outerClient + 1, `${stage}: the table scrolls sideways inside its box: ${JSON.stringify(r)}`);
}

// The width the view lays itself out by: its content box, which its container
// queries measure.
const viewWidth = (page) => page.getByTestId("jp-deals-view").evaluate((view) => {
  const cs = getComputedStyle(view);
  return view.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
});

async function open(browser, viewport, database, language) {
  const context = await browser.newContext({ viewport, colorScheme: "dark" });
  // The dev server compiles the page on its first hit; a busy machine needs room.
  context.setDefaultNavigationTimeout(180_000);
  context.setDefaultTimeout(90_000);
  const { requests, healHolds } = await serve(context, database);
  await context.addInitScript((lang) => window.localStorage.setItem("language", lang), language);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // The fixture builds are dated; a fixed clock keeps "Built" from reading stale.
  await page.clock.setFixedTime(new Date("2026-12-17T09:00:00Z"));
  await page.goto(`${appUrl}/e2e/jp-shop-deals`);
  await page.getByTestId("jp-deals-table").waitFor();
  return { context, page, requests, errors, healHolds };
}

const visibleHeads = (page) =>
  page.locator("thead th").evaluateAll((ths) => ths.filter((th) => th.getClientRects().length > 0).length);

const row = (page, name) => page.getByTestId("jp-deals-row").filter({ hasText: name }).first();

const VIEWPORTS = [
  { name: "phone-320", width: 320, height: 700 },
  { name: "phone-360", width: 360, height: 780 },
  { name: "phone-390", width: 390, height: 844 },
  { name: "md", width: 768, height: 1024 },
  { name: "laptop-1024", width: 1024, height: 768 },
  { name: "laptop-1280", width: 1280, height: 800 },
  { name: "desktop", width: 1440, height: 960 },
];

// The view's width in the dashboard: the window, less the 16rem sidebar from
// the md width up, less the main pane's padding (0.75rem a side, 1.5rem from
// sm), less the view's own 1rem a side.
const shellWidth = (w) => w - (w >= 768 ? 256 : 0) - (w >= 640 ? 48 : 24) - 32;

const browser = await chromium.launch();
const evidence = [];
try {
  for (const viewport of VIEWPORTS) {
    // The breakpoints, in the view's own width (JapanShopDealsView.tsx): the
    // phone layout under 36rem, the US value column from 40rem, the
    // days-of-supply column from 56rem.
    const expectedWidth = shellWidth(viewport.width);
    const stacked = expectedWidth < 576;
    const usValue = expectedWidth >= 640;
    const wide = expectedWidth >= 896;
    const columns = stacked ? 3 : usValue ? 5 : 4;

    // 1. The database as it is today: a trip6-v2 build, no 000720 column.
    {
      const { context, page, requests, errors } = await open(browser, viewport, "v2", "en");
      const stage = `${viewport.name} v2`;
      const measured = await viewWidth(page);
      assert(Math.abs(measured - expectedWidth) < 1, `${stage}: the view is ${measured} pixels wide, the dashboard gives it ${expectedWidth}`);
      assert(await page.getByTestId("jp-deals-row").count() === fixture.v2.lines.length, `${stage}: not every line rendered`);
      assert(requests.every((r) => r.relation !== "mtg_jp_shop_deal_holds_v"), `${stage}: the holds view was read on a build that has none`);
      for (const r of requests) {
        const named = r.select.split(",").filter((c) => NEW_BUILD_COLS.includes(c) || NEW_LINE_COLS.includes(c));
        assert(named.length === 0, `${stage}: ${r.relation} was asked for ${named.join(", ")}`);
      }
      // It renders as before this change: five columns, no second exit.
      assert(await page.locator("thead th").count() === 5, `${stage}: an older build must keep five columns`);
      assert(await visibleHeads(page) === columns, `${stage}: ${await visibleHeads(page)} columns show, want ${columns}`);
      for (const id of ["jp-deals-fast-only", "jp-deals-ck-only", "jp-deals-exit", "jp-deals-ck-bid", "jp-deals-holds", "jp-deals-holds-failed", "jp-deals-no-ck-bids", "jp-deals-summary-cardkingdom", "jp-deals-schema-behind"]) {
        assert(await page.getByTestId(id).count() === 0, `${stage}: ${id} shows on a build before trip6-v3`);
      }
      assert(await page.locator('select option[value="supply"]').count() === 0, `${stage}: the days-of-supply sort is offered with no figure to sort by`);
      const rules = (await page.getByTestId("jp-deals-rules").textContent()) ?? "";
      assert(!rules.includes("Card Kingdom"), `${stage}: the rules note describes rules this build was not made under`);
      // A read time is UTC: the zone-less read time is shown in the browser's zone, not re-read as local time.
      const first = fixture.v2.lines[0];
      const shown = (await row(page, first.name).textContent()) ?? "";
      const want = new Date(`${first.ask_observed_at}Z`).toLocaleString("en", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
      assert(shown.includes(want), `${stage}: the read time is not ${want}: ${shown}`);
      // Where the US value column is hidden, the profit tooltip carries the US value and the sales.
      if (!usValue) {
        const title = (await row(page, first.name).getByTestId("jp-deals-profit").getAttribute("title")) ?? "";
        assert(title.includes(`${first.sales_60d} sold in 60 days`), `${stage}: the profit tooltip has no sales: ${title}`);
      }
      await page.screenshot({ path: `${artifactRoot}/${viewport.name}-v2.png`, fullPage: true });
      await assertNoOverflow(page, stage);
      await assertTableFits(page, stage);
      assert(errors.length === 0, `${stage}: page errors ${errors.join("; ")}`);
      await context.close();
    }

    // 2. A trip6-v3 build, in both languages.
    for (const language of ["en", "ja"]) {
      const { context, page, errors } = await open(browser, viewport, "v3", language);
      const stage = `${viewport.name} v3 ${language}`;
      const { build, lines, holds } = fixture.v3;
      assert(await page.getByTestId("jp-deals-row").count() === lines.length, `${stage}: not every line rendered`);

      // Totals: the two exits apart, the Card Kingdom part marked not proven.
      const ckPart = (await page.getByTestId("jp-deals-summary-cardkingdom").textContent()) ?? "";
      assert(ckPart.includes(String(build.cardkingdom_lines)), `${stage}: the Card Kingdom part of the totals reads ${ckPart}`);
      if (language === "en") {
        assert(ckPart.includes("not proven"), `${stage}: the Card Kingdom part is not marked: ${ckPart}`);
        assert(((await page.getByTestId("jp-deals-held-no-room").textContent()) ?? "").startsWith(`${build.counts.held_no_room} asks skipped`), `${stage}: the held-stock count is missing`);
        assert(((await page.getByTestId("jp-deals-marketplace").textContent()) ?? "").startsWith(`${build.counts.marketplace_offer} Suruga-ya`), `${stage}: the marketplace count is missing`);
      }

      // The widest row a phone holds: a four-figure bid with a two-figure
      // quantity under a six-figure ask, a long foil badge and four more badges.
      const widest = row(page, "STORMCALLER'S BARGAIN");
      const bid = widest.getByTestId("jp-deals-ck-bid");
      assert(((await bid.textContent()) ?? "") === "CK $3,100 x12", `${stage}: the bid reads ${await bid.textContent()}`);
      assert(await widest.getByTestId("jp-deals-ask").getByTestId("jp-deals-ck-bid").count() === 1, `${stage}: the bid is not in the ask cell`);
      const box = await bid.boundingBox();
      assert(box && box.x >= 0 && box.x + box.width <= viewport.width, `${stage}: the bid is off screen: ${JSON.stringify(box)}`);
      const profitBox = await widest.getByTestId("jp-deals-profit").boundingBox();
      assert(profitBox && profitBox.x + profitBox.width <= viewport.width, `${stage}: the profit is off screen: ${JSON.stringify(profitBox)}`);
      assert(await widest.getByTestId("jp-deals-badge-ck").isVisible(), `${stage}: a Card Kingdom line has no badge`);
      if (language === "en") {
        const label = (await widest.getByTestId("jp-deals-badge-ck").textContent()) ?? "";
        assert(label === "Card Kingdom, second exit", `${stage}: a Card Kingdom line is labelled ${label}`);
      }
      assert(await widest.getByTestId("jp-deals-badge-us-gap").isVisible(), `${stage}: no US-wide gap badge`);
      assert(await row(page, "UNDERVAULT CARTOGRAPHER").getByTestId("jp-deals-badge-held").isVisible(), `${stage}: held copies are not shown`);
      assert(await row(page, "GLASSWING HERALD").getByTestId("jp-deals-badge-unread").isVisible(), `${stage}: an unread title is not marked`);

      if (language === "en") {
        // In the phone layout the sentence is in the line's second row, full width.
        const note = async (name) => {
          const main = row(page, name);
          const shown = stacked ? main.locator("xpath=following-sibling::tr[1]") : main;
          const el = shown.getByTestId("jp-deals-ck-note");
          assert(await el.isVisible(), `${stage}: the Card Kingdom sentence of ${name} is not visible`);
          return (await el.textContent()) ?? "";
        };
        const want = {
          "QUARRY WARDEN": "Card Kingdom beats TCGplayer by $9.76 a copy",
          "HOLLOW BELL RINGER": "Card Kingdom only: no TCGplayer sale in 30 days",
          "VEILED ARCHIVIST": "Card Kingdom pays $6.03 more a copy but is buying 1; TCGplayer takes 4",
          "GLASSWING HERALD": "Card Kingdom pays $5.04 more a copy, but the shop's title is not checked, so this stays a TCGplayer line",
          "EMBERWING SENTINEL": "Card Kingdom covers the ask: +$6.71 a copy",
          "THORNWALL KEEPER": "$0.61 under the ask at Card Kingdom",
          "CINDERFALL ORACLE": "Card Kingdom bid conflict: not counted",
          "SALTMARSH PILGRIM": "Card Kingdom bid not counted: no US price to check it against",
        };
        for (const [name, sentence] of Object.entries(want)) {
          const got = await note(name);
          assert(got === sentence, `${stage}: ${name} says ${got}`);
        }
        assert((await note("MOSSGROWN CAIRN")).startsWith("TCGplayer nets $2.21 at about $3.80: under the $5 floor."), `${stage}: ${await note("MOSSGROWN CAIRN")}`);
        assert((await note("IRON LANTERN")).startsWith("Card Kingdom only: no TCGplayer sale since Nov 20, 2026"), `${stage}: ${await note("IRON LANTERN")}`);
        // The exit in words sits with the sentence.
        const exitRow = stacked ? row(page, "QUARRY WARDEN").locator("xpath=following-sibling::tr[1]") : row(page, "QUARRY WARDEN");
        assert(((await exitRow.getByTestId("jp-deals-exit").textContent()) ?? "") === "sell to Card Kingdom", `${stage}: the exit is not in words`);
        // A conflicting bid is struck through and never read as money.
        const conflict = row(page, "CINDERFALL ORACLE");
        assert(await conflict.getByTestId("jp-deals-badge-conflict").isVisible(), `${stage}: no conflict badge`);
        const struck = await conflict.getByTestId("jp-deals-ck-bid").evaluate((el) => getComputedStyle(el).textDecorationLine);
        assert(struck.includes("line-through"), `${stage}: a conflicting bid is not struck through`);
      }

      // Days of supply: a column when the view is wide, a line under the profit otherwise.
      const slow = row(page, "UNDERVAULT CARTOGRAPHER");
      assert(await slow.getByTestId("jp-deals-supply").isVisible() === wide, `${stage}: the days-of-supply column is ${wide ? "hidden" : "shown"}`);
      assert(await slow.getByTestId("jp-deals-supply-short").isVisible() === !wide, `${stage}: the short days-of-supply line is ${wide ? "shown" : "hidden"}`);
      assert(await page.locator("thead th").count() === 6, `${stage}: a trip6-v3 build has six columns`);
      assert(await visibleHeads(page) === columns + (wide ? 1 : 0), `${stage}: ${await visibleHeads(page)} columns show`);
      assert(await slow.getByTestId("jp-deals-shop").isVisible() === !stacked, `${stage}: the shop column is ${stacked ? "shown" : "hidden"}`);
      assert(await slow.getByTestId("jp-deals-us-value").isVisible() === usValue, `${stage}: the US value column is ${usValue ? "hidden" : "shown"}`);
      if (wide) {
        // Listing figures read 70 hours before the build are marked.
        assert(await slow.getByTestId("jp-deals-supply-stale").isVisible(), `${stage}: a stale listing read is not marked`);
        assert(await widest.getByTestId("jp-deals-supply-stale").count() === 0, `${stage}: a fresh listing read is marked stale`);
        if (language === "en") {
          const cell = (await slow.getByTestId("jp-deals-supply").textContent()) ?? "";
          assert(cell.startsWith("90 days") && cell.includes("90 listed, 60 sold in 60 days"), `${stage}: the days-of-supply cell reads ${cell}`);
          assert(((await row(page, "GRAVEN TIDEMAKER").getByTestId("jp-deals-supply").textContent()) ?? "").startsWith("no sale in 60 days"), `${stage}: a card with no sale has a days figure`);
        }
      }

      // Every control is 44 pixels tall on a phone.
      if (viewport.width < 640) {
        for (const id of ["jp-deals-fast-only", "jp-deals-ck-only"]) {
          const b = await page.getByTestId(id).boundingBox();
          assert(b && b.height >= 44, `${stage}: ${id} is ${b?.height}px tall`);
        }
        const s = await page.getByTestId("jp-deals-holds").locator("summary").boundingBox();
        assert(s && s.height >= 44, `${stage}: the check-before-buying header is ${s?.height}px tall`);
      }
      await page.screenshot({ path: `${artifactRoot}/${viewport.name}-v3-${language}.png`, fullPage: true });
      await assertNoOverflow(page, stage);
      await assertTableFits(page, stage);

      // Sort by days of supply: fewest first, a line with no figure last.
      await page.locator("select").selectOption("supply");
      const order = await page.getByTestId("jp-deals-row").evaluateAll((trs) => trs.map((tr) => tr.querySelector("td span")?.textContent));
      assert(order[0] === "BRIGHTFORGE APPRENTICE" && order[1] === "STORMCALLER'S BARGAIN", `${stage}: fastest first reads ${order.slice(0, 3).join(", ")}`);
      const unknown = lines.filter((l) => l.us_days_of_supply == null).length;
      const tail = new Set(order.slice(-unknown));
      assert(lines.filter((l) => l.us_days_of_supply == null).every((l) => tail.has(l.name)), `${stage}: lines with no figure are not last`);

      // The 90-days filter counts and keeps exactly the lines at 90 or less.
      const fast = lines.filter((l) => l.us_days_of_supply != null && l.us_days_of_supply <= 90).length;
      const fastButton = page.getByTestId("jp-deals-fast-only");
      assert(((await fastButton.textContent()) ?? "").includes(`(${fast})`), `${stage}: the 90-day count is not ${fast}`);
      await fastButton.click();
      assert(await page.getByTestId("jp-deals-row").count() === fast, `${stage}: the 90-day filter kept the wrong lines`);
      await fastButton.click();

      // The Card Kingdom exit filter.
      const ckButton = page.getByTestId("jp-deals-ck-only");
      assert(((await ckButton.textContent()) ?? "").includes(`(${build.cardkingdom_lines})`), `${stage}: the Card Kingdom count is not ${build.cardkingdom_lines}`);
      await ckButton.click();
      assert(await page.getByTestId("jp-deals-row").count() === build.cardkingdom_lines, `${stage}: the Card Kingdom filter kept the wrong lines`);
      assert(await page.getByTestId("jp-deals-badge-ck").count() === build.cardkingdom_lines, `${stage}: a filtered line is not a Card Kingdom line`);
      await page.screenshot({ path: `${artifactRoot}/${viewport.name}-v3-${language}-cardkingdom.png`, fullPage: true });
      await assertNoOverflow(page, `${stage} Card Kingdom only`);
      await assertTableFits(page, `${stage} Card Kingdom only`);
      await ckButton.click();

      // Check before buying: collapsed, outside the totals, one row per hold.
      const section = page.getByTestId("jp-deals-holds");
      assert(await page.getByTestId("jp-deals-hold").first().isVisible() === false, `${stage}: the check group opens by itself`);
      assert(((await section.locator("summary").textContent()) ?? "").includes(`(${holds.length})`), `${stage}: the check group does not count ${holds.length}`);
      // Closed, the header already says these are outside the totals.
      assert(await page.getByTestId("jp-deals-holds-outside").isVisible(), `${stage}: the closed check group does not say it is outside the totals`);
      if (language === "en") {
        const outside = (await page.getByTestId("jp-deals-holds-outside").textContent()) ?? "";
        assert(outside === "not in the totals above", `${stage}: the check group header reads ${outside}`);
      }
      await section.locator("summary").click();
      assert(await page.getByTestId("jp-deals-hold").count() === holds.length, `${stage}: not every hold rendered`);
      const top = [...holds].sort((a, b) => b.profit_usd - a.profit_usd)[0];
      const first = (await page.getByTestId("jp-deals-hold").first().textContent()) ?? "";
      assert(first.startsWith(top.name), `${stage}: the largest would-be profit is not first: ${first.slice(0, 40)}`);
      if (language === "en") {
        const reason = (await page.getByTestId("jp-deals-hold").filter({ hasText: "SKYLIGHT FORGER" }).getByTestId("jp-deals-hold-reason").textContent()) ?? "";
        assert(reason.startsWith("Card Kingdom lists $90.00, more than 1.5 times the card's US price of $40.00"), `${stage}: ${reason}`);
        const summary = (await page.getByTestId("jp-deals-summary").textContent()) ?? "";
        assert(summary.startsWith(`${build.lines} deals, ${build.copies} copies`), `${stage}: the totals changed with the holds open: ${summary}`);
      }
      await page.screenshot({ path: `${artifactRoot}/${viewport.name}-v3-${language}-holds.png`, fullPage: true });
      await assertNoOverflow(page, `${stage} holds`);

      assert(errors.length === 0, `${stage}: page errors ${errors.join("; ")}`);
      await context.close();
    }

    // 3. The holds read failing never blanks the list, and Retry recovers it.
    {
      const { context, page, errors, healHolds } = await open(browser, viewport, "v3-holds-down", "en");
      const stage = `${viewport.name} v3 holds down`;
      assert(await page.getByTestId("jp-deals-row").count() === fixture.v3.lines.length, `${stage}: the list did not render`);
      const failed = page.getByTestId("jp-deals-holds-failed");
      assert(await failed.isVisible(), `${stage}: the failed holds read is not said`);
      assert(await page.getByTestId("jp-deals-holds").count() === 0, `${stage}: a check group with no rows is shown`);
      const retry = page.getByTestId("jp-deals-holds-retry");
      if (viewport.width < 640) {
        const b = await retry.boundingBox();
        assert(b && b.height >= 44, `${stage}: Retry is ${b?.height}px tall`);
      }
      await assertNoOverflow(page, stage);
      healHolds();
      await retry.click();
      await page.getByTestId("jp-deals-holds").waitFor();
      assert(await failed.count() === 0, `${stage}: the note stays after a Retry that worked`);
      assert(await page.getByTestId("jp-deals-row").count() === fixture.v3.lines.length, `${stage}: the list changed on Retry`);
      assert(errors.length === 0, `${stage}: page errors ${errors.join("; ")}`);
      await context.close();
    }

    // 4. One failed holds read is tried again before anything is said.
    {
      const { context, page, requests, errors } = await open(browser, viewport, "v3-holds-flaky", "en");
      const stage = `${viewport.name} v3 holds flaky`;
      await page.getByTestId("jp-deals-holds").waitFor();
      const reads = requests.filter((r) => r.relation === "mtg_jp_shop_deal_holds_v" && r.offset === 0).length;
      assert(reads === 2, `${stage}: the holds were read ${reads} times, want a second read after the failure`);
      assert(await page.getByTestId("jp-deals-holds-failed").count() === 0, `${stage}: a read that worked the second time is reported as failed`);
      assert(errors.length === 0, `${stage}: page errors ${errors.join("; ")}`);
      await context.close();
    }

    // 5. A trip6-v3 build on a database without the 000720 columns renders as
    // an older build, with a note, instead of blanking with a schema error.
    {
      const { context, page, requests, errors } = await open(browser, viewport, "v3-schema-behind", "en");
      const stage = `${viewport.name} v3 schema behind`;
      // Scoped to the view: Next's route announcer is an alert region too.
      const alert = page.getByTestId("jp-deals-view").getByRole("alert");
      assert(await alert.count() === 0, `${stage}: the page shows an error: ${await alert.allTextContents()}`);
      assert(await page.getByTestId("jp-deals-schema-behind").isVisible(), `${stage}: the fallback is not said`);
      assert(await page.getByTestId("jp-deals-row").count() === fixture.v3.lines.filter((l) => l.anchor_usd != null).length, `${stage}: not every kept line rendered`);
      assert(await page.locator("thead th").count() === 5, `${stage}: an older read must keep five columns`);
      assert(await page.getByTestId("jp-deals-ck-bid").count() === 0, `${stage}: a Card Kingdom bid shows with no column to read it from`);
      assert(requests.every((r) => r.relation !== "mtg_jp_shop_deal_holds_v"), `${stage}: the holds view was read`);
      await page.screenshot({ path: `${artifactRoot}/${viewport.name}-v3-schema-behind.png`, fullPage: true });
      await assertNoOverflow(page, stage);
      await assertTableFits(page, stage);
      assert(errors.length === 0, `${stage}: page errors ${errors.join("; ")}`);
      await context.close();
    }
    evidence.push({ viewport: viewport.name, viewWidth: expectedWidth, v2Lines: fixture.v2.lines.length, v3Lines: fixture.v3.lines.length, holds: fixture.v3.holds.length });
  }
} finally {
  await browser.close();
}
writeFileSync(`${artifactRoot}/evidence.json`, JSON.stringify(evidence, null, 2));
console.log(JSON.stringify(evidence));
