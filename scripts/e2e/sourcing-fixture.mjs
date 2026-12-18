// Browser evidence for the Lots and Shipments pages (dual-mode sourcing
// phase 1, backend #3341, docs/shipments.md). Answers every PostgREST read and
// RPC from the made-up places, lots, cards, shipments and costs below, walks
// both pages from a phone to a desktop width in English and Japanese, and
// saves screenshots. The fixture page (app/e2e/sourcing) puts the pages beside
// the real sidebar and inside the shell's main pane, so the widths here are
// the dashboard's.
import { mkdirSync } from "node:fs";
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

// ---------------------------------------------------------------------------
// The database. Every value is invented.
// ---------------------------------------------------------------------------
const lot = (lot_id, patch) => ({
  lot_id, trip_id: null, origin_place_id: null, leg: "import", acquired_at: "2026-01-10", shop_label: null,
  orig_currency: "JPY", total_cost_orig: null, fx_rate_used: 0.0067, total_cost_usd: null, lines_imported: true,
  location_id: null, purchase_plan_id: null, ...patch,
});
const line = (line_id, lot_id, card_id, quantity, qty_remaining) => ({
  line_id, lot_id, card_id, condition_id: 1, psa_grade: 0, quantity, qty_remaining,
  price_override_usd: null, market_value_usd: null, direct_purchase_cost_usd: 10 * quantity,
  acquisition_cost_alloc_usd: 0, allocated_cost_usd: 10 * quantity, consigned_qty: 0,
});
const where = (line_id, lot_id, finalized, quantity, patch) => ({
  game: "pokemon", line_id, lot_id, finalized, quantity, qty_home: 0, qty_at_places: 0, qty_in_transit: 0,
  qty_lost: 0, qty_reserved: 0, shipment_count: 0, ...patch,
});
const summary = (shipment_id, patch) => ({
  shipment_id, status: "planned", direction: "inbound", from_place_id: 2, from_place_name: "Partner A",
  from_place_kind: "partner", to_place_id: 1, to_place_name: "Home", to_place_kind: "home", trip_id: null,
  trip_name: null, carrier: null, tracking: null, sent_at: null, received_at: null, notes: null,
  created_at: "2026-01-18T03:00:00Z", line_count: 0, unit_count: 0, lot_ids: [], cost_count: 0, cost_usd: 0,
  unallocated_cost_usd: 0, ...patch,
});

