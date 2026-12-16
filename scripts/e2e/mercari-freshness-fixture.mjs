// Browser evidence for the top of the Mercari tab: the Leads feed's title with
// its freshness line, and the stopped-chain banner above them (tcg_tracker
// #3248). The tab has been the Leads feed alone since 2026-12-16, with no feed
// switch. Renders the real tab at app/e2e/mercari-freshness with a fixed
// freshness answer per state, checks the line, the banner and the layout at
// desktop and phone widths in English and Japanese, and saves screenshots.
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
    state: "delivering", language: "en",
    line: ["Newest scan 18 min ago", "On-sale re-check 20 min ago"], alert: null,
  },
  {
    state: "scans-stopped", language: "en",
    line: ["Newest scan 4 d ago"], alert: ["Mercari scans have stopped", "JST (4 d ago)", "may already be sold"],
  },
  {
    state: "rechecks-stalled", language: "en",
    line: ["Newest scan 9 min ago", "On-sale re-check 3 h ago"],
    alert: ["On-sale re-checks have stopped", "Listings waiting for a re-check: 255."],
  },
  {
    state: "unavailable", language: "en",
    line: ["Feed freshness could not be loaded"], alert: null,
  },
  // A link saved while the tab still had a Verified feed opens on Leads, and
  // the retired param leaves the address.
  {
    state: "delivering", language: "en", savedVerifiedLink: true,
    line: ["Newest scan 18 min ago", "On-sale re-check 20 min ago"], alert: null,
  },
  {
    state: "delivering", language: "ja",
    line: ["最新スキャン 18分前", "販売中の再確認 20分前"], alert: null,
  },
  {
    state: "scans-stopped", language: "ja",
    line: ["最新スキャン 4日前"], alert: ["メルカリのスキャンが止まっています", "以降（4日前）"],
  },
  {
    state: "rechecks-stalled", language: "ja",
    line: ["最新スキャン 9分前", "販売中の再確認 3時間前"],
    alert: ["販売中の再確認が止まっています", "再確認待ちが255件"],
  },
];

const TITLES = { en: "Mercari leads", ja: "メルカリのリード" };

async function box(locator, what) {
  const b = await locator.boundingBox();
  assert(b, `${what} has no box`);
  return b;
}

// Where an element's first line of text sits: a zero-size inline box placed
// before its text rests on the baseline.
async function baseline(locator) {
  return locator.evaluate((element) => {
    const probe = document.createElement("span");
    probe.style.cssText = "display:inline-block;width:0;height:0";
    const text = element.querySelector("span") ?? element;
    text.prepend(probe);
    const y = probe.getBoundingClientRect().bottom;
    probe.remove();
    return y;
  });
}

const browser = await chromium.launch();
const evidence = [];
try {
  for (const viewport of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
    for (const c of CASES) {
      const name = `${c.language}-${c.state}${c.savedVerifiedLink ? "-saved-verified-link" : ""}`;
      const stage = `${viewport.name} ${name}`;
      const context = await browser.newContext({ viewport, colorScheme: "dark" });
      await context.addInitScript((language) => localStorage.setItem("language", language), c.language);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.goto(`${appUrl}/e2e/mercari-freshness?state=${c.state}${c.savedVerifiedLink ? "&feed=verified" : ""}`);

      const line = page.getByTestId("mercari-freshness");
      await line.waitFor();
      const lineText = await line.innerText();
      for (const want of c.line) assert(lineText.includes(want), `${stage}: line "${lineText}" lacks "${want}"`);

      // The tab is the Leads feed alone: its title, and no feed switch.
      const heading = page.getByRole("heading", { level: 1 });
      await heading.waitFor();
      assert(await heading.innerText() === TITLES[c.language], `${stage}: heading is "${await heading.innerText()}"`);
      assert(await page.getByRole("tablist").count() === 0, `${stage}: a feed switch is still rendered`);
      assert(await page.getByRole("tab").count() === 0, `${stage}: a feed tab is still rendered`);
      if (c.savedVerifiedLink) {
        const search = await page.evaluate(() => window.location.search);
        assert(!search.includes("feed="), `${stage}: the retired feed param is still in the address: ${search}`);
        assert(search.includes(`state=${c.state}`), `${stage}: the address lost its other params: ${search}`);
      }

      const headingBox = await box(heading, `${stage} heading`);
      const lineBox = await box(line, `${stage} freshness line`);
      const subtitle = heading.locator("xpath=../following-sibling::p");
      const subtitleBox = await box(subtitle, `${stage} subtitle`);
      const controls = page.locator("section[aria-labelledby='mercari-leads-title'] > div").nth(1);
      const controlsBox = await box(controls, `${stage} controls card`);
      if (viewport.name === "desktop") {
        // Beside the title: on its baseline, ending at the feed's right edge.
        assert(lineBox.x >= headingBox.x + headingBox.width, `${stage}: the line ${JSON.stringify(lineBox)} is not right of the title ${JSON.stringify(headingBox)}`);
        const drift = Math.abs(await baseline(line) - await baseline(heading));
        assert(drift <= 1, `${stage}: the line sits ${drift}px off the title's baseline`);
        const right = lineBox.x + lineBox.width;
        const edge = controlsBox.x + controlsBox.width;
        assert(Math.abs(right - edge) <= 1, `${stage}: the line ends at ${right}, the feed at ${edge}`);
      } else {
        // Beneath the title and above the subtitle, on the title's left edge.
        assert(lineBox.y >= headingBox.y + headingBox.height, `${stage}: the line overlaps the title`);
        assert(Math.abs(lineBox.x - headingBox.x) <= 1, `${stage}: the line starts at ${lineBox.x}, the title at ${headingBox.x}`);
      }
      assert(subtitleBox.y >= lineBox.y + lineBox.height, `${stage}: the subtitle overlaps the freshness line`);
      assert(subtitleBox.y >= headingBox.y + headingBox.height, `${stage}: the subtitle overlaps the title`);

      const alerts = page.getByTestId("mercari-freshness-alert");
      if (c.alert) {
        assert(await alerts.count() === 1, `${stage}: expected one banner, found ${await alerts.count()}`);
        const alertText = await alerts.innerText();
        for (const want of c.alert) assert(alertText.includes(want), `${stage}: banner "${alertText}" lacks "${want}"`);
        const alertBox = await box(alerts, `${stage} banner`);
        // Above the title, as wide as the feed beneath it, a 16px gap between.
        assert(alertBox.y + alertBox.height <= headingBox.y, `${stage}: banner is not above the title`);
        const gap = Math.min(headingBox.y, lineBox.y) - (alertBox.y + alertBox.height);
        assert(Math.abs(gap - 16) <= 2, `${stage}: ${gap}px between the banner and the title row`);
        assert(Math.abs(alertBox.x - controlsBox.x) <= 1 && Math.abs(alertBox.width - controlsBox.width) <= 1,
          `${stage}: banner ${JSON.stringify(alertBox)} does not span the feed ${JSON.stringify(controlsBox)}`);
      } else {
        assert(await alerts.count() === 0, `${stage}: unexpected banner`);
      }

      const overflow = await page.evaluate(() => ({
        inner: window.innerWidth,
        doc: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
      }));
      assert(overflow.doc <= overflow.inner + 1 && overflow.body <= overflow.inner + 1, `${stage}: horizontal overflow ${JSON.stringify(overflow)}`);
      assert(errors.length === 0, `${stage}: page errors ${errors.join("; ")}`);

      const file = `${viewport.name}-${name}.png`;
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
