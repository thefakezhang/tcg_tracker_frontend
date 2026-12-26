// Browser evidence for purchase cost, overhead share and real profit (backend
// #3464, docs/real_profit.md) and the All sales period summary
// (docs/sales_period_profit.md) on the trips overview, All sales, Inventory
// economics, Inventory, the trip Sales tab, the lot lines and the card detail.
// Serves their PostgREST reads from
// app/e2e/real-profit/fixture-data.json, whose trips, cards and amounts are all
// made up, and checks the rendered page at phone and desktop width, in English
// and Japanese, saving full-page screenshots.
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

const fixture = JSON.parse(readFileSync(new URL("../../app/e2e/real-profit/fixture-data.json", import.meta.url), "utf8"));

const TEXT = {
  en: {
    openCard: "Open Fixture Card One",
    list: "List",
    stockByLot: "Current stock by lot",
    travelUnsold: "Travel on unsold cards",
    purchase: "Purchase cost",
    overhead: "Overhead share",
    profit: "Real profit",
    carries: "Carries",
    profitOrCarries: "Real profit / carries",
    writtenOff: "Written off",
    fees: "Fees and postage",
    tripCosts: "Trip and shipment costs paid in this period",
    runningCosts: "Running costs paid in this period",
  },
  ja: {
    openCard: "Open Fixture Card One",
    list: "リスト",
    stockByLot: "現在庫（ロット別）",
    travelUnsold: "未販売カードの旅費",
    purchase: "仕入原価",
    overhead: "経費配賦",
    profit: "実質利益",
    carries: "保有原価",
    profitOrCarries: "実質利益 / 保有原価",
    writtenOff: "除却済み",
    fees: "手数料・送料",
    tripCosts: "この期間に支払った旅費・発送費用",
    runningCosts: "この期間に支払った運営費",
  },
};

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, prefer, range, accept, accept-profile, x-client-info",
};

// Relations a screen read that the fixture does not serve, for the evidence.
const unserved = new Set();

async function serve(route) {
  const request = route.request();
  if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
  const url = new URL(request.url());
  const relation = url.pathname.split("/").pop();
  const headers = { ...cors, "content-type": "application/json" };
  if (!(relation in fixture)) {
    unserved.add(relation);
    return route.fulfill({ status: 404, headers, body: JSON.stringify({ code: "PGRST205", message: `no fixture for ${relation}` }) });
  }
  const rows = fixture[relation];
  const wantsObject = (request.headers()["accept"] ?? "").includes("vnd.pgrst.object");
  // Paged reads ask again from an offset until a page comes back empty.
  const offset = Number(url.searchParams.get("offset") ?? 0);
  let list = Array.isArray(rows) ? rows : [rows];
  // Honour equality filters (lot_id=eq.5, card_id=eq.101, game=eq.pokemon) on
  // the columns a row carries, so one screen's read does not get another's rows.
  for (const [column, value] of url.searchParams) {
    if (!value.startsWith("eq.")) continue;
    list = list.filter((row) => !(column in row) || String(row[column]) === value.slice(3));
  }
  const body = wantsObject ? (list[0] ?? null) : (offset > 0 ? [] : list);
  return route.fulfill({ status: 200, headers, body: JSON.stringify(body) });
}

// Elements whose content runs past their own box and stays visible, so it
// spills over a neighbour or out of a dialog. Truncated text clips and is not
// counted. The page-width check can't see these: they overflow inside a card,
// or inside a dialog's portal.
async function spills(locator) {
  return locator.evaluate((root) => [root, ...root.querySelectorAll("*")]
    .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === "visible")
    .slice(0, 5)
    .map((e) => ({ tag: e.tagName, text: (e.textContent ?? "").trim().slice(0, 60), scrollWidth: e.scrollWidth, clientWidth: e.clientWidth })));
}

