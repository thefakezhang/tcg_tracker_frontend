// Browser evidence for purchase cost, overhead share and real profit (backend
// #3464, docs/real_profit.md) on the trips overview, All sales, Inventory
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
    japanStock: "Sold in Japan, after purchase cost and overhead share",
    japanShort: "Sold in JP",
    tripJapan: "Sold in Japan, after purchase cost: still in Japanese stock",
    soldForDollars: "Sold for dollars:",
    exportCard: "Fixture Card Export",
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
    japanStock: "日本で販売・仕入原価と経費配賦の差引後",
    japanShort: "日本販売",
    tripJapan: "日本販売分・仕入原価差引後: 日本在庫に滞留中",
    soldForDollars: "ドル販売分:",
    exportCard: "Fixture Card Export",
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

// Scroll boxes (overflow-x auto or scroll) whose content is wider than the
// box, so part of it is only reached by scrolling sideways. spills() skips
// them; at desktop width nothing in these sections may need it.
async function scrollsSideways(locator) {
  return locator.evaluate((root) => [root, ...root.querySelectorAll("*")]
    .filter((e) => ["auto", "scroll"].includes(getComputedStyle(e).overflowX) && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1)
    .slice(0, 5)
    .map((e) => ({ tag: e.tagName, text: (e.textContent ?? "").trim().slice(0, 60), scrollWidth: e.scrollWidth, clientWidth: e.clientWidth })));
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
      // Real profit counts sales made for dollars (#3473), plus the margin sold
      // in Japan released as the trip's Japanese stock sells. The trip bought
      // $65 of it at purchase cost; $5 was written off, and $20 of the $60
      // left has sold for dollars, so a third, $5.67, of the $17 is released.
      // The trip's $43 realized net less $17 plus $5.67 is $31.67, an ROI of
      // 22.1% on $143; the $11.33 still in Japanese stock has its own column
      // and line.
      await overview.getByTestId("trips-japan-stock").waitFor();
      const tripRow = (await overview.locator("tr", { hasText: "Fixture trip A" }).first().innerText()).split(/\s+/).join(" ");
      for (const figure of ["$54.00", "$12.00", "$31.67", "$5.67", "22.1%", "$11.33"]) {
        assert(tripRow.includes(figure), `${stage}: trips overview row lacks ${figure}: ${tripRow}`);
      }
      assert(!tripRow.includes("$43.00"), `${stage}: trips overview still shows the summed net: ${tripRow}`);
      assert((await overview.getByTestId("trips-japan-stock").innerText()).includes("$11"), `${stage}: overview Japan stock line is not $11`);

      // All sales: the three figures for the single sale, and the total.
      const sales = page.getByTestId("fixture-sales");
      await sales.getByRole("columnheader", { name: text.purchase, exact: true }).waitFor();
      await sales.getByRole("columnheader", { name: text.overhead, exact: true }).waitFor();
      await sales.getByRole("columnheader", { name: text.profit, exact: true }).waitFor();
      const firstSale = sales.locator("tr", { hasText: "Fixture Card One" }).first();
      await firstSale.waitFor();
      const saleText = await firstSale.innerText();
      for (const figure of ["$30", "$15", "$5 · 8.3%"]) assert(saleText.includes(figure), `${stage}: sale row lacks ${figure}: ${saleText}`);
      // The total counts the sales made for dollars; the two sales made in
      // Japan ($47 gross, $17 margin) are marked and shown apart.
      const salesTotals = sales.getByTestId("sales-totals");
      const salesTotalsText = await salesTotals.innerText();
      assert(salesTotalsText.includes(text.soldForDollars), `${stage}: All sales total is not for dollars: ${salesTotalsText}`);
      assert(salesTotalsText.includes("$47") && salesTotalsText.includes("$17"), `${stage}: All sales lacks the sales in Japan apart: ${salesTotalsText}`);
      assert(await sales.getByText(text.japanShort, { exact: true }).count() === 2, `${stage}: All sales does not mark the two sales made in Japan`);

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
      // The export line: $12 real profit for its eBay copy, $17 in Japanese
      // stock for its two copies sold in Japan; the summary keeps them apart.
      assert(economicsText.includes(`${text.japanStock} $17.00`), `${stage}: economics does not show the copies sold in Japan apart`);
      const economicsSummary = await economics.getByTestId("economics-summary").innerText();
      assert(economicsSummary.includes("$17.00") && economicsSummary.includes("$47.00"), `${stage}: economics summary lacks the Japan tile: ${economicsSummary}`);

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
      for (const figure of [`${text.purchase} $30`, `${text.overhead} $15`, `${text.japanStock} $10 · 40%`]) {
        assert(tripSalesText.includes(figure), `${stage}: trip Sales tab lacks "${figure}"`);
      }
      const tripTotals = await tripSales.getByTestId("sales-totals").innerText();
      assert(tripTotals.includes(text.soldForDollars) && tripTotals.includes("$17"), `${stage}: trip Sales tab total does not keep Japan apart: ${tripTotals}`);

      // The trip P&L: real profit $31.67 with the $5.67 it released named
      // beside it, the export sold in the US $12, and the $11.33 still in
      // Japanese stock on its own line; never the summed $43.
      const pnl = page.getByTestId("fixture-trip-pnl");
      await pnl.getByTestId("trip-pnl-japan-stock").waitFor();
      const pnlText = await pnl.innerText();
      for (const figure of ["$31.67", "$5.67", "33%", "$12.00", "$54.00", "$11.33", "$17.00", text.tripJapan]) {
        assert(pnlText.includes(figure), `${stage}: trip P&L lacks "${figure}"`);
      }
      assert(!pnlText.includes("$43.00"), `${stage}: trip P&L still shows the summed net`);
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
      for (const [id, section] of [["overview", overview], ["sales", sales], ["economics", economics], ["inventory", inventory], ["trip-sales", tripSales], ["trip-pnl", pnl], ["lots", lots]]) {
        const spilled = await spills(section);
        assert(spilled.length === 0, `${stage}: ${id} content spills out of its box ${JSON.stringify(spilled)}`);
        // Inventory's listing panel and the lot lines table already scroll
        // sideways at desktop width on main; they are tracked apart and left
        // out of this check, which covers the screens with profit figures.
        if (viewport.name === "desktop" && id !== "inventory" && id !== "lots") {
          const scrolled = await scrollsSideways(section);
          assert(scrolled.length === 0, `${stage}: ${id} needs sideways scrolling at desktop width ${JSON.stringify(scrolled)}`);
        }
      }
      for (const [id, section] of [["trip-sales", tripSales], ["trip-pnl", pnl], ["lots", lots]]) {
        await section.screenshot({ path: `${artifactRoot}/${viewport.name}-${language}-${id}.png` });
      }

      // Inventory economics detail for the export line, a dialog: its bridge
      // takes the copies sold in Japan out before the real profit, and nothing
      // in it runs wider than the sheet.
      const exportLine = economics.locator(`text="${text.exportCard}" >> visible=true`).first();
      await exportLine.click();
      const sheet = page.getByRole("dialog");
      await sheet.locator(`text=${text.japanStock} >> visible=true`).first().waitFor();
      const sheetText = await sheet.innerText();
      for (const figure of ["$29.00", "$17.00", "$12.00", text.japanShort]) {
        assert(sheetText.includes(figure), `${stage}: economics detail lacks "${figure}"`);
      }
      const sheetWidth = await sheet.evaluate((d) => ({ scrollWidth: d.scrollWidth, clientWidth: d.clientWidth }));
      assert(sheetWidth.scrollWidth <= sheetWidth.clientWidth + 1, `${stage}: economics detail is wider than its sheet ${JSON.stringify(sheetWidth)}`);
      const sheetSpills = await spills(sheet);
      assert(sheetSpills.length === 0, `${stage}: economics detail spills out of its box ${JSON.stringify(sheetSpills)}`);
      await sheet.screenshot({ path: `${artifactRoot}/${viewport.name}-${language}-economics-detail.png` });
      await page.keyboard.press("Escape");
      await sheet.waitFor({ state: "hidden" });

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
