// Browser evidence for Finances -> Business Health and its money-tied-up cards
// (backend #3412, migration 000729). Serves the section's PostgREST reads from
// app/e2e/business-health/fixture-data.json, whose trips, amounts and dates are
// all made up, and checks the rendered page at phone and desktop width, in
// English and Japanese, saving full-page screenshots. The fixture page puts the
// section beside the real sidebar and inside the shell's main pane, so the
// widths measured here are the dashboard's.
//
// Two databases are played:
// - "000729": every view exists.
// - "before-000729": the four 000729 views are missing, as PostgREST answers
//   before the migration is applied; the new cards must stay hidden and the
//   rest of the section must still render.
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

const fixture = JSON.parse(readFileSync(new URL("../../app/e2e/business-health/fixture-data.json", import.meta.url), "utf8"));
const NEW_VIEWS = [
  "business_trip_capital_v",
  "business_weekly_turnover_v",
  "business_stock_turnover_v",
  "business_price_band_sell_through_v",
];
const CARDS = ["trip-capital-card", "weekly-turnover-card", "old-stock-card", "price-band-card"];
const VELOCITY_TITLE = { en: "Sales velocity (sold items only)", ja: "販売速度(販売済みのみ)" };
// The realized margin counts sales made for dollars (#3473), plus the margin
// sold in Japan released as the trip's Japanese stock sells: $5,014 less the
// $220 sold in Japan plus the $55 released (a quarter of the trip's import
// stock sold), with the $165 still in Japanese stock shown apart.
const REALIZED = { dollars: "$4,849", released: "$55", japan: "$165" };

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, prefer, range, accept, accept-profile, x-client-info",
};

async function serve(route, database) {
  const request = route.request();
  if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
  const url = new URL(request.url());
  const relation = url.pathname.split("/").pop();
  const headers = { ...cors, "content-type": "application/json" };
  if (url.pathname.endsWith("/rpc/get_trial_balance")) {
    return route.fulfill({ status: 200, headers, body: JSON.stringify([{ code: "3000", balance_usd: -30000 }]) });
  }
  if (database === "before-000729" && NEW_VIEWS.includes(relation)) {
    return route.fulfill({
      status: 404,
      headers,
      body: JSON.stringify({ code: "PGRST205", message: `Could not find the table 'public.${relation}' in the schema cache`, details: null, hint: null }),
    });
  }
  if (!(relation in fixture)) {
    return route.fulfill({ status: 404, headers, body: JSON.stringify({ code: "PGRST205", message: `no fixture for ${relation}` }) });
  }
  const rows = fixture[relation];
  // .single() asks for one object; .maybeSingle() and a list read ask for rows.
  const wantsObject = (request.headers()["accept"] ?? "").includes("vnd.pgrst.object");
  // Paged reads (the sales made in Japan, #3473) ask again from an offset
  // until a page comes back empty.
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const list = Array.isArray(rows) ? rows : [rows];
  const body = wantsObject ? list[0] : (offset > 0 ? [] : list);
  return route.fulfill({ status: 200, headers, body: JSON.stringify(body) });
}

async function box(locator, what) {
  const b = await locator.boundingBox();
  assert(b, `${what} has no box`);
  return b;
}

function overlaps(a, b) {
  return a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
}

