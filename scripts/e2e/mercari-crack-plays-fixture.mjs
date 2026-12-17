// Browser evidence for other graders' slabs in the Mercari leads tab, valued
// as if cracked and sold raw at Near Mint, capped at the card's Card Ladder
// PSA 9 price (backend 000721, tcg_tracker #3313). Renders the real tab at
// app/e2e/mercari-crack-plays with fixed leads (two priced crack rows beside a
// plain raw lead, a priced crack auction, unpriced crack rows and auctions,
// and with the screened rows shown the Lillie's Clefairy ex hidden at its
// Card Ladder cap and a crack row with no raw value), checks the badge, the
// value and cap lines, the crack bars, the reasons and the crack screen notes
// (at the raw value, and at the cap under it) at desktop and phone widths in
// English and Japanese, checks the layout, and saves screenshots.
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

const WORDS = {
  en: {
    badge: "Other grader's slab",
    raw: "Raw",
    cappedValue: "$71.25 · Cracked, sold as raw Near Mint",
    cappedCap: "Raw Near Mint $128.96 (Provisional eBay value), capped at its PSA 9 price $71.25",
    underCap: "Raw Near Mint $54.00 (TCGplayer market), under its PSA 9 price $58.99",
    bars: "Held to a cracked slab's bars: 1.15x and $20 of profit, not 1.0x and $10",
    crossCheck: "the raw value is the lower",
    maxBidHint: "max bid: the highest that still clears a cracked slab's 1.15x and $20 of profit",
    poolReason: "Unpriced: its raw value rests on 180 days of sales, and a cracked slab is valued only on 60 days or less",
    mayClear: "At its raw Near Mint value ($120.00,",
    cappedNever: "Even at its raw Near Mint value capped at its Card Ladder PSA price ($201.60,",
    cappedMay: "At its raw Near Mint value capped at its Card Ladder PSA price ($96.00,",
    thinScreen: "Best price on file: $41.00 (eBay sale,",
    laneHint: "Another grader's slab is screened against 1.15x and $20 of profit instead: when it has a raw Near Mint value, at that value, capped at its Card Ladder PSA price if the card has one; otherwise at 2x its best price.",
    noRawNever: "Even at 2x its best price on file ($25.00, TCGplayer,",
    crackBars: "could not clear a cracked slab's 1.15x and $20 of profit at its ask",
    feedBars: "1.0x and $10",
    unreadReason: "Unpriced: the title names another grader's slab but no grade that can be read",
    neverClears: "Even at its raw Near Mint value ($32.96,",
    noCapReason: "Unpriced: no Card Ladder PSA 9 or PSA 8 price on 3 or more sales to cap it",
    screenedToggle: "Show rows that can't be deals",
  },
  ja: {
    badge: "PSA 以外の鑑定品",
    raw: "素のカード",
    cappedValue: "$71.25 · ケースから出し、素のカードの美品として売る想定",
    cappedCap: "素のカードの美品 $128.96（eBay による暫定の価値）、上限は PSA 9 の価格 $71.25",
    underCap: "素のカードの美品 $54.00（TCGplayer のマーケット価格）、PSA 9 の価格 $58.99 を下回る",
    bars: "ケースから出す鑑定品の条件：1.15倍と利益20ドル（通常は1.0倍と利益10ドル）",
    crossCheck: "素のカードの価値は低い方",
    maxBidHint: "上限入札額：ケースから出す鑑定品の条件、1.15倍と利益20ドルをまだ満たす最高額",
    poolReason: "価値なし: 素のカードの価値が過去180日の成約に基づいています。ケースから出す鑑定品は60日以内の成約でのみ評価します",
    mayClear: "素のカードの美品の価値（$120.00、",
    cappedNever: "素のカードの美品の価値は Card Ladder の PSA の価格（$201.60、",
    cappedMay: "素のカードの美品の価値は Card Ladder の PSA の価格（$96.00、",
    thinScreen: "記録にある最高値：$41.00（eBayの成約、",
    laneHint: "PSA 以外の鑑定品は代わりに1.15倍と利益20ドルを基準にし、素のカードの美品の価値があればその価値（Card Ladder の PSA の価格が上限）で、なければ最高値の2倍で判定します。",
    noRawNever: "記録にある最高値（$25.00、TCGplayer、",
    crackBars: "ケースから出す鑑定品の条件、1.15倍と利益20ドルに届きません",
    feedBars: "1.0倍と利益10ドル",
    unreadReason: "価値なし: PSA 以外の鑑定品ですが、タイトルからグレードを読み取れません",
    neverClears: "素のカードの美品の価値（$32.96、",
    noCapReason: "価値なし: 上限にする Card Ladder の PSA 9 または PSA 8 の価格（成約3件以上）がありません",
    screenedToggle: "取引にならない行も表示",
  },
};