const DB = {
  stock_places: [
    { place_id: 1, kind: "home", partner_id: null, name: "Home", region: "NA", active: true },
    { place_id: 2, kind: "partner", partner_id: 1, name: "Partner A", region: "JP", active: true },
    { place_id: 3, kind: "shop", partner_id: null, name: "Shop B", region: "JP", active: true },
  ],
  partners: [{ partner_id: 1, name: "Partner A", region: "JP", customer_id: null, active: true, notes: null }],
  trips: [
    { trip_id: 3, name: "Trip Alpha", status: "active", started_at: "2026-01-01", ended_at: null, notes: null, created_at: "2026-01-01T00:00:00Z" },
    { trip_id: 4, name: "Trip Beta", status: "closed", started_at: "2025-10-01", ended_at: "2025-10-10", notes: null, created_at: "2025-10-01T00:00:00Z" },
  ],
  acquisition_lots: [
    lot(40, { origin_place_id: 2, shop_label: "Fixture Shop One", total_cost_orig: 15000, total_cost_usd: 100.5 }),
    lot(41, { origin_place_id: 2, shop_label: "Draft Shop", acquired_at: "2026-01-12", lines_imported: false }),
    lot(42, { trip_id: 3, shop_label: "Trip Shop", acquired_at: "2026-01-05", total_cost_orig: 30000, total_cost_usd: 201 }),
    lot(43, { leg: "export", shop_label: "Online Order", acquired_at: "2026-01-15", orig_currency: "USD", fx_rate_used: 1, total_cost_orig: 50, total_cost_usd: 50 }),
    lot(44, { trip_id: 4, shop_label: "A shop label long enough to need truncating on a phone screen", acquired_at: "2025-10-04", total_cost_orig: 4000, total_cost_usd: 26.8 }),
  ],
  pokemon_lot_lines: [
    line(500, 40, 900, 3, 3), line(504, 40, 904, 1, 1), line(501, 41, 901, 2, null),
    line(502, 42, 902, 1, 1), line(503, 43, 903, 4, 2), line(505, 44, 900, 1, 1),
  ],
  pokemon_card_definitions: [
    [900, "Fixture Dragon ex", "FXA", "001/100"], [901, "Fixture Mouse", "FXA", "025/100"],
    [902, "Fixture Turtle", "FXB", "009/090"], [903, "Fixture Lizard with a Long Name", "FXB", "004/090"],
    [904, "Fixture Fox", "FXA", "037/100"],
  ].map(([card_id, regional_name, set_code, card_number]) => ({
    card_id, card_uid: null, regional_name, english_name: regional_name, set_code, card_number,
    misc_info: null, edition: null, foil_treatment: null, image_url: null,
  })),
  conditions: [{ condition_id: 1, code: "NM", display_name: "Near Mint", standard: "tcgplayer", tier: 1 }],
  lot_line_location_summary_v: [
    where(500, 40, true, 3, { qty_at_places: 1, qty_in_transit: 2, shipment_count: 1 }),
    where(504, 40, true, 1, { qty_at_places: 1 }),
    where(501, 41, false, 2, { qty_at_places: 2 }),
    where(502, 42, true, 1, { qty_home: 1, shipment_count: 1 }),
    where(503, 43, true, 4, { qty_home: 1, qty_in_transit: 1 }),
    where(505, 44, true, 1, { qty_home: 1 }),
  ],
  lot_line_location_v: [
    { game: "pokemon", line_id: 500, lot_id: 40, place_id: 2, state: "at_place", qty: 1, finalized: true },
    { game: "pokemon", line_id: 504, lot_id: 40, place_id: 2, state: "at_place", qty: 1, finalized: true },
    { game: "pokemon", line_id: 501, lot_id: 41, place_id: 2, state: "at_place", qty: 2, finalized: false },
    { game: "pokemon", line_id: 502, lot_id: 42, place_id: 1, state: "home", qty: 1, finalized: true },
    { game: "pokemon", line_id: 503, lot_id: 43, place_id: 1, state: "home", qty: 1, finalized: true },
    { game: "pokemon", line_id: 505, lot_id: 44, place_id: 1, state: "home", qty: 1, finalized: true },
  ],
  lot_line_location_conflicts_v: [{
    game: "pokemon", line_id: 503, lot_id: 43, quantity: 4, qty_remaining: 2, qty_shipped_away: 3,
    qty_over_shipped: 0, reason: "sold_while_away", finalized: true,
  }],
  shipment_summary_v: [
    summary(11, {
      status: "sent", carrier: "Fixture Post", tracking: "FX123456789JP", sent_at: "2026-01-20",
      line_count: 1, unit_count: 2, lot_ids: [40], cost_count: 2, cost_usd: 25.5,
    }),
    summary(12, { direction: "outbound", from_place_id: 1, from_place_name: "Home", from_place_kind: "home", to_place_id: 3, to_place_name: "Shop B", to_place_kind: "shop" }),
    summary(13, {
      status: "received", trip_id: 3, trip_name: "Trip Alpha", carrier: "hand_carry", sent_at: "2026-01-06",
      received_at: "2026-01-08", line_count: 1, unit_count: 1, lot_ids: [42],
    }),
  ],
  shipments: [
    { shipment_id: 11, status: "sent", from_place_id: 2 },
    { shipment_id: 12, status: "planned", from_place_id: 1 },
    { shipment_id: 13, status: "received", from_place_id: 2 },
  ],
  shipment_items: [
    { shipment_item_id: 1, shipment_id: 11, game: "pokemon", line_id: 500, quantity: 2 },
    { shipment_item_id: 2, shipment_id: 13, game: "pokemon", line_id: 502, quantity: 1 },
  ],
  trip_expenses: [
    { expense_id: 801, shipment_id: 11, trip_id: null, category: "postage", description: "Postage - shipment 11", incurred_at: "2026-01-20", orig_currency: "USD", amount_orig: 12.5, fx_rate_used: 1, amount_usd: 12.5, notes: null },
    { expense_id: 802, shipment_id: 11, trip_id: null, category: "duties", description: "Duties - shipment 11", incurred_at: "2026-01-24", orig_currency: "JPY", amount_orig: 2000, fx_rate_used: 0.0065, amount_usd: 13, notes: "Paid at the counter" },
  ],
};