const browser = await chromium.launch();
const evidence = [];
try {
  for (const viewport of [{ name: "phone", width: 390, height: 844 }, { name: "desktop", width: 1440, height: 900 }]) {
    for (const language of ["en", "ja"]) {
      const stage = `${viewport.name} ${language}`;
      const text = TEXT[language];
      const context = await browser.newContext({ viewport, colorScheme: "dark", deviceScaleFactor: 1 });
      await context.addInitScript((lang) => localStorage.setItem("language", lang), language);
      let external = 0;
      await context.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.hostname === "127.0.0.1" && url.port === "54321") return serve(route);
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
      // Every relation the screens read is served, so a console error is a
      // real one.
      const consoleErrors = [];
      page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text().slice(0, 300)); });
      await page.goto(`${appUrl}/e2e/real-profit`, { waitUntil: "networkidle" });

      // Trips overview: each trip's travel still on its unsold cards ($5 + $6).
      const overview = page.getByTestId("fixture-trips-overview");
      await overview.getByText(text.travelUnsold, { exact: true }).waitFor();
      assert((await overview.innerText()).includes("$11.00"), `${stage}: travel on unsold cards is not $11.00`);

      // All sales: the period summary walks $120 of sales down to the books'
      // profit: less $47 purchase cost, $19 fees and postage, $30 of trip
      // costs paid and $6 of running costs is $18, 15% of sales.
      const sales = page.getByTestId("fixture-sales");
      const periodProfit = sales.getByTestId("period-profit");
      await periodProfit.waitFor();
      assert((await periodProfit.innerText()).trim() === "$18 · 15%", `${stage}: period profit is ${await periodProfit.innerText()}`);
      const salesSummaryText = await sales.locator("section").first().innerText();
      for (const label of [text.tripCosts, text.runningCosts]) {
        assert(salesSummaryText.includes(label), `${stage}: the period summary lacks "${label}"`);
      }
      // The sales' own figures: fees and postage, purchase cost, overhead share
      // and real profit, for the single sale, and the table total.
      await sales.getByRole("columnheader", { name: text.fees, exact: true }).waitFor();
      await sales.getByRole("columnheader", { name: text.purchase, exact: true }).waitFor();
      await sales.getByRole("columnheader", { name: text.overhead, exact: true }).waitFor();
      await sales.getByRole("columnheader", { name: text.profit, exact: true }).waitFor();
      const firstSale = sales.locator("tr", { hasText: "Fixture Card One" }).first();
      await firstSale.waitFor();
      const saleText = await firstSale.innerText();
      for (const figure of ["$10", "$30", "$15", "$5 · 8.3%"]) assert(saleText.includes(figure), `${stage}: sale row lacks ${figure}: ${saleText}`);

      // Inventory economics: purchase cost, overhead share, real profit and
      // what the unsold copies carry, never one folded figure.
      const economics = page.getByTestId("fixture-economics");
      await economics.locator('text="Fixture Card One" >> visible=true').first().waitFor();
      const economicsText = await economics.innerText();
      for (const figure of ["$40.00", "$12.00", "$58.00", "$26.00"]) {
        assert(economicsText.includes(figure), `${stage}: economics lacks ${figure}`);
      }
      assert(economicsText.includes(text.carries), `${stage}: economics does not say what unsold copies carry`);
      // A written-off line (nothing sold, nothing on hand) still shows its real
      // profit and a status in words.
      assert(economicsText.includes(text.writtenOff), `${stage}: a written-off line has no status in words`);
      assert(economicsText.includes(`${text.profit} $0.00`), `${stage}: a written-off line shows no real profit`);

      // Inventory: each holding's purchase cost, overhead share and what it carries.
      const inventory = page.getByTestId("fixture-inventory");
      await inventory.locator(`text=${text.carries} >> visible=true`).first().waitFor();
      const inventoryText = await inventory.innerText();
      for (const figure of ["$40.00", "$12.00", "$52.00"]) {
        assert(inventoryText.includes(figure), `${stage}: inventory totals lack ${figure}`);
      }

      // The trip Sales tab: the same sale, each figure naming its stage.
      const tripSales = page.getByTestId("fixture-trip-sales");
      await tripSales.locator(`text=${text.profit} $5 · 8.3% >> visible=true`).first().waitFor();
      const tripSalesText = await tripSales.innerText();
      for (const figure of [`${text.purchase} $30`, `${text.overhead} $15`]) {
        assert(tripSalesText.includes(figure), `${stage}: trip Sales tab lacks "${figure}"`);
      }
      // The sales history in List view: a lot's item rows label their real
      // profit on a phone, and nothing may run over the row's actions.
      await tripSales.getByRole("tab", { name: text.list, exact: true }).last().click();
      await tripSales.locator(`text=${text.profit} $5 · 8.3% >> visible=true`).first().waitFor();

      // Lot lines: open the lot; the sold line shows its real profit and what
      // its unsold copies carry, the unsold line its overhead share and what it
      // carries, never one summed figure.
      const lots = page.getByTestId("fixture-lots");
      await lots.getByRole("button", { name: /^Fixture shop/ }).first().click();
      await lots.locator(`text=${text.overhead} $12.00 >> visible=true`).first().waitFor();
      const lotText = await lots.innerText();
      for (const figure of [`${text.overhead} $6.00`, `${text.carries} $26.00`, text.profit]) {
        assert(lotText.includes(figure), `${stage}: lot lines lack "${figure}"`);
      }
      assert(!lotText.includes("$52.00 "), `${stage}: a lot line sums purchase cost and overhead`);

      const overflow = await page.evaluate(() => ({
        inner: window.innerWidth,
        doc: document.documentElement.scrollWidth,
      }));
      assert(overflow.doc <= overflow.inner + 1, `${stage}: horizontal page overflow ${JSON.stringify(overflow)}`);
      for (const [id, section] of [["overview", overview], ["sales", sales], ["economics", economics], ["inventory", inventory], ["trip-sales", tripSales], ["lots", lots]]) {
        const spilled = await spills(section);
        assert(spilled.length === 0, `${stage}: ${id} content spills out of its box ${JSON.stringify(spilled)}`);
      }
      for (const [id, section] of [["trip-sales", tripSales], ["lots", lots]]) {
        await section.screenshot({ path: `${artifactRoot}/${viewport.name}-${language}-${id}.png` });
      }

      // Card detail: per source lot, purchase cost and overhead share per copy,
      // and what the copies on hand carry.
      await page.getByRole("button", { name: text.openCard }).click();
      const dialog = page.getByRole("dialog");
      await dialog.locator(`text=${text.purchase} $10.00/ea >> visible=true`).first().waitFor();
      const dialogText = await dialog.innerText();
      for (const figure of [`${text.overhead} $3.00/ea`, "$26.00"]) {
        assert(dialogText.includes(figure), `${stage}: card detail lacks "${figure}"`);
      }
      // The dialog renders in a portal, opened after the page-width check, so
      // it gets its own: its content fits its width, and nothing in the stock
      // rows (purchase cost, overhead share, Sell) spills. The scan stays on
      // those rows: the tag switches above them report a wider scrollWidth
      // from their sliding thumb, which is not a spill.
      const dialogWidth = await dialog.evaluate((d) => ({ scrollWidth: d.scrollWidth, clientWidth: d.clientWidth }));
      assert(dialogWidth.scrollWidth <= dialogWidth.clientWidth, `${stage}: card detail is wider than its dialog ${JSON.stringify(dialogWidth)}`);
      const stockRows = dialog.locator("div.rounded-md", { has: page.getByText(text.stockByLot, { exact: true }) }).last();
      await stockRows.waitFor();
      const stockSpills = await spills(stockRows);
      assert(stockSpills.length === 0, `${stage}: card detail stock rows spill out of their box ${JSON.stringify(stockSpills)}`);
      await dialog.screenshot({ path: `${artifactRoot}/${viewport.name}-${language}-card-detail.png` });
      await page.keyboard.press("Escape");

      assert(errors.length === 0, `${stage}: page errors ${errors.join("; ")}`);
      assert(consoleErrors.length === 0, `${stage}: console errors ${consoleErrors.join("; ")}`);
      assert(unserved.size === 0, `${stage}: reads the fixture does not serve: ${[...unserved].join(", ")}`);
      assert(external === 0, `${stage}: ${external} requests left the machine`);
      const screenshot = `${viewport.name}-${language}.png`;
      await page.screenshot({ path: `${artifactRoot}/${screenshot}`, fullPage: true });
      for (const [id, section] of [["overview", overview], ["sales", sales], ["economics", economics], ["inventory", inventory]]) {
        await section.screenshot({ path: `${artifactRoot}/${viewport.name}-${language}-${id}.png` });
      }
      evidence.push({ stage, screenshot, overflow, dialogWidth, consoleErrors });
      await context.close();
    }
  }
} finally {
  await browser.close();
}
evidence.push({ unserved: [...unserved].sort() });
writeFileSync(`${artifactRoot}/evidence.json`, JSON.stringify(evidence, null, 2));
console.log(JSON.stringify(evidence, null, 2));