const CASES = ["fixed", "auction", "unpriced", "unpriced-screened", "unpriced-auctions"];
const QUERY = {
  fixed: "",
  auction: "?format=auction",
  unpriced: "?lane=unpriced",
  "unpriced-screened": "?lane=unpriced",
  "unpriced-auctions": "?lane=unpriced&format=auction",
};

async function box(locator, what) {
  const b = await locator.boundingBox();
  assert(b, `${what} has no box`);
  return b;
}

async function text(locator) {
  return (await locator.innerText()).replace(/\s+/g, " ").trim();
}

// The crack badge sits in its card's badge row like the badges beside it: the
// same height, centred on the same line, and inside the card.
async function checkBadge(card, stage) {
  const badge = card.getByTestId("mercari-lead-crack");
  assert(await badge.count() === 1, `${stage}: expected one crack badge`);
  const badgeBox = await box(badge, `${stage} crack badge`);
  const photoBox = await box(card.getByTestId("mercari-lead-photo"), `${stage} photo badge`);
  assert(Math.abs(badgeBox.height - photoBox.height) <= 1, `${stage}: badge height ${badgeBox.height} against ${photoBox.height}`);
  const cardBox = await box(card, `${stage} card`);
  assert(badgeBox.x >= cardBox.x && badgeBox.x + badgeBox.width <= cardBox.x + cardBox.width + 0.5,
    `${stage}: badge ${JSON.stringify(badgeBox)} leaves the card ${JSON.stringify(cardBox)}`);
  const colour = await badge.evaluate((element) => getComputedStyle(element).color);
  const photoColour = await card.getByTestId("mercari-lead-photo").evaluate((element) => getComputedStyle(element).color);
  assert(colour !== photoColour, `${stage}: crack badge has the photo badge's colour ${colour}`);
  assert((await badge.getAttribute("class")).includes("fuchsia"), `${stage}: crack badge is not fuchsia`);
  assert((await badge.getAttribute("title") ?? "").length > 40, `${stage}: crack badge has no hint`);
  return colour;
}

