// Browser evidence for purchase cost, overhead share and real profit (backend
// #3464, docs/real_profit.md) on the trips overview, All sales, Inventory
// economics and Inventory. Serves their PostgREST reads from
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
    travelUnsold: "Travel on unsold cards",
    purchase: "Purchase cost",
    overhead: "Overhead share",
    profit: "Real profit",
    carries: "Carries",
    profitOrCarries: "Real profit / carries",
  },
  ja: {
    travelUnsold: "未販売カードの旅費",
    purchase: "仕入原価",
    overhead: "経費配賦",
    profit: "実質利益",
    carries: "保有原価",
    profitOrCarries: "実質利益 / 保有原価",
  },
};

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, prefer, range, accept, accept-profile, x-client-info",
};

async function serve(route) {
  const request = route.request();
  if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
  const url = new URL(request.url());
  const relation = url.pathname.split("/").pop();
  const headers = { ...cors, "content-type": "application/json" };
  if (!(relation in fixture)) {
    return route.fulfill({ status: 404, headers, body: JSON.stringify({ code: "PGRST205", message: `no fixture for ${relation}` }) });
  }
  const rows = fixture[relation];
  const wantsObject = (request.headers()["accept"] ?? "").includes("vnd.pgrst.object");
  // Paged reads ask again from an offset until a page comes back empty.
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const list = Array.isArray(rows) ? rows : [rows];
  const body = wantsObject ? list[0] : (offset > 0 ? [] : list);
  return route.fulfill({ status: 200, headers, body: JSON.stringify(body) });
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
      await page.goto(`${appUrl}/e2e/real-profit`, { waitUntil: "networkidle" });

      // Trips overview: each trip's travel still on its unsold cards ($5 + $6).
      const overview = page.getByTestId("fixture-trips-overview");
      await overview.getByText(text.travelUnsold, { exact: true }).waitFor();
      assert((await overview.innerText()).includes("$11.00"), `${stage}: travel on unsold cards is not $11.00`);

      // All sales: the three figures for the single sale, and the total.
      const sales = page.getByTestId("fixture-sales");
      await sales.getByRole("columnheader", { name: text.purchase, exact: true }).waitFor();
      await sales.getByRole("columnheader", { name: text.overhead, exact: true }).waitFor();
      await sales.getByRole("columnheader", { name: text.profit, exact: true }).waitFor();
      const firstSale = sales.locator("tr", { hasText: "Fixture Card One" }).first();
      await firstSale.waitFor();
      const saleText = await firstSale.innerText();
      for (const figure of ["$30", "$15", "$5 · 8.3%"]) assert(saleText.includes(figure), `${stage}: sale row lacks ${figure}: ${saleText}`);

      // Inventory economics: purchase cost, overhead share, real profit and
      // what the unsold copies carry, never one folded figure.
      const economics = page.getByTestId("fixture-economics");
      await economics.locator('text="Fixture Card One" >> visible=true').first().waitFor();
      const economicsText = await economics.innerText();
      for (const figure of ["$40.00", "$12.00", "$58.00", "$26.00"]) {
        assert(economicsText.includes(figure), `${stage}: economics lacks ${figure}`);
      }
      assert(economicsText.includes(text.carries), `${stage}: economics does not say what unsold copies carry`);

      // Inventory: each holding's purchase cost, overhead share and what it carries.
      const inventory = page.getByTestId("fixture-inventory");
      await inventory.locator(`text=${text.carries} >> visible=true`).first().waitFor();
      const inventoryText = await inventory.innerText();
      for (const figure of ["$40.00", "$12.00", "$52.00"]) {
        assert(inventoryText.includes(figure), `${stage}: inventory totals lack ${figure}`);
      }

      const overflow = await page.evaluate(() => ({
        inner: window.innerWidth,
        doc: document.documentElement.scrollWidth,
      }));
      assert(errors.length === 0, `${stage}: page errors ${errors.join("; ")}`);
      assert(external === 0, `${stage}: ${external} requests left the machine`);
      const screenshot = `${viewport.name}-${language}.png`;
      await page.screenshot({ path: `${artifactRoot}/${screenshot}`, fullPage: true });
      for (const [id, section] of [["overview", overview], ["sales", sales], ["economics", economics], ["inventory", inventory]]) {
        await section.screenshot({ path: `${artifactRoot}/${viewport.name}-${language}-${id}.png` });
      }
      evidence.push({ stage, screenshot, overflow });
      await context.close();
    }
  }
} finally {
  await browser.close();
}
writeFileSync(`${artifactRoot}/evidence.json`, JSON.stringify(evidence, null, 2));
console.log(JSON.stringify(evidence, null, 2));