const browser = await chromium.launch();
const evidence = [];
try {
  for (const viewport of [{ name: "phone", width: 390, height: 844 }, { name: "desktop", width: 1440, height: 900 }]) {
    for (const language of ["en", "ja"]) {
      for (const database of ["000729", "before-000729"]) {
        const stage = `${viewport.name} ${language} ${database}`;
        const context = await browser.newContext({ viewport, colorScheme: "dark", deviceScaleFactor: 1 });
        await context.addInitScript((lang) => localStorage.setItem("language", lang), language);
        let external = 0;
        await context.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          if (url.hostname === "127.0.0.1" && url.port === "54321") return serve(route, database);
          const loopback = ["127.0.0.1", "localhost", "[::1]", "::1"].includes(url.hostname);
          if (!loopback && url.protocol.startsWith("http")) {
            external += 1;
            return route.fulfill({ status: 503, body: "{}" });
          }
          return route.continue();
        });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(String(error)));
        await page.goto(`${appUrl}/e2e/business-health`, { waitUntil: "networkidle" });
        await page.getByText(VELOCITY_TITLE[language], { exact: true }).waitFor();

        const record = { stage, cards: {}, screenshot: `${viewport.name}-${language}-${database}.png` };
        // The section reads every view in one round; wait for it to land.
        await page.getByTestId("health-realized").getByText(REALIZED.dollars, { exact: true }).waitFor();
        const realized = await page.getByTestId("health-realized").innerText();
        assert(realized.includes(REALIZED.dollars) && realized.includes(REALIZED.released) && realized.includes(REALIZED.japan), `${stage}: realized margin is not split: ${realized}`);
        assert(!realized.includes("$5,014"), `${stage}: realized margin still adds the sales made in Japan: ${realized}`);
        // The export segment row: $70 sold for dollars, $220 in Japanese stock.
        const segmentRow = (await page.locator("tr", { has: page.getByRole("cell", { name: "export", exact: true }) }).first().innerText()).split(/\s+/).join(" ");
        assert(segmentRow.includes("$70") && segmentRow.includes("$220") && segmentRow.includes("43.8%"), `${stage}: export segment is not split: ${segmentRow}`);
        record.realized = realized.split(/\s+/).join(" ");
        if (database === "000729") {
          for (const id of CARDS) {
            const card = page.getByTestId(id);
            await card.waitFor();
            const cardBox = await box(card, `${stage} ${id}`);
            assert(cardBox.x >= 0 && cardBox.x + cardBox.width <= viewport.width + 1, `${stage}: ${id} spills out of the page ${JSON.stringify(cardBox)}`);
            const cardShot = `${viewport.name}-${language}-${id}.png`;
            await card.screenshot({ path: `${artifactRoot}/${cardShot}` });
            record.cards[id] = { x: Math.round(cardBox.x), width: Math.round(cardBox.width), height: Math.round(cardBox.height), screenshot: cardShot };
          }

          // Money tied up: newest trip first, one entry per trip with money in;
          // a block per trip on a phone, a table row from the sm width up, and
          // only one of the two on screen.
          const phone = viewport.width < 640;
          const shown = page.locator(phone ? "li[data-testid^='trip-capital-phone-']" : "tr[data-testid^='trip-capital-']");
          const other = page.locator(phone ? "tr[data-testid^='trip-capital-']" : "li[data-testid^='trip-capital-phone-']");
          assert(await shown.count() === 4, `${stage}: ${await shown.count()} trip entries, want 4`);
          for (let i = 0; i < 4; i += 1) assert(await shown.nth(i).isVisible(), `${stage}: trip entry ${i} is not visible`);
          for (let i = 0; i < await other.count(); i += 1) assert(!(await other.nth(i).isVisible()), `${stage}: the other trip layout is visible too`);
          const firstId = await shown.first().getAttribute("data-testid");
          assert(firstId.endsWith("-904"), `${stage}: the trip being planned is not first (${firstId})`);
          // Every figure of a trip entry sits inside the card.
          const capitalBox = await box(page.getByTestId("trip-capital-card"), `${stage} trip capital card`);
          const firstEntry = await box(shown.nth(1), `${stage} second trip entry`);
          assert(firstEntry.x + firstEntry.width <= capitalBox.x + capitalBox.width + 1, `${stage}: a trip entry is wider than its card`);

          // Weekly chart: twelve columns, none taller than the plot, labels apart.
          const columns = page.locator("[data-testid^='turnover-week-']");
          assert(await columns.count() === 12, `${stage}: ${await columns.count()} week columns, want 12`);
          const plot = await box(columns.first().locator(".."), `${stage} plot`);
          for (let i = 0; i < 12; i += 1) {
            const column = columns.nth(i);
            const bar = column.locator(":scope > div");
            const barBox = await bar.boundingBox();
            if (barBox) assert(barBox.y >= plot.y - 0.5 && barBox.y + barBox.height <= plot.y + plot.height + 0.5, `${stage}: week ${i} bar leaves the plot`);
            const columnBox = await box(column, `${stage} week ${i}`);
            assert(columnBox.width >= 10, `${stage}: week ${i} column is ${columnBox.width}px wide`);
          }
          const figure = page.getByTestId("weekly-turnover-card").locator("figure");
          const axisLabels = figure.locator("div[aria-hidden='true'] > span");
          const visible = [];
          for (let i = 0; i < await axisLabels.count(); i += 1) {
            const label = axisLabels.nth(i);
            if (!(await label.isVisible())) continue;
            const labelBox = await label.boundingBox();
            const hidden = await label.evaluate((el) => getComputedStyle(el).visibility === "hidden");
            if (labelBox && !hidden) visible.push({ text: await label.innerText(), box: labelBox });
          }
          for (let i = 0; i < visible.length; i += 1) {
            for (let j = i + 1; j < visible.length; j += 1) {
              assert(!overlaps(visible[i].box, visible[j].box), `${stage}: chart labels "${visible[i].text}" and "${visible[j].text}" overlap`);
            }
          }
          record.chartLabels = visible.map((label) => label.text);

          // Stat tiles and band rows hold their text.
          const clipped = await page.evaluate(() => {
            const out = [];
            for (const el of document.querySelectorAll("[data-testid='weekly-turnover-card'] .rounded-md, [data-testid^='price-band-'] span")) {
              if (el.scrollWidth > el.clientWidth + 1) out.push(el.textContent);
            }
            return out;
          });
          assert(clipped.length === 0, `${stage}: clipped text ${JSON.stringify(clipped)}`);

          // The old-stock target marker sits inside its track.
          const oldStock = page.getByTestId("old-stock-card");
          assert((await oldStock.innerText()).includes(language === "en" ? "Within target" : "目標内"), `${stage}: old stock is not within target`);
          assert(await page.getByTestId("price-band-card").locator("[data-testid^='price-band-']").count() === 5, `${stage}: not five bands`);
        } else {
          for (const id of CARDS) {
            assert(await page.getByTestId(id).count() === 0, `${stage}: ${id} renders without its view`);
          }
        }

        const overflow = await page.evaluate(() => ({
          inner: window.innerWidth,
          doc: document.documentElement.scrollWidth,
          body: document.body.scrollWidth,
        }));
        assert(overflow.doc <= overflow.inner + 1 && overflow.body <= overflow.inner + 1, `${stage}: horizontal page overflow ${JSON.stringify(overflow)}`);
        assert(errors.length === 0, `${stage}: page errors ${errors.join("; ")}`);
        assert(external === 0, `${stage}: ${external} requests left the machine`);

        await page.screenshot({ path: `${artifactRoot}/${record.screenshot}`, fullPage: true });
        evidence.push(record);
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
writeFileSync(`${artifactRoot}/evidence.json`, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(`business health fixture: ${evidence.length} checks passed`);
