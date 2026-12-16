// Browser evidence for the Mercari tab's freshness line and stopped-chain
// banner (tcg_tracker #3248). Renders the real tab at app/e2e/mercari-freshness
// with a fixed freshness answer per state, checks the line, the banner and the
// layout at desktop and phone widths in English and Japanese, and saves
// screenshots.
import { mkdirSync, writeFileSync } from "node:fs";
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

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const CASES = [
  {
    state: "delivering", feed: "leads", language: "en",
    line: ["Newest scan 18 min ago", "On-sale re-check 20 min ago"], alert: null,
  },
  {
    state: "scans-stopped", feed: "leads", language: "en",
    line: ["Newest scan 4 d ago"], alert: ["Mercari scans have stopped", "JST (4 d ago)", "may already be sold"],
  },
  {
    state: "rechecks-stalled", feed: "leads", language: "en",
    line: ["Newest scan 9 min ago", "On-sale re-check 3 h ago"],
    alert: ["On-sale re-checks have stopped", "Listings waiting for a re-check: 255."],
  },
  {
    state: "delivering", feed: "verified", language: "en",
    line: ["Nothing has been published to this feed yet"], alert: null,
  },
  {
    state: "rechecks-stalled", feed: "verified", language: "en",
    line: ["Published 26 h ago"], alert: null,
  },
  {
    state: "scans-stopped", feed: "leads", language: "ja",
    line: ["最新スキャン 4日前"], alert: ["メルカリのスキャンが止まっています", "以降（4日前）"],
  },
];

async function box(locator, what) {
  const b = await locator.boundingBox();
  assert(b, `${what} has no box`);
  return b;
}

const browser = await chromium.launch();
const evidence = [];
try {
  for (const viewport of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
    for (const c of CASES) {
      const stage = `${viewport.name} ${c.language} ${c.feed} ${c.state}`;
      const context = await browser.newContext({ viewport, colorScheme: "dark" });
      await context.addInitScript((language) => localStorage.setItem("language", language), c.language);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      const feed = c.feed === "verified" ? "&feed=verified" : "";
      await page.goto(`${appUrl}/e2e/mercari-freshness?state=${c.state}${feed}`);

      const line = page.getByTestId("mercari-freshness");
      await line.waitFor();
      const lineText = await line.innerText();
      for (const want of c.line) assert(lineText.includes(want), `${stage}: line "${lineText}" lacks "${want}"`);

      const tabs = page.getByRole("tablist");
      const tabsBox = await box(tabs, `${stage} feed switch`);
      const lineBox = await box(line, `${stage} freshness line`);
      // Beside the switch where it fits, otherwise wrapped beneath it; never
      // above it or overlapping it.
      const beside = lineBox.x >= tabsBox.x + tabsBox.width
        && Math.abs((lineBox.y + lineBox.height / 2) - (tabsBox.y + tabsBox.height / 2)) <= 4;
      const beneath = lineBox.y >= tabsBox.y + tabsBox.height;
      assert(beside || beneath, `${stage}: line ${JSON.stringify(lineBox)} sits neither beside nor beneath the switch ${JSON.stringify(tabsBox)}`);
      if (viewport.name === "desktop") assert(beside, `${stage}: on desktop the line wraps under the switch`);

      const alerts = page.getByTestId("mercari-freshness-alert");
      if (c.alert) {
        assert(await alerts.count() === 1, `${stage}: expected one banner, found ${await alerts.count()}`);
        const alertText = await alerts.innerText();
        for (const want of c.alert) assert(alertText.includes(want), `${stage}: banner "${alertText}" lacks "${want}"`);
        const alertBox = await box(alerts, `${stage} banner`);
        const rowBox = await box(tabs.locator("xpath=../.."), `${stage} switch row`);
        assert(alertBox.y >= lineBox.y + lineBox.height, `${stage}: banner is not below the line`);
        assert(Math.abs(alertBox.width - rowBox.width) <= 1, `${stage}: banner ${alertBox.width}px is not the row's full ${rowBox.width}px`);
      } else {
        assert(await alerts.count() === 0, `${stage}: unexpected banner`);
      }

      // The tab's own heading still follows the switch row.
      const heading = page.getByRole("heading", { level: 1 });
      await heading.waitFor();
      const headingBox = await box(heading, `${stage} heading`);
      assert(headingBox.y >= lineBox.y + lineBox.height, `${stage}: the feed heading overlaps the freshness line`);

      const overflow = await page.evaluate(() => ({
        inner: window.innerWidth,
        doc: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
      }));
      assert(overflow.doc <= overflow.inner + 1 && overflow.body <= overflow.inner + 1, `${stage}: horizontal overflow ${JSON.stringify(overflow)}`);
      assert(errors.length === 0, `${stage}: page errors ${errors.join("; ")}`);

      const file = `${viewport.name}-${c.language}-${c.feed}-${c.state}.png`;
      await page.screenshot({ path: `${artifactRoot}/${file}`, fullPage: false });
      evidence.push({ stage, line: lineText, alert: c.alert ? await alerts.innerText() : null, screenshot: file });
      await context.close();
    }
  }
} finally {
  await browser.close();
}
writeFileSync(`${artifactRoot}/evidence.json`, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(`mercari freshness fixture: ${evidence.length} checks passed`);