// The PostgREST filters these pages use: eq, neq, gt, is, in and cs.
function matches(row, key, raw) {
  const [op, ...rest] = raw.split(".");
  const value = rest.join(".");
  const cell = row[key];
  if (op === "eq") return String(cell) === value;
  if (op === "neq") return String(cell) !== value;
  if (op === "gt") return Number(cell) > Number(value);
  if (op === "is") return value === "null" ? cell == null : String(cell) === value;
  if (op === "in") return value.replace(/^\(|\)$/g, "").split(",").includes(String(cell));
  if (op === "cs") return value.replace(/^\{|\}$/g, "").split(",").every((v) => (cell ?? []).map(String).includes(v));
  return true;
}
const CONTROL = new Set(["select", "order", "offset", "limit", "or", "and"]);

async function serve(context) {
  const rpcs = [];
  await context.route("**/rest/v1/**", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const name = url.pathname.split("/").pop();
    if (url.pathname.includes("/rpc/")) {
      rpcs.push({ fn: name, body: request.postDataJSON() });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(name.startsWith("create_") ? 99 : null) });
    }
    if (request.method() !== "GET") return route.fulfill({ status: 204, body: "" });
    let rows = DB[name] ?? [];
    for (const [key, raw] of url.searchParams) {
      if (!CONTROL.has(key)) rows = rows.filter((row) => matches(row, key, raw));
    }
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const single = (request.headers()["accept"] ?? "").includes("vnd.pgrst.object");
    const body = single ? rows[0] ?? null : rows.slice(offset, offset + 1000);
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  return rpcs;
}

