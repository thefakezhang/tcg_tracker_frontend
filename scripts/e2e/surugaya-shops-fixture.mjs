// Browser evidence for the Suruga-ya shops view (backend #3642). Serves the
// view's RPCs from app/e2e/surugaya-shops/fixture-data.json, whose shops,
// cards, prices and fees are all made up, and walks the job the view exists
// for: a ¥230 card at a shop charging ¥1,280 to post it is a losing order, and
// adding the shop's other worth-buying copies turns it into a good one. Checks
// a 320 pixel phone to a wide desktop, in English and Japanese, saving
// screenshots.
//
// Two databases are played:
// - "missing": before migration 000746, every RPC is unknown (PGRST202).
// - "live": the fixture's shops and one shop's copies; a whole-shop read
//   request flips that shop's state to pending, as the backend does.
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

const fixture = JSON.parse(readFileSync(new URL("../../app/e2e/surugaya-shops/fixture-data.json", import.meta.url), "utf8"));

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function json(route, status, body) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function serve(context, database) {
  const calls = [];
  const summaries = structuredClone(fixture.summaries);
  await context.route("**/rest/v1/rpc/**", async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop();
    const body = route.request().postDataJSON() ?? {};
    calls.push({ name, body });
    if (database === "missing") {
      return json(route, 404, { code: "PGRST202", message: `Could not find the function public.${name}`, details: null, hint: null });
    }
    if (name === "surugaya_store_summaries") return json(route, 200, summaries);
    if (name === "surugaya_store_offers") return json(route, 200, fixture.offers[body.p_store_code] ?? []);
    if (name === "request_surugaya_store_read") {
      const shop = summaries.find((s) => s.store_code === body.p_store_code);
      if (!shop || shop.store_code === "online") {
        return json(route, 400, { code: "22023", message: "not a store a listing can be read for", details: null, hint: null });
      }
      shop.read_request_state = "pending";
      shop.read_requested_at = "2026-12-29T03:00:00Z";
      return json(route, 200, { request_id: 1, store_code: shop.store_code, state: "pending" });
    }
    return json(route, 404, { code: "PGRST202", message: `fixture serves no ${name}`, details: null, hint: null });
  });
  return calls;
}