const browser = await chromium.launch();
const evidence = [];
try {
  for (const viewport of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
    for (const language of ["en", "ja"]) {
      const words = WORDS[language];
      for (const name of CASES) {
        const stage = `${viewport.name} ${language} ${name}`;
        const context = await browser.newContext({ viewport, colorScheme: "dark" });
        await context.addInitScript((lang) => localStorage.setItem("language", lang), language);
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        await page.goto(`${appUrl}/e2e/mercari-crack-plays${QUERY[name]}`);
        await page.getByTestId("mercari-lead-card").first().waitFor();
        if (name === "unpriced-auctions" || name === "unpriced-screened") {
          await page.getByLabel(words.screenedToggle).check();
          await page.getByTestId("mercari-lead-card").nth(name === "unpriced-screened" ? 3 : 1).waitFor();
        }
        const cards = page.getByTestId("mercari-lead-card");
        const record = { stage, cards: [] };

        if (name === "fixed") {
          assert(await cards.count() === 3, `${stage}: expected 3 cards, found ${await cards.count()}`);
          const [capped, under, plain] = [cards.nth(0), cards.nth(1), cards.nth(2)];
          for (const [card, label] of [[capped, "capped"], [under, "under"]]) {
            await checkBadge(card, `${stage} ${label}`);
            assert(await text(card.getByTestId("mercari-lead-crack")) === words.badge, `${stage} ${label}: badge text`);
            assert(await text(card.getByTestId("mercari-lead-crack-bars")) === words.bars, `${stage} ${label}: bars "${await text(card.getByTestId("mercari-lead-crack-bars"))}"`);
            assert(await card.getByTestId("mercari-lead-slab-badge").count() === 0, `${stage} ${label}: slab badge on a crack row`);
            assert(await card.getByTestId("mercari-lead-nm-value").count() === 0, `${stage} ${label}: ladder line on a crack row`);
          }
          assert(await text(capped.getByTestId("mercari-lead-value-line")) === words.cappedValue,
            `${stage}: value line "${await text(capped.getByTestId("mercari-lead-value-line"))}"`);
          assert(await text(capped.getByTestId("mercari-lead-crack-cap")) === words.cappedCap,
            `${stage}: cap line "${await text(capped.getByTestId("mercari-lead-crack-cap"))}"`);
          assert((await text(capped.getByTestId("mercari-lead-cross-check"))).endsWith(words.crossCheck), `${stage}: cross-check wording`);
          assert(await text(under.getByTestId("mercari-lead-crack-cap")) === words.underCap,
            `${stage}: under-cap line "${await text(under.getByTestId("mercari-lead-crack-cap"))}"`);
          // The cap line sits directly under the value line, in the value block.
          const valueBox = await box(capped.getByTestId("mercari-lead-value-line"), `${stage} value line`);
          const capBox = await box(capped.getByTestId("mercari-lead-crack-cap"), `${stage} cap line`);
          assert(capBox.y >= valueBox.y + valueBox.height - 0.5 && capBox.y - (valueBox.y + valueBox.height) <= 8,
            `${stage}: cap line ${JSON.stringify(capBox)} is not under the value line ${JSON.stringify(valueBox)}`);
          assert(Math.abs(capBox.x - valueBox.x) <= 1, `${stage}: cap line starts at ${capBox.x}, the value line at ${valueBox.x}`);
          // The plain raw lead keeps its plain Raw badge and its ordinary lines.
          assert(await plain.getByTestId("mercari-lead-crack").count() === 0, `${stage}: crack badge on a raw lead`);
          assert(await plain.getByText(words.raw, { exact: true }).count() === 1, `${stage}: raw lead lost its Raw badge`);
          assert(await plain.getByTestId("mercari-lead-crack-bars").count() === 0, `${stage}: crack bars on a raw lead`);
        } else if (name === "auction") {
          assert(await cards.count() === 1, `${stage}: expected 1 card`);
          await checkBadge(cards.nth(0), stage);
          assert(await text(cards.nth(0).getByTestId("mercari-lead-max-bid-hint")) === words.maxBidHint,
            `${stage}: max bid hint "${await text(cards.nth(0).getByTestId("mercari-lead-max-bid-hint"))}"`);
          assert(await text(cards.nth(0).getByTestId("mercari-lead-max-bid")) === "¥15,043", `${stage}: max bid`);
        } else if (name === "unpriced") {
          // By default: a crack row screened at its raw value, which would
          // clear, and one with no raw value on the ordinary screen. The
          // Lillie's Clefairy ex, hidden at its Card Ladder cap, is not here.
          assert(await cards.count() === 2, `${stage}: expected 2 cards`);
          assert(await page.locator("a[href*='m93686431108']").count() === 0, `${stage}: the capped Clefairy shows by default`);
          const [raw, thin] = [cards.nth(0), cards.nth(1)];
          await checkBadge(raw, `${stage} raw`);
          await checkBadge(thin, `${stage} thin`);
          assert((await text(raw.getByTestId("mercari-lead-multiple"))).includes(words.poolReason), `${stage}: pool reason`);
          const rawNote = await text(raw.getByTestId("mercari-lead-screen-note"));
          assert(rawNote.includes(words.mayClear) && !/2x|2倍/.test(rawNote), `${stage}: crack screen note "${rawNote}"`);
          assert((await text(thin.getByTestId("mercari-lead-screen-note"))).includes(words.thinScreen), `${stage}: ordinary screen on a crack row with no raw value`);
          assert((await text(page.getByTestId("mercari-lane-hint"))).includes(words.laneHint), `${stage}: lane hint`);
        } else if (name === "unpriced-screened") {
          // With the screened rows shown: the Lillie's Clefairy ex, which can
          // never clear at its Card Ladder cap, its note naming the cap with no
          // grade and no 2x; and a crack row with no raw value that the crack
          // bars hide, its note the ordinary 2x screen naming the crack bars and
          // not the feed's.
          assert(await cards.count() === 4, `${stage}: expected 4 cards, found ${await cards.count()}`);
          const capped = cards.nth(2);
          await checkBadge(capped, `${stage} capped`);
          assert(await capped.getByTestId("mercari-lead-screened").count() === 1, `${stage}: capped row is not badged`);
          assert((await text(capped.getByTestId("mercari-lead-multiple"))).includes(words.poolReason), `${stage}: capped row reason`);
          const cappedNote = await text(capped.getByTestId("mercari-lead-screen-note"));
          assert(cappedNote.includes(words.cappedNever) && !/2x|2倍|PSA ?\d/.test(cappedNote), `${stage}: capped screen note "${cappedNote}"`);
          assert(await capped.getByTestId("mercari-lead-crack-cap").count() === 0, `${stage}: a cap line on an unpriced row`);
          const noRaw = cards.nth(3);
          await checkBadge(noRaw, `${stage} no raw value`);
          assert(await noRaw.getByTestId("mercari-lead-screened").count() === 1, `${stage}: no-raw-value row is not badged`);
          const note = await text(noRaw.getByTestId("mercari-lead-screen-note"));
          assert(note.includes(words.noRawNever) && note.includes(words.crackBars) && !note.includes(words.feedBars),
            `${stage}: no-raw-value screen note "${note}"`);
        } else {
          assert(await cards.count() === 2, `${stage}: expected 2 cards`);
          const [unread, noCap] = [cards.nth(0), cards.nth(1)];
          await checkBadge(unread, `${stage} unread`);
          await checkBadge(noCap, `${stage} no cap`);
          assert((await text(unread.getByTestId("mercari-lead-auction-summary"))).includes(words.unreadReason), `${stage}: unread reason`);
          const cappedMay = await text(unread.getByTestId("mercari-lead-screen-note"));
          assert(cappedMay.includes(words.cappedMay) && !/2x|2倍|PSA ?\d/.test(cappedMay), `${stage}: capped may-clear note "${cappedMay}"`);
          assert(await unread.getByTestId("mercari-lead-screened").count() === 0, `${stage}: capped may-clear row is badged`);
          assert((await text(noCap.getByTestId("mercari-lead-auction-summary"))).includes(words.noCapReason), `${stage}: no-cap reason`);
          const never = await text(noCap.getByTestId("mercari-lead-screen-note"));
          assert(never.includes(words.neverClears) && !/2x|2倍/.test(never), `${stage}: never-clears note "${never}"`);
          assert(await noCap.getByTestId("mercari-lead-screened").count() === 1, `${stage}: never-clears row is not badged`);
        }

        for (let index = 0; index < await cards.count(); index++) {
          const card = cards.nth(index);
          record.cards.push({
            badges: await text(card.locator("[data-slot='card-header'] > div").first()),
            evidence: await text(card.getByTestId("mercari-lead-multiple")),
            value: await card.getByTestId("mercari-lead-value-line").count() ? await text(card.getByTestId("mercari-lead-value-line")) : null,
            cap: await card.getByTestId("mercari-lead-crack-cap").count() ? await text(card.getByTestId("mercari-lead-crack-cap")) : null,
          });
        }

        const overflow = await page.evaluate(() => ({
          inner: window.innerWidth,
          doc: document.documentElement.scrollWidth,
          body: document.body.scrollWidth,
        }));
        assert(overflow.doc <= overflow.inner + 1 && overflow.body <= overflow.inner + 1, `${stage}: horizontal overflow ${JSON.stringify(overflow)}`);
        assert(errors.length === 0, `${stage}: page errors ${errors.join("; ")}`);

        const file = `${viewport.name}-${language}-${name}.png`;
        await page.screenshot({ path: `${artifactRoot}/${file}`, fullPage: true });
        record.screenshot = file;
        evidence.push(record);
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
writeFileSync(`${artifactRoot}/evidence.json`, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(`mercari crack plays fixture: ${evidence.length} checks passed`);