async function assertNoOverflow(page, stage) {
  const r = await page.evaluate(() => ({
    inner: window.innerWidth,
    doc: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  assert(r.doc <= r.inner + 1 && r.body <= r.inner + 1, `${stage} overflows horizontally: ${JSON.stringify(r)}`);
}

// Every element of the open dialog must sit inside the window.
async function assertDialogFits(page, stage) {
  const r = await page.getByRole("dialog").evaluate((dialog) => {
    const box = dialog.getBoundingClientRect();
    const worst = [...dialog.querySelectorAll("*")].reduce((m, el) => Math.max(m, el.getBoundingClientRect().right), 0);
    return { left: box.left, right: box.right, inner: window.innerWidth, worst, scroll: dialog.scrollWidth, client: dialog.clientWidth };
  });
  assert(r.left >= 0 && r.right <= r.inner + 1, `${stage}: the dialog leaves the window: ${JSON.stringify(r)}`);
  assert(r.scroll <= r.client + 1, `${stage}: the dialog scrolls sideways: ${JSON.stringify(r)}`);
}

async function open(browser, viewport, language, first) {
  const context = await browser.newContext({ viewport, colorScheme: "dark" });
  context.setDefaultNavigationTimeout(180_000);
  context.setDefaultTimeout(90_000);
  const rpcs = await serve(context);
  await context.addInitScript((lang) => window.localStorage.setItem("language", lang), language);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${appUrl}/e2e/sourcing?page=${first}`);
  return { context, page, rpcs, errors };
}

const VIEWPORTS = [
  { name: "phone-360", width: 360, height: 780 },
  { name: "phone-390", width: 390, height: 844 },
  { name: "md", width: 768, height: 1024 },
  { name: "desktop", width: 1280, height: 900 },
];

const shot = (page, name) => page.screenshot({ path: `${artifactRoot}/${name}.png`, fullPage: true });
const lotRows = (page) => page.locator("button[aria-pressed]").filter({ hasText: /^#\d+/ });

const browser = await chromium.launch();
try {
  for (const viewport of VIEWPORTS) {
    for (const language of viewport.name === "phone-390" ? ["en", "ja"] : ["en"]) {
      const stage = `${viewport.name} ${language}`;
      const en = language === "en";

      // The Lots page: every lot, trip or not, and where its cards are.
      const { context, page, rpcs, errors } = await open(browser, viewport, language, "lots");
      await page.getByText("Fixture Shop One").first().waitFor();
      assert(await lotRows(page).count() === 5, `${stage}: ${await lotRows(page).count()} lots listed, want 5`);
      if (en) {
        await page.getByRole("region", { name: /Location records that disagree/ }).waitFor();
        await page.getByRole("combobox", { name: "Trip" }).selectOption("none");
        assert(await lotRows(page).count() === 3, `${stage}: lots with no trip`);
        await page.getByRole("combobox", { name: "Where the cards are" }).selectOption("partner");
        assert(await lotRows(page).count() === 2, `${stage}: lots at a partner`);
        await page.getByRole("combobox", { name: "Where the cards are" }).selectOption("transit");
        assert(await lotRows(page).count() === 2, `${stage}: lots in transit`);
        await page.getByRole("combobox", { name: "Trip" }).selectOption("all");
        await page.getByRole("combobox", { name: "Where the cards are" }).selectOption("all");
      }
      await lotRows(page).filter({ hasText: "Fixture Shop One" }).click();
      await page.getByTestId("lot-location").waitFor();
      if (en) {
        const arrival = (await page.getByTestId("lot-arrival").textContent()) ?? "";
        assert(arrival.includes("Via Partner A"), `${stage}: the lot's arrival reads ${arrival}`);
        const where = (await page.getByTestId("lot-location").textContent()) ?? "";
        assert(where.includes("2 at a partner") && where.includes("2 in transit") && where.includes("Shipment #11"), `${stage}: the lot's location reads ${where}`);
      }
      await assertNoOverflow(page, `${stage} lots`);
      await shot(page, `${viewport.name}-${language}-lots`);

      await page.getByRole("button", { name: en ? "New Lot" : "新規ロット" }).first().click();
      await page.getByRole("dialog").waitFor();
      await page.getByRole("radio").nth(1).click();
      await assertDialogFits(page, `${stage} new lot`);
      await page.getByRole("dialog").screenshot({ path: `${artifactRoot}/${viewport.name}-${language}-new-lot.png` });
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });

      // The lot's shipment link opens the Shipments page on that shipment.
      await page.getByTestId("lot-location").getByRole("button").first().click();
      const detail = page.getByTestId("shipment-detail");
      await detail.waitFor();
      await detail.getByText("Fixture Dragon ex").waitFor();
      if (en) {
        assert(await detail.getByRole("button", { name: "Mark received" }).isVisible(), `${stage}: a sent shipment offers no receipt`);
        assert(((await detail.textContent()) ?? "").includes("$25.50"), `${stage}: the costs total is missing`);
      }
      await assertNoOverflow(page, `${stage} shipments`);
      await shot(page, `${viewport.name}-${language}-shipments`);

      // Add lots: the partner's finalized lot, and its draft offered to finalize first.
      await detail.getByRole("button", { name: en ? "Add lots or cards" : "ロットやカードを追加" }).click();
      const add = page.getByRole("dialog");
      await add.getByText("Draft Shop").waitFor();
      await add.getByRole("button", { name: en ? "Show the cards of lot #40" : "ロット #40 のカードを表示" }).click();
      await add.getByText("Fixture Fox").waitFor();
      await assertDialogFits(page, `${stage} add lots`);
      await add.screenshot({ path: `${artifactRoot}/${viewport.name}-${language}-add-lots.png` });
      await add.getByRole("button", { name: en ? "Finalize first" : "先に確定する" }).click();
      await page.getByText(en ? "Finalize this lot before adding it to a shipment." : "発送に追加する前に、このロットを確定してください。").waitFor();
      await page.getByText("Fixture Mouse").first().waitFor();
      await page.getByTestId("lot-location").waitFor();
      await shot(page, `${viewport.name}-${language}-finalize-first`);

      // A cost, entered by hand.
      await page.goto(`${appUrl}/e2e/sourcing?page=shipments`);
      await page.getByRole("button", { name: /^#11/ }).click();
      await page.getByTestId("shipment-detail").getByRole("button", { name: en ? "Add cost" : "費用を追加" }).click();
      const cost = page.getByRole("dialog");
      await cost.getByLabel(en ? "Currency" : "通貨").fill("JPY");
      await cost.getByLabel(en ? "Amount paid" : "支払額").fill("2500");
      await assertDialogFits(page, `${stage} add cost`);
      await cost.screenshot({ path: `${artifactRoot}/${viewport.name}-${language}-add-cost.png` });
      if (en) {
        await cost.getByRole("button", { name: "Save" }).click();
        await cost.getByRole("alert").getByText("A cost in another currency needs the rate it was paid at.").waitFor();
        assert(!rpcs.some((r) => r.fn === "add_shipment_cost"), `${stage}: a cost without its rate was sent`);
      }
      await page.keyboard.press("Escape");
      await cost.waitFor({ state: "detached" });

      // Places.
      await page.getByRole("button", { name: en ? "Places" : "場所" }).click();
      await page.getByRole("dialog").getByText("Shop B").waitFor();
      await assertDialogFits(page, `${stage} places`);
      await page.getByRole("dialog").screenshot({ path: `${artifactRoot}/${viewport.name}-${language}-places.png` });
      await page.keyboard.press("Escape");

      assert(errors.length === 0, `${stage}: page errors ${errors.join("; ")}`);
      await context.close();
      console.log(`ok ${stage}`);
    }
  }
} finally {
  await browser.close();
}