async function assertNoOverflow(page, stage) {
  const r = await page.evaluate(() => ({
    inner: window.innerWidth,
    doc: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  assert(r.doc <= r.inner + 1 && r.body <= r.inner + 1, `${stage} overflows horizontally: ${JSON.stringify(r)}`);
}

async function open(browser, viewport, database, language) {
  const context = await browser.newContext({ viewport, colorScheme: "dark" });
  context.setDefaultNavigationTimeout(180_000);
  context.setDefaultTimeout(90_000);
  const calls = await serve(context, database);
  await context.addInitScript((lang) => {
    if (!window.sessionStorage.getItem("fixture-started")) {
      window.sessionStorage.setItem("fixture-started", "1");
      window.localStorage.clear();
      window.localStorage.setItem("language", lang);
    }
  }, language);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.clock.setFixedTime(new Date("2026-12-29T03:00:00Z"));
  await page.goto(`${appUrl}/e2e/surugaya-shops`);
  await page.getByTestId("surugaya-shops-view").waitFor();
  return { context, page, calls, errors };
}

// The rows on screen: the phone cards or the desktop table, whichever shows.
const visibleRows = (page, testId) => page.getByTestId(testId).filter({ visible: true });

const basketText = (page) => page.getByTestId("surugaya-basket").innerText();

const VIEWPORTS = [
  { name: "phone-320", width: 320, height: 700 },
  { name: "phone-390", width: 390, height: 844 },
  { name: "desktop-1440", width: 1440, height: 900 },
];

const evidence = [];
const browser = await chromium.launch();
try {
  for (const viewport of VIEWPORTS) {
    {
      const stage = `${viewport.name} missing`;
      const { context, page, errors } = await open(browser, viewport, "missing", "en");
      await page.getByTestId("surugaya-waiting").waitFor();
      assert(await page.getByTestId("surugaya-shops-view").getByRole("alert").count() === 0, `${stage}: an error shows before the migration`);
      await assertNoOverflow(page, stage);
      assert(errors.length === 0, `${stage}: page errors ${errors.join("; ")}`);
      await context.close();
    }
    for (const language of viewport.name === "phone-320" ? ["en"] : ["en", "ja"]) {
      const stage = `${viewport.name} ${language}`;
      const en = language === "en";
      const { context, page, calls, errors } = await open(browser, viewport, "live", language);

      // The list: shops with something worth buying, the unread one hidden.
      await visibleRows(page, "surugaya-shop-row").first().waitFor();
      assert(await visibleRows(page, "surugaya-shop-row").count() === 3, `${stage}: worth-only should show 3 shops`);
      const central = visibleRows(page, "surugaya-shop-row").filter({ hasText: "Fixture Shop Central" });
      assert((await central.innerText()).includes(en ? "¥880 to ¥2,200" : "¥880〜¥2,200"), `${stage}: a by-prefecture shop should show its range before a prefecture is chosen`);
      await page.screenshot({ path: `${artifactRoot}/${viewport.name}-${language}-shops.png`, fullPage: true });
      await assertNoOverflow(page, `${stage} shops`);

      // One shop: the ¥230 card alone, posted to Hokkaido, is a losing order.
      await central.click();
      await visibleRows(page, "surugaya-offer-row").first().waitFor();
      assert(new URL(page.url()).searchParams.get("shop") === "900001", `${stage}: the open shop is not in the URL`);
      assert(await visibleRows(page, "surugaya-offer-row").count() === 5, `${stage}: worth-only should show 5 copies`);
      const pick = (name) => visibleRows(page, "surugaya-offer-row").filter({ hasText: name }).getByTestId("surugaya-pick").check();
      await pick("Fixture Mouse");
      let basket = await basketText(page);
      assert(basket.includes("¥230") && basket.includes("¥7"), `${stage}: cards and fee wrong: ${basket}`);
      await page.locator("select").selectOption("北海道");
      basket = await basketText(page);
      assert(basket.includes("¥1,280") && basket.includes("¥1,517") && basket.includes("-$5.61"), `${stage}: the lone card to Hokkaido: ${basket}`);
      await page.screenshot({ path: `${artifactRoot}/${viewport.name}-${language}-one-card.png`, fullPage: true });

      // Filling the order with the shop's other worth-buying copies.
      for (const name of ["Fixture Dragon ex", "Fixture Lizard", "Fixture Fox"]) await pick(name);
      basket = await basketText(page);
      assert(basket.includes("¥8,530") && basket.includes("¥256") && basket.includes("¥10,066") && basket.includes("$38.18"), `${stage}: the filled order: ${basket}`);
      await page.screenshot({ path: `${artifactRoot}/${viewport.name}-${language}-filled.png`, fullPage: true });
      await assertNoOverflow(page, `${stage} filled`);

      // Past the campaign's ¥10,000, postage is free.
      await page.getByLabel(en ? "Only copies worth buying" : "買う価値のある在庫のみ").uncheck();
      assert(await visibleRows(page, "surugaya-offer-row").count() === 8, `${stage}: every copy should show`);
      for (const name of ["Fixture Turtle", "Fixture Bulb"]) await pick(name);
      basket = await basketText(page);
      assert(basket.includes("¥10,110") && basket.includes("¥10,413"), `${stage}: the campaign should make postage free: ${basket}`);

      // A typed fee wins, and the basket survives a reload.
      const typed = page.getByLabel(en ? "Shipping you saw (¥)" : "確認した送料(円)");
      await typed.fill("500");
      await typed.press("Tab");
      basket = await basketText(page);
      assert(basket.includes("¥10,913"), `${stage}: the typed fee should win: ${basket}`);
      await page.reload();
      await visibleRows(page, "surugaya-offer-row").first().waitFor();
      basket = await basketText(page);
      assert(basket.includes("¥10,913"), `${stage}: the basket did not survive a reload: ${basket}`);

      // Asking for the whole shop.
      await page.getByTestId("surugaya-read-whole").click();
      await page.getByText(en ? "Whole-shop read requested" : "全在庫の読込を依頼済み").first().waitFor();
      assert(calls.some((c) => c.name === "request_surugaya_store_read" && c.body.p_store_code === "900001"), `${stage}: the request was not sent`);
      await assertNoOverflow(page, `${stage} shop`);
      assert(errors.length === 0, `${stage}: page errors ${errors.join("; ")}`);
      evidence.push({ stage, rpcs: calls.map((c) => c.name) });
      await context.close();
    }
  }
} finally {
  await browser.close();
}
writeFileSync(`${artifactRoot}/evidence.json`, JSON.stringify(evidence, null, 2));
console.log(JSON.stringify(evidence));
