// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LanguageProvider } from "./LanguageContext";
import MercariLeadsView, {
  DEFAULT_LEAD_FILTERS,
  MercariLeadsRequestError,
  crossCheckNote,
  isCrackLead,
  parseMercariLeads,
  setAge,
  slabGradeText,
  type MercariLead,
  type MercariLeadCursor,
  type MercariLeadFilters,
  type MercariLeadsPage,
} from "./MercariLeadsView";
import MercariTab from "./MercariTab";

// A priced modern raw lead with a multiple from the fresh lead scan, the shape
// most leads take. Its title card has a reference image, and no publication
// has queued it for a photo check.
const RAW: MercariLead = {
  external_item_id: "m12345678901",
  source_item_type: "mercari",
  canonical_url: "https://jp.mercari.com/item/m12345678901",
  sanitized_title: "ポケモンカード151 リザードンex 006/165 美品",
  ask_jpy: 6000,
  shipping_payer: "seller",
  buyer_pays_shipping: false,
  shipping_added_jpy: 0,
  seller_condition_id: "2",
  source_status: "ON_SALE",
  source_created_at: "2026-10-27T22:00:00+00:00",
  first_seen_at: "2026-10-28T00:30:00+00:00",
  observed_at: "2026-10-28T01:15:00+00:00",
  listing_age_hours: 75.5,
  observed_age_hours: 70.2,
  holder_hint: "holder_unknown",
  title_psa_grade: null,
  card_resolution: "uid",
  regional_name: "リザードンex",
  english_name: "Charizard ex",
  set_code: "SV2a",
  set_name: "Pokemon Card 151",
  card_number: "006/165",
  misc_info: "UNKNOWN",
  edition: "not_applicable",
  foil_treatment: "normal",
  image_url: "https://images.example.test/charizard.png",
  match_tier: "identity",
  source_kind: "lead_scan",
  title_card_in_photo_scope: true,
  lane: "modern_raw",
  value_usd: 120,
  value_condition: "nm",
  nm_value_usd: 120,
  value_psa_grade: 0,
  value_basis: "ebay_rule_v0",
  value_as_of: "2026-10-28",
  value_sample_count: 12,
  value_window_days: 60,
  unpriced_reason: null,
  landed_ask_usd: 39.6,
  selling_cost_usd: 21.9,
  net_value_usd: 98.1,
  multiple: 2.477,
  multiple_withheld_reason: null,
  other_listings: 0,
  photo_check_state: "unchecked",
  photo_check_priority: null,
  photo_source_card_uid: null,
  photo_card_uid: null,
  photo_regional_name: null,
  photo_english_name: null,
  photo_set_code: null,
  photo_card_number: null,
  photo_image_url: null,
  photo_psa_grade: null,
  photo_checked_at: null,
  latest_lead_action: null,
  latest_lead_action_reason: null,
  latest_lead_action_at: null,
  dismissed: false,
  photo_check_requested: false,
  photo_checks_paused: false,
  listing_format: "fixed_price",
  auction_bid_count: null,
  auction_ends_at: null,
  auction_last_seen_at: null,
  auction_max_bid_jpy: null,
  auction_bid_within_max: null,
  auction_ended: false,
  current_card_uid: "c0000000-0000-4000-8000-000000000001",
  value_age_days: 12,
  value_refreshed_at: "2026-10-28T11:20:00+00:00",
  screen_result: null,
  screen_evidence_usd: null,
  screen_evidence_source: null,
  screen_evidence_as_of: null,
  screen_multiplier: 2,
  slab_floor_usd: null,
  slab_floor_median_usd: null,
  slab_floor_sales: null,
  slab_floor_grades: null,
  slab_floor_as_of: null,
  slab_grading_cost_usd: null,
  slab_grading_days: null,
  slab_selling_cost_usd: null,
  slab_net_value_usd: null,
  slab_play_profit_usd: null,
  slab_play_multiple: null,
  slab_play_state: null,
  kept_for: null,
  slab_grading_service_level: null,
  slab_grading_business_days_min: null,
  slab_grading_business_days_max: null,
  on_sale_confirmed_at: null,
  value_cross_check: null,
  cross_check_ebay_usd: null,
  cross_check_ebay_sales: null,
  cross_check_tcgplayer_usd: null,
  cross_check_tcgplayer_sales: null,
  crack_cap_psa_grade: null,
  crack_cap_usd: null,
  group: null,
};

const PSA10: MercariLead = {
  ...RAW,
  external_item_id: "m22222222222",
  canonical_url: "https://jp.mercari.com/item/m22222222222",
  sanitized_title: "リザードンex SAR PSA10",
  ask_jpy: 30000,
  holder_hint: "psa_10",
  title_psa_grade: 10,
  lane: "psa",
  value_usd: 480,
  value_condition: null,
  nm_value_usd: null,
  value_psa_grade: 10,
  value_sample_count: 7,
  value_window_days: 180,
  landed_ask_usd: 198,
  selling_cost_usd: 80.2,
  net_value_usd: 399.8,
  multiple: 2.019,
};

const UNREAD_PSA: MercariLead = {
  ...PSA10,
  external_item_id: "m33333333333",
  canonical_url: "https://jp.mercari.com/item/m33333333333",
  sanitized_title: "リザードンex PSA 鑑定品",
  holder_hint: "psa_unknown",
  title_psa_grade: null,
  value_usd: null,
  value_psa_grade: null,
  value_as_of: null,
  value_age_days: null,
  value_sample_count: 0,
  value_window_days: null,
  selling_cost_usd: null,
  net_value_usd: null,
  multiple: null,
  multiple_withheld_reason: "psa_grade_unread",
};

// A mid-era card (CP3, 2016-01-29) the seller rates 4, priced at the
// ladder's Lightly Played step of its Near Mint value (backend 000681, #2905).
const LADDER_MID: MercariLead = {
  ...RAW,
  external_item_id: "m77777777777",
  canonical_url: "https://jp.mercari.com/item/m77777777777",
  sanitized_title: "リザードン U CP3 ポケキュンコレクション 005/032",
  set_code: "CP3",
  set_name: "ポケキュンコレクション",
  card_number: "005/032",
  match_tier: "exact",
  lane: "mid_raw",
  seller_condition_id: "4",
  ask_jpy: 5500,
  landed_ask_usd: 34.54,
  value_usd: 84.29,
  value_condition: "lp",
  nm_value_usd: 112.39,
  value_basis: "tcgplayer_market_v0",
  value_sample_count: 1,
  value_window_days: 30,
  selling_cost_usd: 18.5,
  net_value_usd: 65.79,
  multiple: 1.905,
};

// A vintage card the seller rates 5, priced at the ladder's Moderately Played
// step of its Near Mint value, with that value kept beside it (backend 000681).
const LADDER_VINTAGE: MercariLead = {
  ...RAW,
  external_item_id: "m66666666666",
  canonical_url: "https://jp.mercari.com/item/m66666666666",
  sanitized_title: "リザードン 006/087 neo 1ED 傷あり",
  set_code: "neo4",
  set_name: "Neo Destiny",
  card_number: "006/087",
  edition: "first",
  foil_treatment: "mirror",
  match_tier: "exact",
  lane: "vintage_raw",
  seller_condition_id: "5",
  ask_jpy: 4000,
  landed_ask_usd: 26.4,
  value_usd: 64.8,
  value_condition: "mp",
  nm_value_usd: 120,
  selling_cost_usd: 11.5,
  net_value_usd: 53.3,
  multiple: 2.019,
};

const UNPRICED: MercariLead = {
  ...RAW,
  external_item_id: "ABCDEFGHIJKLMNOPQRSTUV",
  source_item_type: "beyond",
  canonical_url: "https://jp.mercari.com/shops/product/ABCDEFGHIJKLMNOPQRSTUV",
  sanitized_title: "ピカチュウ プロモ まとめ",
  lane: "unpriced",
  value_usd: null,
  value_condition: null,
  nm_value_usd: null,
  value_psa_grade: null,
  value_as_of: null,
  value_age_days: null,
  value_sample_count: 2,
  value_window_days: null,
  unpriced_reason: "thin_raw_comps_180d",
  selling_cost_usd: null,
  net_value_usd: null,
  multiple: null,
  other_listings: 3,
};

// A vintage auction (backend 000633): the current bid is the ask, there is no
// multiple, and the highest bid that still clears 1.0x and $10 is shown
// instead. Read 2h after it was seen, ending 5h after that.
const AUCTION: MercariLead = {
  ...RAW,
  external_item_id: "m84099025534",
  canonical_url: "https://jp.mercari.com/item/m84099025534",
  sanitized_title: "ポケモンカード 旧裏面 なみのりピカチュウ",
  lane: "vintage_raw",
  match_tier: "exact",
  ask_jpy: 1900,
  landed_ask_usd: 12.16,
  value_usd: 180,
  nm_value_usd: 180,
  selling_cost_usd: 36.66,
  net_value_usd: 143.34,
  multiple: null,
  observed_age_hours: 2,
  listing_format: "auction",
  auction_bid_count: 3,
  auction_ends_at: "2026-10-28T08:15:00+00:00",
  auction_last_seen_at: "2026-10-28T01:15:00+00:00",
  auction_max_bid_jpy: 20837,
  auction_bid_within_max: true,
  auction_ended: false,
};

// The same lead from the cold crawl, whose rows were retired on 2026-11-02.
const COLD: MercariLead = { ...RAW, source_kind: "cold_crawl" };

// A second listing id, for a page of two otherwise identical leads.
const OTHER_ID = {
  external_item_id: "m88888888888",
  canonical_url: "https://jp.mercari.com/item/m88888888888",
} as const;

function page(leads: MercariLead[], nextCursor: MercariLeadCursor | null = null): MercariLeadsPage {
  return { leads, nextCursor };
}

type Loader = (filters: MercariLeadFilters, cursor: MercariLeadCursor | null) => Promise<MercariLeadsPage>;
type Actor = (id: string, action: "dismissed" | "photo_check_requested", reason: string) => Promise<void>;

type GroupLoader = (lane: MercariLeadFilters["lane"], ids: readonly string[]) => Promise<MercariLead[]>;

function view(loader: Loader, actor: Actor = async () => {}, groupLoader: GroupLoader = async () => []) {
  return render(
    <LanguageProvider>
      <MercariLeadsView loader={loader} actor={actor} groupLoader={groupLoader} />
    </LanguageProvider>,
  );
}

async function onlyCard() {
  const cards = await screen.findAllByTestId("mercari-lead-card");
  expect(cards).toHaveLength(1);
  return cards[0];
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("MercariLeadsView", () => {
  it("asks for one lane by best multiple with unavailable, rejected and dismissed leads hidden", async () => {
    let resolve!: (leads: MercariLead[]) => void;
    const loader = vi.fn(() => new Promise<MercariLeadsPage>((done) => {
      resolve = (leads) => done(page(leads));
    }));
    view(loader);

    expect(screen.getByRole("status").textContent).toContain("Loading Mercari leads");
    await act(async () => resolve([]));
    expect(await screen.findByText("No leads in this lane")).toBeTruthy();
    expect(DEFAULT_LEAD_FILTERS).toEqual({
      lane: "modern_raw",
      format: "fixed_price",
      sort: "multiple",
      photo: "",
      includeDismissed: false,
      includeUnavailable: false,
      includeEvidence: false,
      includeScreened: false,
      includeShops: false,
      conditions: [],
      includeUnverified: false,
    });
    expect(loader).toHaveBeenCalledWith(DEFAULT_LEAD_FILTERS, null);
  });

  it("shows the title link, age, photo badge, ask, condition, card, value evidence and multiple", async () => {
    view(vi.fn(async () => page([RAW])));

    const card = await onlyCard();
    const title = within(card).getByRole("link", { name: RAW.sanitized_title });
    expect(title.getAttribute("href")).toBe(RAW.canonical_url);
    expect(title.getAttribute("target")).toBe("_blank");
    const age = within(card).getByTestId("mercari-lead-age");
    expect(age.textContent).toBe("Listed 3\u00a0d ago");
    expect(age.className).toContain("text-red-800");
    expect(within(card).getByText("Last seen (JST): Oct 28, 2026, 10:15 AM (2 d ago)")).toBeTruthy();
    expect(within(card).getByTestId("mercari-lead-photo").textContent).toBe("Not photo-checked");
    expect(within(card).getByText("Raw")).toBeTruthy();
    expect(within(card).getByText("¥6,000 · $39.60 landed")).toBeTruthy();
    expect(within(card).queryByText("Buyer pays shipping")).toBeNull();
    expect(within(card).getByText("未使用に近い (close to unused)")).toBeTruthy();
    expect(card.textContent).toContain("Pokemon Card 151 (SV2a) 006/165");
    expect(card.textContent).not.toContain("UNKNOWN");
    // A plain modern print has no edition or finish to name.
    expect(card.textContent).not.toContain("Pokemon Card 151 (SV2a) 006/165 ·");
    expect(within(card).getByTestId("mercari-lead-match").textContent).toBe("Title match: set and number");
    expect(within(card).queryByTestId("mercari-lead-nm-value")).toBeNull();
    expect(within(card).queryByTestId("mercari-lead-photo-scope")).toBeNull();
    expect(card.textContent).toContain("$120.00 · Provisional eBay value, from raw sales");
    expect(within(card).getByTestId("mercari-lead-evidence").textContent).toBe("12 sales in the last 60 days, newest Oct\u00a028,\u00a02026");
    expect(within(card).getByText("Net $98.10 after $21.90 of eBay fees and postage")).toBeTruthy();
    expect(within(card).getByTestId("mercari-lead-multiple").textContent).toContain("2.48x");
    const image = within(card).getByRole("img", { name: "Catalog image of リザードンex (SV2a 006/165)" });
    expect(image.getAttribute("src")).toContain("/api/proxy-image?url=");
    expect(document.body.textContent).toContain("Nothing here is a completed sale");
  });

  it("warns that a card from a set a few weeks old may keep falling, and dates an older set plainly", async () => {
    const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
    view(vi.fn(async () => page([{ ...RAW, set_release_date: iso(30) }])));
    const fresh = within(await onlyCard()).getByTestId("mercari-lead-set-age");
    expect(fresh.textContent).toMatch(/^Set released .+ · new set \(4 wk\): prices often keep falling for months after release$/);
    expect(fresh.className).toContain("text-amber-700");
    cleanup();

    view(vi.fn(async () => page([{ ...RAW, set_release_date: "2023-07-28" }])));
    const old = within(await onlyCard()).getByTestId("mercari-lead-set-age");
    expect(old.textContent).toBe("Set released Jul 28, 2023");
    expect(old.className).toContain("text-muted-foreground");
    cleanup();

    // No catalog set row: nothing to say.
    view(vi.fn(async () => page([RAW])));
    expect(within(await onlyCard()).queryByTestId("mercari-lead-set-age")).toBeNull();
  });

  it("names the age by first sighting when the listing has no creation time", async () => {
    view(vi.fn(async () => page([{ ...RAW, source_created_at: null, listing_age_hours: 5.9 }])));

    const age = within(await onlyCard()).getByTestId("mercari-lead-age");
    expect(age.textContent).toBe("First seen 5\u00a0h ago");
    expect(age.className).toContain("text-emerald-800");
  });

  it("switches one lane at a time, writes it to the URL, and resets paging", async () => {
    const loader = vi.fn(async (filters: MercariLeadFilters) => page(filters.lane === "psa" ? [PSA10] : [RAW]));
    view(loader);

    await onlyCard();
    const lanes = screen.getByRole("group", { name: "Lane" });
    expect(within(lanes).getByRole("button", { name: "Modern raw" }).getAttribute("aria-pressed")).toBe("true");
    // The raw lanes are eras, in order: modern, mid era, vintage (#2905).
    expect(within(lanes).getAllByRole("button").map((button) => button.textContent))
      .toEqual(["Modern raw", "Mid-era raw", "Vintage raw", "PSA", "Unpriced", "Slab plays"]);
    fireEvent.click(within(lanes).getByRole("button", { name: "PSA" }));

    await waitFor(() => expect(screen.getByText(PSA10.sanitized_title)).toBeTruthy());
    expect(loader).toHaveBeenLastCalledWith({ ...DEFAULT_LEAD_FILTERS, lane: "psa" }, null);
    expect(window.location.search).toBe("?lane=psa");
    expect(within(lanes).getByRole("button", { name: "PSA" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText(RAW.sanitized_title)).toBeNull();
    for (const [filters] of loader.mock.calls) {
      expect(["modern_raw", "psa"]).toContain(filters.lane);
    }
  });

  it("reads the mid-era lane from the URL and asks for it alone", async () => {
    window.history.replaceState(null, "", "/dashboard?view=mercari&lane=mid_raw");
    const loader = vi.fn(async () => page([LADDER_MID]));
    view(loader);

    await onlyCard();
    expect(loader).toHaveBeenCalledWith({ ...DEFAULT_LEAD_FILTERS, lane: "mid_raw" }, null);
    const lanes = screen.getByRole("group", { name: "Lane" });
    expect(within(lanes).getByRole("button", { name: "Mid-era raw" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("reads the lane and sort from the URL and sorts newest on request", async () => {
    window.history.replaceState(null, "", "/dashboard?view=mercari&lane=vintage_raw&sort=newest");
    const loader = vi.fn(async () => page([]));
    view(loader);

    expect(await screen.findByText("No leads in this lane")).toBeTruthy();
    expect(loader).toHaveBeenCalledWith({ ...DEFAULT_LEAD_FILTERS, lane: "vintage_raw", sort: "newest" }, null);
    const sorts = screen.getByRole("group", { name: "Sort" });
    expect(within(sorts).getByRole("button", { name: "Newest" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(sorts).getByRole("button", { name: "Best multiple" }));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith({ ...DEFAULT_LEAD_FILTERS, lane: "vintage_raw" }, null));
    expect(window.location.search).toBe("?view=mercari&lane=vintage_raw");
  });

  it("shows the unpriced lane newest first, with the reason and the other listings it stands for", async () => {
    const loader = vi.fn(async (filters: MercariLeadFilters) => page(filters.lane === "unpriced" ? [UNPRICED] : []));
    view(loader);

    expect(await screen.findByText("No leads in this lane")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Unpriced" }));

    const card = await onlyCard();
    // Unpriced leads carry no multiple, so "Best multiple" is not offered there.
    expect(loader).toHaveBeenLastCalledWith({ ...DEFAULT_LEAD_FILTERS, lane: "unpriced", sort: "newest" }, null);
    expect(screen.getByRole("button", { name: "Best multiple" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Newest" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("mercari-lane-hint").textContent).toContain("shown newest first");
    const evidence = within(card).getByTestId("mercari-lead-multiple");
    expect(evidence.textContent).toContain("Unpriced: fewer than 3 raw eBay sales in the last 180 days (2 found)");
    expect(evidence.textContent).toContain("+3 other listings");
    expect(evidence.textContent).not.toMatch(/\dx/);
    expect(within(card).getByText("No value yet")).toBeTruthy();
    expect(within(card).queryByTestId("mercari-lead-evidence")).toBeNull();
    expect(within(card).getByRole("link", { name: UNPRICED.sanitized_title }).getAttribute("href"))
      .toBe("https://jp.mercari.com/shops/product/ABCDEFGHIJKLMNOPQRSTUV");
  });

  it("names a PSA unpriced reason at the title's grade", async () => {
    view(vi.fn(async () => page([{
      ...UNPRICED,
      holder_hint: "psa_9",
      title_psa_grade: 9,
      unpriced_reason: "no_psa_comps_at_grade_180d",
      value_sample_count: 0,
      other_listings: 0,
    }])));

    const card = await onlyCard();
    expect(within(card).getByText("PSA 9")).toBeTruthy();
    expect(within(card).getByTestId("mercari-lead-multiple").textContent)
      .toBe("Unpriced: no PSA 9 eBay sales in the last 180 days");
  });

  it("names Card Ladder as a PSA lead's value and its two unpriced reasons", async () => {
    view(vi.fn(async () => page([
      { ...PSA10, value_basis: "cardladder_psa_v0" },
      {
        ...UNPRICED, external_item_id: "m99999999998", canonical_url: "https://jp.mercari.com/item/m99999999998",
        holder_hint: "psa_8", title_psa_grade: 8, value_basis: "cardladder_psa_v0",
        unpriced_reason: "no_cardladder_psa_at_grade_180d", value_sample_count: 0, other_listings: 0,
      },
      {
        ...UNPRICED, external_item_id: "m99999999997", canonical_url: "https://jp.mercari.com/item/m99999999997",
        holder_hint: "psa_10", title_psa_grade: 10, value_basis: "cardladder_psa_v0",
        unpriced_reason: "cardladder_comps_frozen", value_sample_count: 5, other_listings: 0,
      },
    ])));

    const cards = await screen.findAllByTestId("mercari-lead-card");
    expect(cards[0].textContent).toContain("$480.00 · Card Ladder PSA sales, at PSA 10");
    expect(cards[0].textContent).not.toContain("eBay value");
    expect(within(cards[1]).getByTestId("mercari-lead-multiple").textContent)
      .toBe("Unpriced: no PSA 8 Card Ladder sales in the last 180 days");
    expect(within(cards[2]).getByTestId("mercari-lead-multiple").textContent)
      .toBe("Unpriced: Card Ladder stopped updating this card's sales, so they price nothing (5 found)");
  });

  it("names TCGplayer as a raw lead's value and its 30-day sales (#2895)", async () => {
    view(vi.fn(async () => page([{
      ...RAW, value_basis: "tcgplayer_market_v0", value_usd: 25, nm_value_usd: 25,
      value_sample_count: 6, value_window_days: 30, value_as_of: "2026-10-26",
    }])));

    const card = await onlyCard();
    expect(card.textContent).toContain("$25.00 · TCGplayer market, from raw sales");
    expect(card.textContent).not.toContain("Provisional eBay value");
    expect(within(card).getByTestId("mercari-lead-evidence").textContent).toBe("6 sales in the last 30 days, newest Oct\u00a026,\u00a02026");
  });

  it("says one sale, not one sales, for a modern lead valued on a single TCGplayer copy (#2895)", async () => {
    view(vi.fn(async () => page([{
      ...RAW, value_basis: "tcgplayer_market_v0", value_usd: 25, nm_value_usd: 25,
      value_sample_count: 1, value_window_days: 30, value_as_of: "2026-10-26",
    }])));

    const card = await onlyCard();
    expect(within(card).getByTestId("mercari-lead-evidence").textContent).toBe("1 sale in the last 30 days, on Oct\u00a026,\u00a02026");
  });

  it("values a PSA lead only at its exact grade and never as raw", async () => {
    view(vi.fn(async () => page([PSA10])));

    const card = await onlyCard();
    expect(within(card).getByText("PSA 10")).toBeTruthy();
    expect(card.textContent).toContain("$480.00 · Provisional eBay value, at PSA 10");
    expect(card.textContent).not.toContain("from raw sales");
    expect(within(card).queryByText("Raw")).toBeNull();
    expect(within(card).getByTestId("mercari-lead-evidence").textContent).toBe("7 sales in the last 180 days, newest Oct\u00a028,\u00a02026");
    expect(within(card).getByTestId("mercari-lead-multiple").textContent).toContain("2.02x");
  });

  it("shows a PSA lead whose grade the title does not say with no value and the reason", async () => {
    view(vi.fn(async () => page([UNREAD_PSA])));

    const card = await onlyCard();
    expect(within(card).getByText("PSA, grade not read")).toBeTruthy();
    expect(within(card).getByText("No value without the exact PSA grade")).toBeTruthy();
    expect(within(card).getByTestId("mercari-lead-multiple").textContent)
      .toBe("No multiple: the title does not say the PSA grade, and a PSA value needs the exact grade.");
    expect(card.textContent).not.toContain("$480.00");
  });

  it("prices a modern card rated 3 to 6 at its ladder step with a multiple, never as Near Mint evidence (backend 000689)", async () => {
    view(vi.fn(async () => page([{
      ...RAW,
      seller_condition_id: "4",
      value_usd: 90,
      value_condition: "lp",
      net_value_usd: 72.1,
      multiple: 1.821,
    }])));

    const card = await onlyCard();
    expect(within(card).getByText("やや傷や汚れあり (some damage or dirt)")).toBeTruthy();
    expect(card.textContent).toContain("$90.00 · Provisional eBay value, priced as Lightly Played, 0.75 of Near Mint");
    expect(within(card).getByTestId("mercari-lead-evidence").textContent).toBe("12 sales in the last 60 days, newest Oct 28, 2026");
    const multiple = within(card).getByTestId("mercari-lead-multiple");
    expect(multiple.textContent).toContain("1.82x");
    expect(multiple.textContent).toContain("net value over the landed ask, priced as Lightly Played");
    expect(within(card).getByTestId("mercari-lead-nm-value").textContent).toBe("Near Mint $120.00");
  });

  it("gives each photo-check state its own badge and shows the photo's card on a conflict", async () => {
    // A fresh lead is judged by the lead photo checker (backend #2480).
    const states: Array<[MercariLead["photo_check_state"], string, string]> = [
      ["unchecked", "Not photo-checked", "amber"],
      ["confirmed", "Photo matches", "emerald"],
      ["conflict", "Photo shows a different card", "red"],
      ["inconclusive", "Photo unclear", "orange"],
    ];
    const leads = states.map(([state], index) => ({
      ...RAW,
      external_item_id: `m4444444444${index}`,
      canonical_url: `https://jp.mercari.com/item/m4444444444${index}`,
      photo_check_state: state,
      ...(state === "unchecked" ? {} : {
        photo_source_card_uid: "6f3c0a0e-7d8e-4f5e-9a0b-1c2d3e4f5a6b",
        photo_checked_at: "2026-10-30T03:00:00+00:00",
      }),
      ...(state === "conflict" ? {
        photo_card_uid: "6f3c0a0e-7d8e-4f5e-9a0b-1c2d3e4f5a6b",
        photo_regional_name: "リザードン",
        photo_english_name: "Charizard",
        photo_set_code: "SV3a",
        photo_card_number: "UNKNOWN",
        photo_image_url: "https://images.example.test/other.png",
        photo_psa_grade: 9,
      } : {}),
    }));
    view(vi.fn(async () => page(leads)));

    const cards = await screen.findAllByTestId("mercari-lead-card");
    expect(cards).toHaveLength(4);
    states.forEach(([, label, tone], index) => {
      const badge = within(cards[index]).getByTestId("mercari-lead-photo");
      expect(badge.textContent).toBe(label);
      expect(badge.className).toContain(tone);
    });
    const photoCard = within(cards[2]).getByTestId("mercari-lead-photo-card");
    expect(photoCard.textContent).toContain("The photo check found");
    expect(photoCard.textContent).toContain("リザードン · Charizard · SV3a · PSA 9");
    expect(photoCard.textContent).not.toContain("UNKNOWN");
    expect(within(photoCard).getByRole("img").getAttribute("src")).toContain(encodeURIComponent("https://images.example.test/other.png"));
    for (const index of [0, 1, 3]) {
      expect(within(cards[index]).queryByTestId("mercari-lead-photo-card")).toBeNull();
    }
    // When the check ran, with its age at the moment the view read the row.
    expect(within(cards[1]).getByText("Photo checked (JST): Oct 30, 2026, 12:00 PM (20 h ago)")).toBeTruthy();
    // A confirmed photo needs no second check.
    expect(within(cards[1]).queryByRole("button", { name: "Request photo check" })).toBeNull();
    expect(within(cards[0]).getByRole("button", { name: "Request photo check" })).toBeTruthy();
  });

  it("says when the photo matched a card the cloud catalog does not hold", async () => {
    view(vi.fn(async () => page([{
      ...RAW,
      photo_check_state: "conflict",
      photo_source_card_uid: "6f3c0a0e-7d8e-4f5e-9a0b-1c2d3e4f5a6b",
      photo_checked_at: "2026-10-30T03:00:00+00:00",
    }])));

    const photoCard = within(await onlyCard()).getByTestId("mercari-lead-photo-card");
    expect(photoCard.textContent).toContain("a card that is not in the cloud catalog");
  });

  it("prices a vintage card rated 5 at the ladder's Moderately Played step, with a multiple and its Near Mint value beside it", async () => {
    view(vi.fn(async () => page([LADDER_VINTAGE])));

    const card = await onlyCard();
    expect(within(card).getByText("傷や汚れあり (damage or dirt)")).toBeTruthy();
    const multiple = within(card).getByTestId("mercari-lead-multiple");
    expect(multiple.textContent).toContain("2.02x");
    expect(multiple.textContent).toContain("net value over the landed ask, priced as Moderately Played");
    expect(card.textContent).toContain("$64.80 · Provisional eBay value, priced as Moderately Played, 0.54 of Near Mint");
    expect(within(card).getByTestId("mercari-lead-nm-value").textContent).toBe("Near Mint $120.00");
    expect(card.textContent).not.toContain("from raw sales");
  });

  it("prices a mid-era card rated 4 at the ladder's Lightly Played step, with a multiple and its Near Mint value (#2905)", async () => {
    view(vi.fn(async () => page([LADDER_MID])));

    const card = await onlyCard();
    const multiple = within(card).getByTestId("mercari-lead-multiple");
    expect(multiple.textContent).toContain("1.91x");
    expect(multiple.textContent).toContain("net value over the landed ask, priced as Lightly Played");
    expect(card.textContent).toContain("$84.29 · TCGplayer market, priced as Lightly Played, 0.75 of Near Mint");
    expect(within(card).getByTestId("mercari-lead-nm-value").textContent).toBe("Near Mint $112.39");
    expect(within(card).getByTestId("mercari-lead-evidence").textContent).toBe("1 sale in the last 30 days, on Oct\u00a028,\u00a02026");
    expect(card.textContent).not.toContain("from raw sales");
  });

  it("names every ladder step, and words one in Japanese", async () => {
    const steps = [
      ["3", "nm_lp", "between Near Mint and Lightly Played, 0.875 of Near Mint"],
      ["5", "mp", "Moderately Played, 0.54 of Near Mint"],
      ["6", "damaged", "Damaged, 0.30 of Near Mint"],
    ] as const;
    for (const [condition, step, text] of steps) {
      const { unmount } = view(vi.fn(async () => page([{ ...LADDER_MID, seller_condition_id: condition, value_condition: step }])));
      expect((await onlyCard()).textContent).toContain(`priced as ${text}`);
      unmount();
    }
    window.localStorage.setItem("language", "ja");
    view(vi.fn(async () => page([LADDER_MID])));
    const card = await onlyCard();
    expect(card.textContent).toContain("軽い使用感（LP）として評価、美品の0.75倍");
    expect(within(card).getByTestId("mercari-lead-multiple").textContent).toContain("正味の価値 ÷ 到着価格（軽い使用感（LP）として評価）");
    expect(within(card).getByTestId("mercari-lead-nm-value").textContent).toBe("美品の場合 $112.39");
  });

  it("labels the card with its edition and finish from the typed axes, and names the match tier", async () => {
    view(vi.fn(async () => page([LADDER_VINTAGE, { ...RAW, match_tier: "a_future_tier" }])));

    const [vintage, modern] = await screen.findAllByTestId("mercari-lead-card");
    expect(vintage.textContent).toContain("Neo Destiny (neo4) 006/087 · ミラー,1ED");
    expect(within(vintage).getByTestId("mercari-lead-match").textContent)
      .toBe("Title match: name, set and number, printing named");
    // A tier the matcher adds later is shown by its code rather than refused.
    expect(within(modern).getByTestId("mercari-lead-match").textContent).toBe("Title match: a_future_tier");
  });

  it("badges a lead whose card photo 1 named, and says the title named no printing", async () => {
    view(vi.fn(async () => page([
      { ...RAW, match_tier: "photo_identity" },
      LADDER_VINTAGE,
    ])));

    const [identified, titled] = await screen.findAllByTestId("mercari-lead-card");
    const badge = within(identified).getByTestId("mercari-lead-photo-identity");
    expect(badge.textContent).toBe("Identified from photo");
    expect(badge.getAttribute("title")).toContain("photo 1 was matched against every printing of that name");
    expect(within(identified).getByTestId("mercari-lead-match").textContent)
      .toBe("Card match: photo 1 (the title names no printing)");
    // A title-identified lead keeps its title match and carries no badge.
    expect(within(titled).queryByTestId("mercari-lead-photo-identity")).toBeNull();
    expect(within(titled).getByTestId("mercari-lead-match").textContent).toContain("Title match:");
  });

  it("shows a thin PSA value as evidence, at its grade, with the sale count", async () => {
    view(vi.fn(async () => page([
      { ...PSA10, value_sample_count: 2, multiple: null, multiple_withheld_reason: "psa_thin_comps" },
      {
        ...PSA10,
        external_item_id: "m77777777777",
        canonical_url: "https://jp.mercari.com/item/m77777777777",
        holder_hint: "psa_9",
        title_psa_grade: 9,
        value_psa_grade: 9,
        value_sample_count: 1,
        multiple: null,
        multiple_withheld_reason: "psa_thin_comps",
      },
    ])));

    const [two, one] = await screen.findAllByTestId("mercari-lead-card");
    expect(within(two).getByTestId("mercari-lead-multiple").textContent)
      .toBe("Only 2 PSA 10 sales; shown as evidence, with no multiple.");
    expect(two.textContent).toContain("$480.00 · Provisional eBay value, at PSA 10");
    expect(within(two).getByTestId("mercari-lead-evidence").textContent).toBe("2 sales in the last 180 days, newest Oct\u00a028,\u00a02026");
    expect(within(one).getByTestId("mercari-lead-multiple").textContent)
      .toBe("Only 1 PSA 9 sale; shown as evidence, with no multiple.");
    expect(one.textContent).toContain("at PSA 9");
  });

  it("says a fresh lead's title card has no reference image when no photo check can confirm it, and offers none", async () => {
    view(vi.fn(async () => page([
      { ...RAW, title_card_in_photo_scope: false },
      { ...RAW, ...OTHER_ID, title_card_in_photo_scope: false, photo_check_requested: true, latest_lead_action: "photo_check_requested" },
    ])));

    const [unchecked, requested] = await screen.findAllByTestId("mercari-lead-card");
    const badge = within(unchecked).getByTestId("mercari-lead-photo");
    expect(badge.textContent).toBe("Photo check can't confirm this card");
    expect(badge.className).toContain("zinc");
    expect(badge.className).not.toContain("amber");
    expect(within(unchecked).getByTestId("mercari-lead-photo-note").textContent)
      .toBe("The title's card has no reference image, so no photo check can confirm it.");
    expect(unchecked.textContent).not.toContain("compares this listing with other cards");
    expect(within(unchecked).queryByRole("button", { name: "Request photo check" })).toBeNull();
    expect(within(unchecked).getByRole("button", { name: "Dismiss" })).toBeTruthy();
    // An earlier request cannot be met, so it is not shown as a check on its way.
    expect(within(requested).getByTestId("mercari-lead-photo").textContent).toBe("Photo check can't confirm this card");
    expect(requested.textContent).not.toContain("Photo check requested");
  });

  it("keeps the frontier wording for a cold-crawl lead the photo check cannot confirm", async () => {
    view(vi.fn(async () => page([
      { ...COLD, title_card_in_photo_scope: false },
      {
        ...COLD,
        ...OTHER_ID,
        title_card_in_photo_scope: false,
        photo_check_state: "conflict",
        photo_source_card_uid: "6f3c0a0e-7d8e-4f5e-9a0b-1c2d3e4f5a6b",
        photo_checked_at: "2026-10-30T03:00:00+00:00",
      },
    ])));

    const [unchecked, conflict] = await screen.findAllByTestId("mercari-lead-card");
    expect(within(unchecked).getByTestId("mercari-lead-photo").textContent).toBe("Photo check can't confirm this card");
    expect(within(unchecked).getByTestId("mercari-lead-photo-note").textContent)
      .toBe("The photo check compares this listing with other cards, so it cannot confirm the card the title names yet.");
    expect(within(unchecked).queryByRole("button", { name: "Request photo check" })).toBeNull();
    // A result the check did reach keeps its own badge, with the same caveat.
    expect(within(conflict).getByTestId("mercari-lead-photo").textContent).toBe("Photo disagrees with title");
    expect(within(conflict).getByTestId("mercari-lead-photo-note").textContent)
      .toContain("compares this listing with other cards");
  });

  it("says a fresh lead's photo check is queued, in blue, with the reason it was queued", async () => {
    const id = (n: number) => ({
      external_item_id: `m9999999999${n}`,
      canonical_url: `https://jp.mercari.com/item/m9999999999${n}`,
    });
    view(vi.fn(async () => page([
      { ...RAW, ...id(1), photo_check_priority: 1, photo_check_requested: true, latest_lead_action: "photo_check_requested" },
      { ...RAW, ...id(2), photo_check_priority: 2 },
      { ...PSA10, ...id(3), value_sample_count: 2, multiple: null, multiple_withheld_reason: "psa_thin_comps", photo_check_priority: 3 },
      { ...RAW, ...id(4) },
    ])));

    const [requested, profit, psa, waiting] = await screen.findAllByTestId("mercari-lead-card");
    const cases: Array<[HTMLElement, string]> = [
      [requested, "Photo check requested: within about an hour"],
      [profit, "Photo check queued: best deal"],
      [psa, "Photo check queued: PSA lead"],
    ];
    for (const [card, label] of cases) {
      const badge = within(card).getByTestId("mercari-lead-photo");
      expect(badge.textContent).toBe(label);
      expect(badge.className).toContain("sky");
      expect(badge.className).not.toContain("amber");
      expect(within(card).queryByTestId("mercari-lead-photo-note")).toBeNull();
      // The request is the queued badge; it is not named twice.
      expect(card.textContent?.match(/Photo check requested/g)?.length ?? 0).toBe(card === requested ? 1 : 0);
    }
    // A requested lead is already first in line; any other waiting lead can still ask to go first.
    expect(within(requested).queryByRole("button", { name: "Request photo check" })).toBeNull();
    expect(within(profit).getByRole("button", { name: "Request photo check" })).toBeTruthy();
    expect(within(psa).getByRole("button", { name: "Request photo check" })).toBeTruthy();

    const badge = within(waiting).getByTestId("mercari-lead-photo");
    expect(badge.textContent).toBe("Not photo-checked");
    expect(badge.className).toContain("amber");
    expect(within(waiting).getByTestId("mercari-lead-photo-note").textContent)
      .toBe("New listings are photo-checked best deals first. Request a check to put this one first.");
    expect(within(waiting).getByRole("button", { name: "Request photo check" })).toBeTruthy();
  });

  it("puts a request the latest publication has not read first, and shows no band from before a dismissal", async () => {
    view(vi.fn(async () => page([
      { ...RAW, photo_check_priority: 2, photo_check_requested: true, latest_lead_action: "photo_check_requested" },
      {
        ...RAW,
        ...OTHER_ID,
        photo_check_priority: 1,
        dismissed: true,
        latest_lead_action: "dismissed",
        latest_lead_action_reason: "proxy",
      },
    ])));

    const [requested, dismissed] = await screen.findAllByTestId("mercari-lead-card");
    expect(within(requested).getByTestId("mercari-lead-photo").textContent).toBe("Photo check requested: within about an hour");
    expect(within(requested).queryByRole("button", { name: "Request photo check" })).toBeNull();
    // The next publication does not queue a dismissed lead; a request brings it back first in line.
    expect(within(dismissed).getByTestId("mercari-lead-photo").textContent).toBe("Not photo-checked");
    expect(within(dismissed).getByRole("button", { name: "Request photo check" })).toBeTruthy();
    expect(within(dismissed).queryByRole("button", { name: "Dismiss" })).toBeNull();
  });

  it("says photo checks are paused, never queued, and offers no request while they are off", async () => {
    const id = (n: number) => ({
      external_item_id: `m7777777777${n}`,
      canonical_url: `https://jp.mercari.com/item/m7777777777${n}`,
    });
    // m84099025534 on 2026-11-07: checks were off, yet the lead read "Photo
    // check queued: best deal". A paused publication carries no band (000634).
    view(vi.fn(async () => page([
      { ...RAW, ...id(1), photo_checks_paused: true },
      { ...RAW, ...id(2), photo_checks_paused: true, photo_check_requested: true, latest_lead_action: "photo_check_requested" },
      { ...RAW, ...id(3), photo_checks_paused: true, dismissed: true, latest_lead_action: "dismissed", latest_lead_action_reason: "proxy" },
      {
        ...RAW,
        ...id(4),
        photo_checks_paused: true,
        photo_check_state: "confirmed",
        photo_checked_at: "2026-10-30T03:00:00+00:00",
      },
    ])));

    const [waiting, requested, dismissed, checked] = await screen.findAllByTestId("mercari-lead-card");
    for (const card of [waiting, requested, dismissed]) {
      const badge = within(card).getByTestId("mercari-lead-photo");
      expect(badge.textContent).toBe("Photo checks paused");
      expect(badge.className).not.toContain("sky");
      expect(badge.className).not.toContain("amber");
      expect(card.textContent).not.toMatch(/queued|within about an hour/);
      expect(within(card).queryByRole("button", { name: "Request photo check" })).toBeNull();
    }
    expect(within(waiting).getByTestId("mercari-lead-photo-note").textContent)
      .toBe("Photo checks are turned off for now, so no listing is checked until they resume.");
    expect(within(requested).getByTestId("mercari-lead-photo-note").textContent)
      .toBe("Photo checks are turned off for now. Your request is kept and goes first when they resume.");
    // A result from before the pause is still the lead's result.
    expect(within(checked).getByTestId("mercari-lead-photo").textContent).toBe("Photo matches");
  });

  it("words paused photo checks in Japanese", async () => {
    localStorage.setItem("language", "ja");
    view(vi.fn(async () => page([{ ...RAW, photo_checks_paused: true }])));

    const card = await onlyCard();
    await waitFor(() => expect(within(card).getByTestId("mercari-lead-photo").textContent).toBe("写真確認は停止中"));
    expect(within(card).getByTestId("mercari-lead-photo-note").textContent)
      .toBe("写真確認は現在停止しているため、再開するまでどの出品も確認しません。");
    expect(within(card).queryByRole("button", { name: "写真確認を依頼" })).toBeNull();
  });

  it("shows when a fresh lead was photo-checked and offers no second check", async () => {
    const checked = (n: number, state: MercariLead["photo_check_state"], at: string): MercariLead => ({
      ...RAW,
      external_item_id: `m7777777777${n}`,
      canonical_url: `https://jp.mercari.com/item/m7777777777${n}`,
      photo_check_state: state,
      photo_source_card_uid: state === "rejected" ? null : "6f3c0a0e-7d8e-4f5e-9a0b-1c2d3e4f5a6b",
      photo_checked_at: at,
      // A request that led to a check stays the latest action; a fresh lead
      // is checked once either way, so neither kind offers a second check.
      ...(n % 2 === 1 ? { photo_check_requested: true, latest_lead_action: "photo_check_requested" as const } : {}),
    });
    // The view read these rows at 2026-10-30T23:27Z (observed_at plus observed_age_hours).
    view(vi.fn(async () => page([
      checked(1, "confirmed", "2026-10-30T22:57:00+00:00"),
      checked(2, "conflict", "2026-10-30T03:00:00+00:00"),
      checked(3, "inconclusive", "2026-10-28T00:00:00+00:00"),
      checked(4, "rejected", "2026-10-30T21:00:00+00:00"),
    ])));

    const cards = await screen.findAllByTestId("mercari-lead-card");
    const expected: Array<[string, string, string, string | null]> = [
      ["Photo matches", "emerald", "Photo checked (JST): Oct 31, 2026, 7:57 AM (under 1 h ago)",
        "A photo shows the title card's art. It cannot tell a reprint, the edition or the holder apart."],
      ["Photo shows a different card", "red", "Photo checked (JST): Oct 30, 2026, 12:00 PM (20 h ago)", null],
      ["Photo unclear", "orange", "Photo checked (JST): Oct 28, 2026, 9:00 AM (2 d ago)",
        "The photos may show another printing than the title names. Check them before buying."],
      ["Rejected by the photo check", "line-through", "Photo checked (JST): Oct 31, 2026, 6:00 AM (2 h ago)", null],
    ];
    cards.forEach((card, index) => {
      const [label, tone, when, note] = expected[index];
      const badge = within(card).getByTestId("mercari-lead-photo");
      expect(badge.textContent).toBe(label);
      expect(badge.className).toContain(tone);
      expect(within(card).getByText(when)).toBeTruthy();
      expect(within(card).queryByRole("button", { name: "Request photo check" })).toBeNull();
      expect(card.textContent).not.toContain("Photo check requested");
      expect(card.textContent).not.toContain("Photo check queued");
      if (note === null) {
        expect(within(card).queryByTestId("mercari-lead-photo-note")).toBeNull();
      } else {
        expect(within(card).getByTestId("mercari-lead-photo-note").textContent).toBe(note);
      }
    });
  });

  it("keeps the sealed recognizer's photo badges on a cold-crawl lead", async () => {
    const states: Array<[MercariLead["photo_check_state"], string, string]> = [
      ["confirmed", "Photo-checked", "emerald"],
      ["conflict", "Photo disagrees with title", "red"],
      ["inconclusive", "Photo inconclusive", "zinc"],
    ];
    view(vi.fn(async () => page(states.map(([state], index) => ({
      ...COLD,
      external_item_id: `m6666666666${index}`,
      canonical_url: `https://jp.mercari.com/item/m6666666666${index}`,
      photo_check_state: state,
      photo_source_card_uid: "6f3c0a0e-7d8e-4f5e-9a0b-1c2d3e4f5a6b",
      photo_checked_at: "2026-10-30T03:00:00+00:00",
    })))));

    const cards = await screen.findAllByTestId("mercari-lead-card");
    states.forEach(([, label, tone], index) => {
      const badge = within(cards[index]).getByTestId("mercari-lead-photo");
      expect(badge.textContent).toBe(label);
      expect(badge.className).toContain(tone);
      expect(within(cards[index]).queryByTestId("mercari-lead-photo-note")).toBeNull();
    });
  });

  it("names the other grade when a fresh lead's slab label contradicts the title", async () => {
    view(vi.fn(async () => page([{
      ...RAW,
      holder_hint: "psa_10",
      photo_check_state: "conflict",
      photo_psa_grade: 9,
      photo_checked_at: "2026-10-30T03:00:00+00:00",
    }])));

    const card = await onlyCard();
    expect(within(card).getByTestId("mercari-lead-photo").textContent).toBe("Photo shows a different card");
    expect(within(card).getByTestId("mercari-lead-photo-card").textContent)
      .toContain("the title's card in a slab of another grade · PSA 9");
  });

  it("words the lead photo checker's badges and notes in Japanese", async () => {
    localStorage.setItem("language", "ja");
    const checked = { photo_source_card_uid: "6f3c0a0e-7d8e-4f5e-9a0b-1c2d3e4f5a6b", photo_checked_at: "2026-10-30T03:00:00+00:00" };
    view(vi.fn(async () => page([
      { ...RAW, ...checked, photo_check_state: "confirmed" },
      { ...RAW, ...OTHER_ID, ...checked, photo_check_state: "conflict" },
      { ...RAW, ...checked, external_item_id: "m55555555555", canonical_url: "https://jp.mercari.com/item/m55555555555", photo_check_state: "inconclusive" },
    ])));

    await waitFor(() => expect(screen.getAllByTestId("mercari-lead-photo")[0].textContent).toBe("写真が一致"));
    const [confirmed, conflict, unclear] = screen.getAllByTestId("mercari-lead-card");
    expect(within(confirmed).getByTestId("mercari-lead-photo-note").textContent)
      .toBe("写真にタイトルのカードの絵柄があります。再録・版・ホルダーの違いは判別できません。");
    expect(within(conflict).getByTestId("mercari-lead-photo").textContent).toBe("写真は別のカード");
    expect(within(unclear).getByTestId("mercari-lead-photo").textContent).toBe("写真で判別できず");
    expect(within(unclear).getByTestId("mercari-lead-photo-note").textContent)
      .toBe("写真はタイトルとは別の版の可能性があります。購入前に写真を確認してください。");
  });

  it("names a cold-crawl lead beside its age and keeps its photo-check request rule", async () => {
    const cold = (n: number, fields: Partial<MercariLead>): MercariLead => ({
      ...COLD,
      external_item_id: `m6666666666${n}`,
      canonical_url: `https://jp.mercari.com/item/m6666666666${n}`,
      ...fields,
    });
    const checkedAt = { photo_source_card_uid: "6f3c0a0e-7d8e-4f5e-9a0b-1c2d3e4f5a6b", photo_checked_at: "2026-10-30T03:00:00+00:00" };
    view(vi.fn(async () => page([
      cold(1, {}),
      cold(2, { photo_check_state: "conflict", ...checkedAt }),
      cold(3, { photo_check_state: "confirmed", ...checkedAt }),
      cold(4, { photo_check_requested: true, latest_lead_action: "photo_check_requested" }),
      RAW,
    ])));

    const [unchecked, conflict, confirmed, requested, fresh] = await screen.findAllByTestId("mercari-lead-card");
    expect(within(unchecked).getByTestId("mercari-lead-source").textContent).toBe("Cold crawl");
    const badge = within(unchecked).getByTestId("mercari-lead-photo");
    expect(badge.textContent).toBe("Not photo-checked");
    expect(badge.className).toContain("amber");
    // Only a fresh lead is queued best deals first.
    expect(within(unchecked).queryByTestId("mercari-lead-photo-note")).toBeNull();
    expect(within(unchecked).getByRole("button", { name: "Request photo check" })).toBeTruthy();
    expect(within(conflict).getByRole("button", { name: "Request photo check" })).toBeTruthy();
    expect(within(confirmed).queryByRole("button", { name: "Request photo check" })).toBeNull();
    // A cold-crawl request is recorded only, so it carries no promise of a check.
    expect(within(requested).getByText("Photo check requested")).toBeTruthy();
    expect(within(requested).getByTestId("mercari-lead-photo").textContent).toBe("Not photo-checked");
    expect(within(requested).queryByRole("button", { name: "Request photo check" })).toBeNull();
    // A fresh lead is the norm and carries no source badge.
    expect(within(fresh).queryByTestId("mercari-lead-source")).toBeNull();
  });

  it("words the photo-check badges and notes in Japanese", async () => {
    localStorage.setItem("language", "ja");
    view(vi.fn(async () => page([
      { ...RAW, photo_check_priority: 2 },
      { ...RAW, ...OTHER_ID },
      { ...RAW, external_item_id: "m55555555555", canonical_url: "https://jp.mercari.com/item/m55555555555", title_card_in_photo_scope: false },
      { ...COLD, external_item_id: "m44444444444", canonical_url: "https://jp.mercari.com/item/m44444444444" },
    ])));

    await waitFor(() => expect(screen.getAllByTestId("mercari-lead-photo")[0].textContent).toBe("写真確認待ち（高利益）"));
    const [queued, waiting, noImage, cold] = screen.getAllByTestId("mercari-lead-card");
    expect(within(waiting).getByTestId("mercari-lead-photo").textContent).toBe("写真未確認");
    expect(within(waiting).getByTestId("mercari-lead-photo-note").textContent)
      .toBe("新着の出品は利益の大きいものから写真確認します。依頼するとこの出品を先に確認します。");
    expect(within(noImage).getByTestId("mercari-lead-photo-note").textContent)
      .toBe("タイトルのカードに参照画像がないため、写真確認では確認できません。");
    expect(within(cold).getByTestId("mercari-lead-source").textContent).toBe("旧クロール");
    fireEvent.click(within(queued).getByRole("button", { name: "写真確認を依頼" }));
    await waitFor(() => expect(within(queued).getByTestId("mercari-lead-photo").textContent).toBe("写真確認を依頼済み（1時間ほどで確認）"));
  });

  it("marks buyer-paid shipping and the shipping added to the landed ask", async () => {
    view(vi.fn(async () => page([{
      ...RAW,
      shipping_payer: "buyer",
      buyer_pays_shipping: true,
      shipping_added_jpy: 230,
      landed_ask_usd: 41.12,
    }])));

    const card = await onlyCard();
    expect(within(card).getByText("Buyer pays shipping")).toBeTruthy();
    expect(within(card).getByText("¥6,000 + ¥230 shipping · $41.12 landed")).toBeTruthy();
  });

  it("lifts each hidden-by-default rule only when asked and labels a lead no longer on sale", async () => {
    const loader = vi.fn(async (filters: MercariLeadFilters) => page(
      filters.includeUnavailable ? [{ ...RAW, source_status: "SOLD_OUT" }] : [RAW],
    ));
    view(loader);

    expect(within(await onlyCard()).queryByText("Sold")).toBeNull();
    fireEvent.change(screen.getByLabelText("Photo check"), { target: { value: "rejected" } });
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith({ ...DEFAULT_LEAD_FILTERS, photo: "rejected" }, null));
    fireEvent.click(screen.getByLabelText("Show dismissed leads"));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(
      { ...DEFAULT_LEAD_FILTERS, photo: "rejected", includeDismissed: true }, null,
    ));
    fireEvent.click(screen.getByLabelText("Show listings no longer on sale"));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(
      { ...DEFAULT_LEAD_FILTERS, photo: "rejected", includeDismissed: true, includeUnavailable: true }, null,
    ));
    expect(within(await onlyCard()).getByText("Sold")).toBeTruthy();
  });

  it("renders a retryable error and recovers without stale rows", async () => {
    const loader = vi.fn()
      .mockRejectedValueOnce(new Error("temporary fixture failure"))
      .mockResolvedValueOnce(page([RAW]));
    view(loader);

    expect((await screen.findByRole("alert")).textContent).toContain("temporary fixture failure");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(RAW.sanitized_title)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("explains an operator refusal without a transient retry", async () => {
    view(vi.fn().mockRejectedValue(new MercariLeadsRequestError(403, "Forbidden")));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Operator access required");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("records a dismissal only with a reason and keeps the lead visible as dismissed", async () => {
    const actor = vi.fn(async () => {});
    view(vi.fn(async () => page([RAW])), actor);

    await onlyCard();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    const confirm = screen.getByRole("button", { name: "Confirm dismissal" });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "   " } });
    fireEvent.submit(confirm.closest("form")!);
    expect(actor).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: " PSA10相当, raw " } });
    fireEvent.submit(confirm.closest("form")!);

    await waitFor(() => expect(actor).toHaveBeenCalledWith("m12345678901", "dismissed", "PSA10相当, raw"));
    expect(await screen.findByText("Dismissed")).toBeTruthy();
    expect(screen.getByText("Dismissed: PSA10相当, raw")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
    expect(screen.getAllByTestId("mercari-lead-card")).toHaveLength(1);
  });

  it("requests a photo check and surfaces an action failure inline", async () => {
    const actor = vi.fn()
      .mockRejectedValueOnce(new MercariLeadsRequestError(404, "Lead not found"))
      .mockResolvedValueOnce(undefined);
    view(vi.fn(async () => page([RAW])), actor);

    const card = await onlyCard();
    fireEvent.click(screen.getByRole("button", { name: "Request photo check" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Lead not found");
    expect(within(card).getByTestId("mercari-lead-photo").textContent).toBe("Not photo-checked");

    fireEvent.click(screen.getByRole("button", { name: "Request photo check" }));
    // The next publication queues a request first, and the next check turn checks it.
    await waitFor(() => expect(within(card).getByTestId("mercari-lead-photo").textContent)
      .toBe("Photo check requested: within about an hour"));
    expect(within(card).getByTestId("mercari-lead-photo").className).toContain("sky");
    expect(within(card).queryByTestId("mercari-lead-photo-note")).toBeNull();
    expect(actor).toHaveBeenLastCalledWith("m12345678901", "photo_check_requested", "");
    expect(screen.queryByRole("button", { name: "Request photo check" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("appends unique pages through a cursor that can end inside the rows without a multiple", async () => {
    const cursor = { after: null, after_key: RAW.external_item_id };
    const next = { ...RAW, external_item_id: "m55555555555", canonical_url: "https://jp.mercari.com/item/m55555555555" };
    const loader = vi.fn(async (_filters: MercariLeadFilters, requested: MercariLeadCursor | null) => (
      requested ? page([RAW, next]) : page([RAW], cursor)
    ));
    view(loader);

    await onlyCard();
    fireEvent.click(screen.getByRole("button", { name: "Load more leads" }));
    await waitFor(() => expect(screen.getAllByTestId("mercari-lead-card")).toHaveLength(2));
    expect(loader).toHaveBeenLastCalledWith(DEFAULT_LEAD_FILTERS, cursor);
  });
});

describe("MercariLeadsView auctions", () => {
  it("lists auctions apart, ending soonest, from the URL and back", async () => {
    const loader = vi.fn(async () => page([]));
    view(loader);
    await screen.findByText("No leads in this lane");

    fireEvent.click(screen.getByRole("button", { name: "Auctions" }));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(
      { ...DEFAULT_LEAD_FILTERS, format: "auction", sort: "ending" },
      null,
    ));
    expect(window.location.search).toBe("?format=auction");
    // No multiple to sort by: the auction feed offers ending soonest and newest.
    const sorts = within(screen.getByRole("group", { name: "Sort" }));
    expect(sorts.queryByRole("button", { name: "Best multiple" })).toBeNull();
    expect(sorts.getByRole("button", { name: "Ending soonest" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("mercari-format-hint").textContent).toContain("highest bid that still clears 1.0x and $10");

    fireEvent.click(sorts.getByRole("button", { name: "Newest" }));
    await waitFor(() => expect(window.location.search).toBe("?format=auction&sort=newest"));
    fireEvent.click(screen.getByRole("button", { name: "Fixed price" }));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(DEFAULT_LEAD_FILTERS, null));
    expect(window.location.search).toBe("");
  });

  it("reads the auction feed from the URL, and a fixed-price sort there as ending soonest", async () => {
    window.history.replaceState(null, "", "/?format=auction&sort=multiple");
    const loader = vi.fn(async () => page([]));
    view(loader);
    await waitFor(() => expect(loader).toHaveBeenCalledWith(
      { ...DEFAULT_LEAD_FILTERS, format: "auction", sort: "ending" },
      null,
    ));
  });

  it("badges an auction and leads with its maximum bid, current bid, room, bids and end, with no multiple", async () => {
    view(vi.fn(async () => page([AUCTION])));
    const card = await onlyCard();
    const scope = within(card);

    expect(scope.getByTestId("mercari-lead-auction").textContent).toBe("Auction");
    expect(scope.getByTestId("mercari-lead-max-bid").textContent).toBe("¥20,837");
    const summary = scope.getByTestId("mercari-lead-auction-summary").textContent ?? "";
    expect(summary).toContain("max bid: the highest that still clears 1.0x and $10 of profit");
    expect(summary).toContain("Current bid: ¥1,900");
    expect(summary).toContain("¥18,937 below the max");
    expect(scope.getByTestId("mercari-lead-auction-facts").textContent).toMatch(/^3 bids · Ends .+ JST \(in 5\u00a0h\)$/);
    expect(card.textContent).not.toMatch(/\d\.\d\dx/);
    // The ask row names the bid, and no photo check is offered or promised.
    expect(scope.getByText("Current bid")).toBeTruthy();
    expect(scope.queryByRole("button", { name: "Request photo check" })).toBeNull();
    expect(scope.getByTestId("mercari-lead-photo-note").textContent).toBe("Auctions are not photo-checked.");
    expect(scope.queryByTestId("mercari-lead-auction-mark-lost")).toBeNull();
  });

  it("says when no scan read the bids or the end, and when the search stopped marking the auction", async () => {
    view(vi.fn(async () => page([{
      ...AUCTION,
      auction_bid_count: null,
      auction_ends_at: null,
      auction_last_seen_at: "2026-10-27T23:15:00+00:00",
      photo_check_requested: true,
    }])));
    const scope = within(await onlyCard());

    expect(scope.getByTestId("mercari-lead-auction-facts").textContent).toBe("Bid count not read yet · End not read yet");
    expect(scope.getByTestId("mercari-lead-auction-mark-lost").textContent)
      .toBe("The latest search no longer marks this listing as an auction (last marked 4\u00a0h ago): it has probably ended, or the seller changed it to a fixed price.");
    // A request made before the lead was an auction never reads as queued.
    expect(scope.getByTestId("mercari-lead-photo").textContent).toBe("Not photo-checked");
  });

  it("shows an ended, unpriced and grade-unread auction in its own words", async () => {
    view(vi.fn(async () => page([
      { ...AUCTION, auction_ended: true, auction_ends_at: "2026-10-28T00:15:00+00:00" },
      {
        ...UNPRICED,
        ...OTHER_ID,
        source_item_type: "mercari",
        listing_format: "auction",
        auction_bid_count: 1,
        auction_ends_at: null,
        auction_last_seen_at: UNPRICED.observed_at,
        auction_max_bid_jpy: null,
        auction_bid_within_max: null,
        auction_ended: false,
      },
    ])));
    const [ended, unpriced] = await screen.findAllByTestId("mercari-lead-card");
    expect(within(ended).getByTestId("mercari-lead-auction").textContent).toBe("Auction ended");
    expect(within(ended).getByTestId("mercari-lead-auction-facts").textContent).toMatch(/^3 bids · Ended .+ JST$/);
    const summary = within(unpriced).getByTestId("mercari-lead-auction-summary").textContent ?? "";
    expect(summary).toContain("Unpriced: fewer than 3 raw eBay sales in the last 180 days");
    expect(summary).toContain("Current bid: ¥6,000");
    expect(summary).not.toContain("below the max");
    expect(within(unpriced).getByTestId("mercari-lead-auction-facts").textContent).toBe("1 bid · End not read yet");
    // It stands for the other auctions of its stratum, never for a fixed-price listing.
    expect(unpriced.textContent).toContain("+3 other listings · this has the lowest current bid among the auctions");
    expect(within(unpriced).getByTestId("mercari-lead-photo").className).toContain("zinc");
  });

  it("words an auction in Japanese", async () => {
    localStorage.setItem("language", "ja");
    view(vi.fn(async () => page([AUCTION])));
    const scope = within(await onlyCard());
    expect(scope.getByTestId("mercari-lead-auction").textContent).toBe("オークション");
    const summary = scope.getByTestId("mercari-lead-auction-summary").textContent ?? "";
    expect(summary).toContain("上限入札額：1.0倍と$10の利益をまだ満たす最高額");
    expect(summary).toContain("現在の入札額: ¥1,900");
    expect(scope.getByTestId("mercari-lead-auction-facts").textContent).toMatch(/^入札3件 · 終了 .+（日本時間、あと5時間）$/);
  });
});


describe("MercariLeadsView lighter feed", () => {
  const GROUPED: MercariLead = {
    ...RAW,
    group: { rows: 3, listings: 3, askMin: 6000, askMax: 9000, memberIds: [RAW.external_item_id, "m44444444444", "m55555555555"] },
  };
  const MEMBER: MercariLead = {
    ...RAW,
    external_item_id: "m44444444444",
    canonical_url: "https://jp.mercari.com/item/m44444444444",
    sanitized_title: "リザードンex 006/165 傷あり",
    ask_jpy: 9000,
    multiple: 1.6,
    seller_condition_id: "1",
  };
  const NEVER: MercariLead = {
    ...UNPRICED,
    external_item_id: "m66666666666",
    canonical_url: "https://jp.mercari.com/item/m66666666666",
    screen_result: "never_clears",
    screen_evidence_usd: 4.5,
    screen_evidence_source: "snkrdunk",
    screen_evidence_as_of: "2026-10-27",
  };

  it("collapses copies of one card into one row and expands them on request", async () => {
    const groupLoader = vi.fn(async () => [MEMBER]);
    view(vi.fn(async () => page([GROUPED])), async () => {}, groupLoader);

    const card = await onlyCard();
    const more = within(card).getByRole("button", { name: "+2 more ¥6,000-¥9,000" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(groupLoader).toHaveBeenCalledWith("modern_raw", ["m44444444444", "m55555555555"]);
    const members = await within(card).findAllByTestId("mercari-lead-group-member");
    expect(members).toHaveLength(1);
    expect(within(members[0]).getByRole("link", { name: "¥9,000" }).getAttribute("href")).toBe(MEMBER.canonical_url);
    expect(members[0].textContent).toContain("1.60x");
    fireEvent.click(within(card).getByRole("button", { name: "Hide the other copies" }));
    expect(within(card).queryByTestId("mercari-lead-group-members")).toBeNull();
  });

  it("offers no expansion for a group of one", async () => {
    view(vi.fn(async () => page([{ ...RAW, group: { rows: 1, listings: 1, askMin: 6000, askMax: 6000, memberIds: [RAW.external_item_id] } }])));

    const card = await onlyCard();
    expect(within(card).queryByTestId("mercari-lead-group")).toBeNull();
  });

  it("says when an expansion fails and retries it", async () => {
    let fail = true;
    const groupLoader = vi.fn(async () => {
      if (fail) throw new Error("boom");
      return [MEMBER];
    });
    view(vi.fn(async () => page([GROUPED])), async () => {}, groupLoader);

    const card = await onlyCard();
    fireEvent.click(within(card).getByRole("button", { name: "+2 more ¥6,000-¥9,000" }));
    expect((await within(card).findByRole("alert")).textContent).toContain("The other copies could not be loaded: boom");
    fail = false;
    fireEvent.click(within(card).getByRole("button", { name: "Try again" }));
    expect(await within(card).findAllByTestId("mercari-lead-group-member")).toHaveLength(1);
  });

  it("flags an unpriced row that can never be a deal with the price it weighed", async () => {
    view(vi.fn(async () => page([NEVER])));

    const card = await onlyCard();
    expect(within(card).getByTestId("mercari-lead-screened").textContent).toBe("Can't be a deal");
    expect(within(card).getByTestId("mercari-lead-screen-note").textContent).toBe(
      "Even at 2x its best price on file ($4.50, SNKRDUNK, Oct\u00a027,\u00a02026), this listing could not clear 1.0x and $10 of profit at its ask.",
    );
  });

  it("names an unscreened row's best price, a sale by its platform, and a row with none", async () => {
    view(vi.fn(async () => page([
      { ...NEVER, screen_result: "may_clear", screen_evidence_usd: 80, screen_evidence_source: "sold:ebay" },
      { ...NEVER, ...OTHER_ID, screen_result: "no_evidence", screen_evidence_usd: null, screen_evidence_source: null, screen_evidence_as_of: null },
    ])));

    const notes = await screen.findAllByTestId("mercari-lead-screen-note");
    expect(notes[0].textContent).toBe("Best price on file: $80.00 (eBay sale, Oct\u00a027,\u00a02026). It could clear the bars once it has an eBay value.");
    expect(notes[1].textContent).toBe("No price on file from any source, so it could not be screened.");
    expect(screen.queryByTestId("mercari-lead-screened")).toBeNull();
  });

  it("says how old a value is, and reads one with no sale in two weeks as stale", async () => {
    view(vi.fn(async () => page([{ ...RAW, value_age_days: 1 }, { ...RAW, ...OTHER_ID, value_age_days: 21 }])));

    const ages = await screen.findAllByTestId("mercari-lead-value-age");
    expect(ages[0].textContent).toBe("value as of 1 day ago");
    expect(ages[0].className).not.toContain("text-amber-800");
    expect(ages[1].textContent).toBe("value as of 21 days ago: no newer sale");
    expect(ages[1].className).toContain("text-amber-800");
    expect(screen.getByTestId("mercari-values-computed").textContent).toContain("Values computed");
  });

  it("puts evidence-only rows, screened rows and Shops behind toggles that change the request", async () => {
    const loader = vi.fn(async () => page([RAW]));
    view(loader);
    await onlyCard();

    expect(screen.queryByLabelText("Show rows that can't be deals")).toBeNull();
    fireEvent.click(screen.getByLabelText("Show evidence-only rows (no multiple)"));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(expect.objectContaining({ includeEvidence: true }), null));
    fireEvent.click(screen.getByLabelText("Show Mercari Shops listings"));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(expect.objectContaining({ includeShops: true }), null));

    fireEvent.click(screen.getByRole("button", { name: "Unpriced" }));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(expect.objectContaining({ lane: "unpriced" }), null));
    expect(screen.queryByLabelText("Show evidence-only rows (no multiple)")).toBeNull();
    expect(screen.getByTestId("mercari-lane-hint").textContent).toContain(
      "An unpriced row is hidden when, even valued at 2x its best price from any source",
    );
    fireEvent.click(screen.getByLabelText("Show rows that can't be deals"));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(expect.objectContaining({ includeScreened: true }), null));
  });

  it("words the grouped feed and the screen in Japanese", async () => {
    localStorage.setItem("language", "ja");
    view(vi.fn(async () => page([GROUPED, { ...NEVER, ...OTHER_ID }])));

    expect(await screen.findByRole("button", { name: "ほか2件 ¥6,000-¥9,000" })).toBeTruthy();
    expect(screen.getByTestId("mercari-lead-screened").textContent).toBe("取引にならない");
  });
});

// A slab play (backend 000646, #2707): RAW's card holds 84 Card Ladder PSA
// 1-6 sales whose lower quarter is $241, which nets $177.30 after $41.30 of
// eBay costs and $22.40 of grading, $137.70 over its $39.60 landed ask.
const SLAB_PLAY: MercariLead = {
  ...RAW,
  slab_floor_usd: 241,
  slab_floor_median_usd: 290,
  slab_floor_sales: 84,
  slab_floor_grades: [1, 2, 3, 4, 5, 6],
  slab_floor_as_of: "2026-11-10",
  slab_grading_cost_usd: 22.4,
  slab_grading_days: 45,
  slab_selling_cost_usd: 41.3,
  slab_net_value_usd: 177.3,
  slab_play_profit_usd: 137.7,
  slab_play_multiple: 4.477,
  slab_play_state: "play",
};

// The same floor graded at PSA's Value level (backend 000653, #2755): $39.99
// for a card declared up to $500, so 241 - 41.30 - 39.99 = $159.71, $120.11
// over the landed ask.
const SLAB_GRADED: MercariLead = {
  ...SLAB_PLAY,
  slab_grading_cost_usd: 39.99,
  slab_grading_days: 140,
  slab_grading_service_level: "Value",
  slab_grading_business_days_min: 90,
  slab_grading_business_days_max: 100,
  on_sale_confirmed_at: null,
  slab_net_value_usd: 159.71,
  slab_play_profit_usd: 120.11,
  slab_play_multiple: 4.033,
};

// The same play on a card only its set and name named.
const SLAB_UNVERIFIED: MercariLead = { ...SLAB_PLAY, ...OTHER_ID, match_tier: "set_name", slab_play_state: "unverified" };

// A floor that does not pay for grading.
const SLAB_LOSS: MercariLead = {
  ...SLAB_PLAY,
  slab_floor_usd: 30,
  slab_floor_median_usd: 30,
  slab_floor_sales: 5,
  slab_floor_grades: [2],
  slab_selling_cost_usd: 11.79,
  slab_net_value_usd: -4.19,
  slab_play_profit_usd: -43.79,
  slab_play_multiple: null,
  slab_play_state: null,
};

// A play the publisher kept below the raw bars (backend 000648, #2710): its raw
// value nets nothing, so it has neither a multiple nor a withheld reason.
const SLAB_KEPT: MercariLead = {
  ...SLAB_PLAY,
  kept_for: "slab_play",
  value_usd: 1.2,
  nm_value_usd: 1.2,
  selling_cost_usd: 1.55,
  net_value_usd: -0.35,
  multiple: null,
};

describe("MercariLeadsView slab plays and the seller's condition", () => {
  it("opens the slab plays by profit, from the URL and back, with no evidence toggle", async () => {
    const loader = vi.fn(async (filters: MercariLeadFilters) => page(filters.lane === "slab_play" ? [SLAB_PLAY] : [RAW]));
    view(loader);
    await onlyCard();

    fireEvent.click(within(screen.getByRole("group", { name: "Lane" })).getByRole("button", { name: "Slab plays" }));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(
      { ...DEFAULT_LEAD_FILTERS, lane: "slab_play", sort: "profit" }, null,
    ));
    expect(window.location.search).toBe("?lane=slab_play");
    const sorts = screen.getByRole("group", { name: "Sort" });
    expect(within(sorts).getAllByRole("button").map((button) => button.textContent)).toEqual(["Slab profit", "Best condition", "Newest"]);
    expect(within(sorts).getByRole("button", { name: "Slab profit" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByLabelText("Show evidence-only rows (no multiple)")).toBeNull();
    expect(screen.getByTestId("mercari-lane-hint").textContent).toContain("so even a low grade pays");

    fireEvent.click(screen.getByLabelText("Show plays whose card the title does not pin down"));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(expect.objectContaining({ includeUnverified: true }), null));

    // Back to a row lane: its default sort, never the slab profit.
    fireEvent.click(within(screen.getByRole("group", { name: "Lane" })).getByRole("button", { name: "Vintage raw" }));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(
      expect.objectContaining({ lane: "vintage_raw", sort: "multiple" }), null,
    ));
    expect(window.location.search).toBe("?lane=vintage_raw");
  });

  it("shows a play's profit, its floor and how it is reached, and badges it", async () => {
    view(vi.fn(async () => page([SLAB_PLAY])));

    const card = await onlyCard();
    expect(within(card).getByTestId("mercari-lead-slab-badge").textContent).toBe("Slab play");
    const play = within(card).getByTestId("mercari-lead-slab-play");
    expect(play.textContent).toContain("+$137.70");
    expect(play.textContent).toContain("profit even if it grades PSA 1-6 · 4.5x");
    expect(play.textContent).toContain("Card Ladder PSA 1-6: $241.00, the lower quarter of 84 sales (newest Nov\u00a010,\u00a02026)");
    expect(within(play).getByTestId("mercari-lead-slab-math").textContent)
      .toBe("$241.00 - $41.30 eBay costs - $22.40 grading (45 days) = $177.30, against $39.60 landed");
    expect(within(play).queryByTestId("mercari-lead-slab-unverified")).toBeNull();
    expect(play.className).toContain("text-emerald-800");
  });

  it("names the PSA service level a play is graded at and its turnaround", async () => {
    view(vi.fn(async () => page([SLAB_GRADED])));

    const play = within(await onlyCard()).getByTestId("mercari-lead-slab-play");
    expect(play.textContent).toContain("+$120.11");
    expect(within(play).getByTestId("mercari-lead-slab-math").textContent)
      .toBe("$241.00 - $41.30 eBay costs - $39.99 PSA Value grading (90-100 business days) = $159.71, against $39.60 landed");
  });

  it("warns on a play whose card only a set and name named, and says why a floor is no play", async () => {
    view(vi.fn(async () => page([SLAB_UNVERIFIED, { ...SLAB_LOSS, external_item_id: "m99999999999", canonical_url: "https://jp.mercari.com/item/m99999999999" }])));

    const cards = await screen.findAllByTestId("mercari-lead-card");
    expect(within(cards[0]).getByTestId("mercari-lead-slab-badge").textContent).toBe("Slab play: check the card");
    expect(within(cards[0]).getByTestId("mercari-lead-slab-unverified").textContent)
      .toBe("Only the set and name identify this card. Check the photos before buying.");
    expect(within(cards[0]).getByTestId("mercari-lead-slab-play").className).toContain("text-amber-800");
    expect(within(cards[1]).queryByTestId("mercari-lead-slab-badge")).toBeNull();
    expect(within(cards[1]).queryByTestId("mercari-lead-slab-play")).toBeNull();
    expect(within(cards[1]).getByTestId("mercari-lead-slab-floor").textContent)
      .toBe("Card Ladder PSA 2: $30.00, the lower quarter of 5 sales (newest Nov\u00a010,\u00a02026) · grading it leaves -$43.79 against the ask");
  });

  it("says a kept play is shown only for its slab play, and what its raw value nets", async () => {
    view(vi.fn(async () => page([SLAB_KEPT])));

    const card = await onlyCard();
    expect(within(card).getByTestId("mercari-lead-slab-kept").textContent)
      .toBe("Misses the raw bars, so it shows only here, for its slab play.");
    expect(within(card).getByTestId("mercari-lead-raw-nets-nothing").textContent)
      .toBe("No raw multiple: the raw value nets -$0.35 after selling costs.");
    expect(within(card).getByTestId("mercari-lead-slab-play").textContent).toContain("+$137.70");
  });

  it("shows nothing of a slab play on a lead with no floor", async () => {
    view(vi.fn(async () => page([RAW])));
    const card = await onlyCard();
    expect(within(card).queryByTestId("mercari-lead-slab-play")).toBeNull();
    expect(within(card).queryByTestId("mercari-lead-slab-floor")).toBeNull();
    expect(within(card).queryByTestId("mercari-lead-slab-badge")).toBeNull();
  });

  it("filters by any of the seller's conditions, and all six is all", async () => {
    const loader = vi.fn(async () => page([RAW]));
    view(loader);
    await onlyCard();

    const conditions = screen.getByRole("group", { name: "Seller condition" });
    expect(within(conditions).getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(conditions).getByRole("button", { name: "やや傷や汚れあり" }));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(expect.objectContaining({ conditions: ["4"] }), null));
    fireEvent.click(within(conditions).getByRole("button", { name: "新品、未使用" }));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(expect.objectContaining({ conditions: ["1", "4"] }), null));
    expect(within(conditions).getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("false");
    for (const name of ["未使用に近い", "目立った傷や汚れなし", "傷や汚れあり", "全体的に状態が悪い"]) {
      fireEvent.click(within(conditions).getByRole("button", { name }));
    }
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(expect.objectContaining({ conditions: [] }), null));
    expect(within(conditions).getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(conditions).getByRole("button", { name: "傷や汚れあり" }).getAttribute("title")).toBe("傷や汚れあり (damage or dirt)");
  });

  it("sorts by the seller's condition on request, and an auction feed leaves the slab plays", async () => {
    window.history.replaceState(null, "", "/dashboard?view=mercari&lane=slab_play");
    const loader = vi.fn(async () => page([]));
    view(loader);
    expect(await screen.findByText("No leads in this lane")).toBeTruthy();

    fireEvent.click(within(screen.getByRole("group", { name: "Sort" })).getByRole("button", { name: "Best condition" }));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(
      expect.objectContaining({ lane: "slab_play", sort: "condition" }), null,
    ));
    expect(window.location.search).toBe("?view=mercari&lane=slab_play&sort=condition");

    fireEvent.click(within(screen.getByRole("group", { name: "Format" })).getByRole("button", { name: "Auctions" }));
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith(
      expect.objectContaining({ lane: "modern_raw", format: "auction", sort: "ending" }), null,
    ));
    expect(within(screen.getByRole("group", { name: "Lane" })).getByRole("button", { name: "Slab plays" })
      .hasAttribute("disabled")).toBe(true);
  });

  it("words the slab plays in Japanese", async () => {
    localStorage.setItem("language", "ja");
    view(vi.fn(async () => page([SLAB_PLAY])));

    const card = await onlyCard();
    expect(within(card).getByTestId("mercari-lead-slab-badge").textContent).toBe("鑑定狙い");
    expect(within(card).getByTestId("mercari-lead-slab-play").textContent).toContain("PSA 1〜6でも出る利益");
    expect(screen.getByRole("button", { name: "鑑定狙い" })).toBeTruthy();
  });

  it("names a floor's grades as runs", () => {
    expect(slabGradeText([1, 2, 3, 4, 5, 6])).toBe("1-6");
    expect(slabGradeText([6])).toBe("6");
    expect(slabGradeText([1, 2, 3, 5])).toBe("1-3, 5");
    expect(slabGradeText([2, 4, 6])).toBe("2, 4, 6");
  });
});

describe("parseMercariLeads", () => {
  it("accepts every lane's real shape and numeric strings", () => {
    expect(parseMercariLeads([RAW, PSA10, UNREAD_PSA, UNPRICED, LADDER_VINTAGE, LADDER_MID])).toHaveLength(6);
    expect(parseMercariLeads([{ ...RAW, ask_jpy: "6000", multiple: "2.477" }])[0]).toMatchObject({ ask_jpy: 6000, multiple: 2.477 });
  });

  it("fails closed on a PSA row carrying a raw value or another grade's value", () => {
    expect(() => parseMercariLeads([{ ...PSA10, value_psa_grade: 0 }])).toThrow("Invalid Mercari lead PSA value");
    expect(() => parseMercariLeads([{ ...PSA10, value_psa_grade: 9 }])).toThrow("Invalid Mercari lead PSA value");
    expect(() => parseMercariLeads([{ ...UNREAD_PSA, value_usd: 480, value_psa_grade: 10 }])).toThrow("Invalid Mercari lead PSA value");
    expect(() => parseMercariLeads([{ ...UNREAD_PSA, multiple: 2 }])).toThrow("Invalid Mercari lead PSA value");
    expect(() => parseMercariLeads([{ ...PSA10, holder_hint: "psa_9" }])).toThrow("Invalid Mercari lead grade");
  });

  it("fails closed on a raw row carrying a PSA value or a PSA title", () => {
    expect(() => parseMercariLeads([{ ...RAW, value_psa_grade: 10 }])).toThrow("Invalid Mercari lead raw value");
    expect(() => parseMercariLeads([{ ...RAW, holder_hint: "psa_10", title_psa_grade: 10 }])).toThrow("Invalid Mercari lead raw value");
    expect(() => parseMercariLeads([{ ...RAW, value_usd: null }])).toThrow("Invalid Mercari lead raw value");
  });

  it("accepts the ladder in every raw lane: each seller condition 3 to 6 at its step, with a multiple (#2905)", () => {
    const steps = [["3", "nm_lp"], ["4", "lp"], ["5", "mp"], ["6", "damaged"]] as const;
    for (const lane of ["modern_raw", "mid_raw", "vintage_raw"] as const) {
      for (const [condition, step] of steps) {
        const [lead] = parseMercariLeads([{ ...LADDER_MID, lane, seller_condition_id: condition, value_condition: step }]);
        expect(lead).toMatchObject({ lane, value_condition: step, value_usd: 84.29, nm_value_usd: 112.39, multiple: 1.905 });
      }
      // A card rated 1-2 is still Near Mint in every era.
      expect(parseMercariLeads([{ ...RAW, lane }])[0].value_condition).toBe("nm");
    }
    // A step may equal Near Mint when the value rounds to it; the parser never recomputes the share.
    expect(parseMercariLeads([{ ...LADDER_MID, value_usd: 112.39 }])[0].value_usd).toBe(112.39);
    // An unpriced or evidence-free mid-era row is shown the way the other raw lanes are.
    expect(parseMercariLeads([{ ...LADDER_MID, kept_for: "slab_play", multiple: null, net_value_usd: -1 }])[0].kept_for).toBe("slab_play");
  });

  it("fails closed on a ladder step the seller's condition does not give, above Near Mint, or withheld", () => {
    expect(() => parseMercariLeads([{ ...LADDER_MID, value_condition: "nm_lp" }])).toThrow("Invalid Mercari lead seller condition");
    expect(() => parseMercariLeads([{ ...LADDER_MID, seller_condition_id: "2" }])).toThrow("Invalid Mercari lead seller condition");
    expect(() => parseMercariLeads([{ ...LADDER_MID, value_usd: 120 }])).toThrow("Invalid Mercari lead raw value");
    expect(() => parseMercariLeads([{ ...LADDER_MID, multiple: null, multiple_withheld_reason: "psa_thin_comps" }]))
      .toThrow("Invalid Mercari lead seller condition");
    expect(() => parseMercariLeads([{ ...LADDER_MID, value_condition: "hp" }])).toThrow("Invalid Mercari lead value condition");
  });

  it("refuses publisher v18's raw shapes in every lane since backend 000689 (#2916), and keeps thin PSA evidence", () => {
    for (const lane of ["modern_raw", "mid_raw", "vintage_raw"] as const) {
      // A card rated 3-6 at the eBay rule's damaged P25.
      expect(() => parseMercariLeads([{ ...LADDER_VINTAGE, lane, value_usd: 45, value_condition: "damaged_p25" }]))
        .toThrow("Invalid Mercari lead value condition");
      // A card rated 3-6 at its Near Mint value as evidence, its multiple withheld.
      expect(() => parseMercariLeads([{
        ...RAW, lane, seller_condition_id: "4", multiple: null, multiple_withheld_reason: "seller_condition_3_6",
      }])).toThrow("Invalid Mercari lead withheld reason");
    }
    expect(() => parseMercariLeads([{ ...PSA10, multiple: null, multiple_withheld_reason: "seller_condition_3_6" }]))
      .toThrow("Invalid Mercari lead withheld reason");
    const [thinPsa] = parseMercariLeads([
      { ...PSA10, value_sample_count: 2, multiple: null, multiple_withheld_reason: "psa_thin_comps" },
    ]);
    expect(thinPsa).toMatchObject({ value_usd: 480, value_psa_grade: 10, multiple_withheld_reason: "psa_thin_comps" });
  });

  it("refuses Near Mint on a raw card rated 3 to 6, and a step on a card rated 1-2, in every era", () => {
    for (const lane of ["modern_raw", "mid_raw", "vintage_raw"] as const) {
      // Near Mint with a multiple on a card rated 3-6.
      expect(() => parseMercariLeads([{ ...RAW, lane, seller_condition_id: "4" }])).toThrow("Invalid Mercari lead seller condition");
      expect(() => parseMercariLeads([{
        ...LADDER_VINTAGE, lane, value_usd: 120, value_condition: "nm", nm_value_usd: 120,
      }])).toThrow("Invalid Mercari lead seller condition");
      // A ladder step on a card rated 1-2.
      expect(() => parseMercariLeads([{ ...LADDER_VINTAGE, lane, seller_condition_id: "2" }])).toThrow("Invalid Mercari lead seller condition");
      // A raw row never withholds its multiple.
      expect(() => parseMercariLeads([{ ...LADDER_VINTAGE, lane, multiple: null, multiple_withheld_reason: "psa_thin_comps" }]))
        .toThrow("Invalid Mercari lead seller condition");
    }
    expect(() => parseMercariLeads([{ ...RAW, multiple: null, multiple_withheld_reason: "psa_thin_comps" }])).toThrow("Invalid Mercari lead seller condition");
  });

  it("fails closed on a TCGplayer value off a raw lane or outside its windows", () => {
    const tcgplayer = { ...RAW, value_basis: "tcgplayer_market_v0", value_window_days: 30 };
    expect(parseMercariLeads([tcgplayer])).toHaveLength(1);
    // The window that decided the source: 30, then 60, then 180 days (#2905).
    for (const days of [60, 180]) {
      expect(parseMercariLeads([{ ...tcgplayer, value_window_days: days }])[0].value_window_days).toBe(days);
    }
    expect(parseMercariLeads([{ ...LADDER_MID, value_window_days: 180 }])).toHaveLength(1);
    expect(() => parseMercariLeads([{ ...tcgplayer, value_window_days: 90 }])).toThrow("Invalid Mercari lead value window");
    expect(() => parseMercariLeads([{ ...tcgplayer, value_window_days: null }])).toThrow("Invalid Mercari lead value basis");
    expect(() => parseMercariLeads([{ ...tcgplayer, value_sample_count: 0 }])).toThrow("Invalid Mercari lead value basis");
    expect(() => parseMercariLeads([{ ...RAW, value_window_days: 30 }])).toThrow("Invalid Mercari lead value window");
    // A TCGplayer value sits on a raw lane at any of its value conditions.
    expect(parseMercariLeads([{ ...LADDER_VINTAGE, value_basis: "tcgplayer_market_v0", value_window_days: 30 }])).toHaveLength(1);
    expect(() => parseMercariLeads([{ ...PSA10, value_basis: "tcgplayer_market_v0", value_window_days: 30 }]))
      .toThrow("Invalid Mercari lead value basis");
  });

  it("fails closed on a raw value condition the CHECKs forbid", () => {
    expect(() => parseMercariLeads([{ ...LADDER_VINTAGE, value_usd: 130 }])).toThrow("Invalid Mercari lead raw value");
    expect(() => parseMercariLeads([{ ...RAW, nm_value_usd: 150 }])).toThrow("Invalid Mercari lead raw value");
    expect(() => parseMercariLeads([{ ...RAW, value_condition: null }])).toThrow("Invalid Mercari lead raw value");
    expect(() => parseMercariLeads([{ ...RAW, nm_value_usd: null }])).toThrow("Invalid Mercari lead raw value");
    expect(() => parseMercariLeads([{ ...RAW, value_condition: "lp" }])).toThrow("Invalid Mercari lead seller condition");
    expect(() => parseMercariLeads([{ ...RAW, value_condition: "hp" }])).toThrow("Invalid Mercari lead value condition");
  });

  it("fails closed on a PSA row with a raw value condition or a misplaced thin-comps reason", () => {
    expect(() => parseMercariLeads([{ ...PSA10, value_condition: "nm", nm_value_usd: 480 }])).toThrow("Invalid Mercari lead PSA value");
    expect(() => parseMercariLeads([{ ...PSA10, nm_value_usd: 480 }])).toThrow("Invalid Mercari lead PSA value");
    expect(() => parseMercariLeads([{ ...PSA10, multiple_withheld_reason: "psa_thin_comps" }])).toThrow("Invalid Mercari lead withheld reason");
    expect(() => parseMercariLeads([{ ...UNREAD_PSA, multiple_withheld_reason: "psa_thin_comps" }])).toThrow("Invalid Mercari lead PSA value");
  });

  it("fails closed on an unpriced row with a value or no reason", () => {
    expect(() => parseMercariLeads([{ ...UNPRICED, value_usd: 10, value_psa_grade: 0 }])).toThrow("Invalid Mercari lead unpriced row");
    expect(() => parseMercariLeads([{ ...UNPRICED, unpriced_reason: " " }])).toThrow("Invalid Mercari lead unpriced row");
    expect(() => parseMercariLeads([{ ...UNPRICED, holder_hint: "psa_unknown" }])).toThrow("Invalid Mercari lead unpriced row");
    expect(() => parseMercariLeads([{ ...UNPRICED, value_condition: "nm" }])).toThrow("Invalid Mercari lead unpriced row");
    expect(() => parseMercariLeads([{ ...UNPRICED, multiple_withheld_reason: "psa_thin_comps" }])).toThrow("Invalid Mercari lead unpriced row");
  });

  it("accepts both source kinds and a photo-check band on an unchecked fresh lead a check can see", () => {
    const [cold, ...bands] = parseMercariLeads([
      COLD,
      { ...RAW, photo_check_priority: 1, photo_check_requested: true, latest_lead_action: "photo_check_requested" },
      { ...RAW, photo_check_priority: 2 },
      { ...PSA10, value_sample_count: 2, multiple: null, multiple_withheld_reason: "psa_thin_comps", photo_check_priority: 3 },
    ]);
    expect(cold).toMatchObject({ source_kind: "cold_crawl", photo_check_priority: null });
    expect(bands.map((lead) => [lead.source_kind, lead.photo_check_priority])).toEqual([
      ["lead_scan", 1],
      ["lead_scan", 2],
      ["lead_scan", 3],
    ]);
  });

  it("holds the screen, the value age and a group to their 000638 shapes", () => {
    const never = { ...UNPRICED, screen_result: "never_clears", screen_evidence_usd: 4.5, screen_evidence_source: "snkrdunk", screen_evidence_as_of: "2026-10-27" };
    expect(parseMercariLeads([never])[0]).toMatchObject({ screen_result: "never_clears", screen_evidence_usd: 4.5 });
    expect(parseMercariLeads([{ ...UNPRICED, screen_result: "no_evidence" }])[0].screen_result).toBe("no_evidence");
    expect(() => parseMercariLeads([{ ...RAW, screen_result: "may_clear", screen_evidence_usd: 5, screen_evidence_source: "tcgplayer" }]))
      .toThrow("Invalid Mercari lead screen");
    expect(() => parseMercariLeads([{ ...never, screen_evidence_usd: null }])).toThrow("Invalid Mercari lead screen");
    expect(() => parseMercariLeads([{ ...UNPRICED, screen_result: "no_evidence", screen_evidence_usd: 4.5 }]))
      .toThrow("Invalid Mercari lead screen");
    expect(() => parseMercariLeads([{ ...UNPRICED, screen_result: "hidden" }])).toThrow("Invalid Mercari lead screen");
    expect(() => parseMercariLeads([{ ...never, screen_evidence_as_of: "yesterday" }])).toThrow("Invalid Mercari lead screen date");
    expect(() => parseMercariLeads([{ ...RAW, value_age_days: null }])).toThrow("Invalid Mercari lead value age");
    expect(() => parseMercariLeads([{ ...UNPRICED, value_age_days: 3 }])).toThrow("Invalid Mercari lead value age");

    const grouped = {
      ...RAW,
      group_rows: 2, group_listings: 2, group_ask_min_jpy: 6000, group_ask_max_jpy: 9000,
      group_member_ids: [RAW.external_item_id, "m44444444444"],
    };
    expect(parseMercariLeads([grouped])[0].group).toEqual({
      rows: 2, listings: 2, askMin: 6000, askMax: 9000, memberIds: [RAW.external_item_id, "m44444444444"],
    });
    expect(parseMercariLeads([RAW])[0].group).toBeNull();
    for (const broken of [
      { ...grouped, group_member_ids: ["m44444444444", RAW.external_item_id] },
      { ...grouped, group_rows: 3 },
      { ...grouped, group_ask_min_jpy: 10000 },
      { ...grouped, group_listings: 1 },
      { ...grouped, group_member_ids: [RAW.external_item_id, "bad id"] },
    ]) {
      expect(() => parseMercariLeads([broken])).toThrow("Invalid Mercari lead group");
    }
  });

  it("fails closed on a source kind the view does not publish", () => {
    for (const sourceKind of ["hot_head", "LEAD_SCAN", "", null, undefined, 1]) {
      expect(() => parseMercariLeads([{ ...RAW, source_kind: sourceKind }]), String(sourceKind))
        .toThrow("Invalid Mercari lead source kind");
    }
  });

  it("fails closed on a photo-check band outside 1 to 3 or on a lead no check can be queued for", () => {
    for (const priority of [0, 4, -1, 1.5]) {
      expect(() => parseMercariLeads([{ ...RAW, photo_check_priority: priority }]), String(priority))
        .toThrow(/Invalid Mercari lead (photo check priority|number: photo_check_priority)/);
    }
    for (const priority of ["high", true, {}]) {
      expect(() => parseMercariLeads([{ ...RAW, photo_check_priority: priority }]), String(priority))
        .toThrow("Invalid Mercari lead number: photo_check_priority");
    }
    // 000623's queue CHECK: only an unchecked lead_scan row whose title card a check can see.
    expect(() => parseMercariLeads([{ ...COLD, photo_check_priority: 2 }])).toThrow("Invalid Mercari lead photo check priority");
    expect(() => parseMercariLeads([{ ...RAW, title_card_in_photo_scope: false, photo_check_priority: 2 }]))
      .toThrow("Invalid Mercari lead photo check priority");
    for (const state of ["confirmed", "conflict", "inconclusive", "rejected"]) {
      expect(() => parseMercariLeads([{
        ...RAW,
        photo_check_state: state,
        photo_checked_at: "2026-10-30T03:00:00+00:00",
        photo_check_priority: 1,
      }]), state).toThrow("Invalid Mercari lead photo check priority");
    }
  });

  it("fails closed on a photo-check band beside paused photo checks, and on a pause outside the lead scan", () => {
    expect(parseMercariLeads([{ ...RAW, photo_checks_paused: true }])[0]).toMatchObject({ photo_checks_paused: true, photo_check_priority: null });
    expect(() => parseMercariLeads([{ ...RAW, photo_checks_paused: true, photo_check_priority: 2 }]))
      .toThrow("Invalid Mercari lead photo check priority");
    expect(() => parseMercariLeads([{ ...COLD, photo_checks_paused: true }])).toThrow("Invalid Mercari lead photo checks paused");
    for (const paused of [null, undefined, "true", 1]) {
      expect(() => parseMercariLeads([{ ...RAW, photo_checks_paused: paused }]), String(paused))
        .toThrow("Invalid Mercari lead field: photo_checks_paused");
    }
  });

  it("accepts an auction's shapes: priced under its maximum, at it, unpriced, grade unread, facts unknown", () => {
    const unread = { ...UNREAD_PSA, listing_format: "auction", auction_last_seen_at: UNREAD_PSA.observed_at };
    const parsed = parseMercariLeads([
      AUCTION,
      { ...AUCTION, ask_jpy: 20837, auction_bid_within_max: true },
      { ...AUCTION, auction_bid_count: null, auction_ends_at: null },
      unread,
      { ...UNPRICED, listing_format: "auction", auction_last_seen_at: UNPRICED.observed_at },
      // A card the seller rates 3-6 is valued at its ladder step as an auction too.
      { ...RAW, seller_condition_id: "4", value_usd: 90, value_condition: "lp", net_value_usd: 72.1, multiple: null,
        listing_format: "auction", auction_last_seen_at: RAW.observed_at, auction_max_bid_jpy: 9000, auction_bid_within_max: true },
    ]);
    expect(parsed.map((lead) => lead.listing_format)).toEqual(["auction", "auction", "auction", "auction", "auction", "auction"]);
    expect(parsed[0].auction_max_bid_jpy).toBe(20837);
  });

  it("fails closed on an auction the CHECKs forbid, and on auction facts on a fixed-price lead", () => {
    for (const bad of [
      { ...AUCTION, multiple: 9.4 },
      { ...AUCTION, ask_jpy: 20838 },
      { ...AUCTION, auction_bid_within_max: false },
      { ...AUCTION, auction_max_bid_jpy: null, auction_bid_within_max: null },
      { ...AUCTION, auction_last_seen_at: null },
      { ...AUCTION, auction_last_seen_at: "2026-10-28T02:00:00+00:00" },
      { ...AUCTION, auction_bid_count: -1 },
      { ...AUCTION, auction_ended: true, auction_ends_at: null },
      { ...AUCTION, listing_format: "lottery" },
      { ...RAW, auction_bid_count: 0 },
      { ...RAW, auction_max_bid_jpy: 9000 },
      { ...RAW, auction_ended: true },
      // A fixed-price lead still has a multiple or says why it has none.
      { ...RAW, multiple: null },
    ]) {
      expect(() => parseMercariLeads([bad]), JSON.stringify(bad)).toThrow();
    }
  });

  it("accepts the 000646 slab shapes and fails closed on one the view should never produce", () => {
    expect(parseMercariLeads([SLAB_PLAY, SLAB_UNVERIFIED, SLAB_LOSS, SLAB_GRADED])).toHaveLength(4);
    expect(parseMercariLeads([SLAB_KEPT, { ...SLAB_PLAY, kept_for: "slab_play" }]).map((lead) => lead.kept_for))
      .toEqual(["slab_play", "slab_play"]);
    expect(parseMercariLeads([{ ...SLAB_PLAY, slab_floor_usd: "241.00", slab_play_profit_usd: "137.70" }])[0])
      .toMatchObject({ slab_floor_usd: 241, slab_play_profit_usd: 137.7 });
    // No grading cost: a floor and no play.
    expect(parseMercariLeads([{
      ...SLAB_PLAY, slab_grading_cost_usd: null, slab_grading_days: null, slab_net_value_usd: null,
      slab_play_profit_usd: null, slab_play_multiple: null, slab_play_state: null,
    }])).toHaveLength(1);
    for (const [broken, message] of [
      [{ ...PSA10, slab_floor_usd: 241, slab_floor_median_usd: 290, slab_floor_sales: 84, slab_floor_grades: [1], slab_floor_as_of: "2026-11-10", slab_selling_cost_usd: 41.3 }, "slab floor"],
      [{ ...SLAB_PLAY, slab_floor_sales: 4 }, "slab floor"],
      [{ ...SLAB_PLAY, slab_floor_grades: [3, 1] }, "slab grades"],
      [{ ...SLAB_PLAY, slab_floor_grades: [7] }, "slab grades"],
      [{ ...SLAB_PLAY, slab_floor_grades: [] }, "slab grades"],
      [{ ...SLAB_PLAY, slab_floor_as_of: "Nov 10" }, "slab floor"],
      [{ ...SLAB_PLAY, slab_selling_cost_usd: null }, "slab floor"],
      [{ ...RAW, slab_grading_cost_usd: 22.4 }, "slab floor"],
      [{ ...SLAB_PLAY, slab_play_multiple: null }, "slab play"],
      [{ ...SLAB_LOSS, slab_play_multiple: 0.5 }, "slab play"],
      [{ ...SLAB_LOSS, slab_play_state: "unverified" }, "slab play"],
      [{ ...SLAB_PLAY, slab_play_state: "maybe" }, "slab play"],
      [{ ...SLAB_PLAY, slab_play_profit_usd: null }, "slab play"],
      [{ ...SLAB_PLAY, slab_grading_cost_usd: null }, "slab play"],
      // A PSA service level (backend 000653) comes whole, and only with a
      // floor and its price.
      [{ ...SLAB_GRADED, slab_grading_business_days_max: null }, "slab grading level"],
      [{ ...SLAB_GRADED, slab_grading_business_days_min: 120 }, "slab grading level"],
      [{ ...SLAB_GRADED, slab_grading_service_level: " " }, "slab grading level"],
      [{ ...SLAB_PLAY, slab_grading_business_days_min: 90 }, "slab grading level"],
      [{ ...RAW, slab_grading_service_level: "Value", slab_grading_business_days_min: 90, slab_grading_business_days_max: 100 }, "slab grading level"],
      // A kept row (backend 000648) is a priced raw fixed-price row, and only
      // it may have neither a multiple nor a reason, when its raw value nets
      // nothing.
      [{ ...SLAB_KEPT, kept_for: null }, "withheld reason"],
      [{ ...SLAB_KEPT, net_value_usd: 5 }, "withheld reason"],
      [{ ...SLAB_KEPT, kept_for: "raw" }, "kept for"],
      [{ ...PSA10, kept_for: "slab_play" }, "kept for"],
      [{ ...UNPRICED, kept_for: "slab_play" }, "kept for"],
    ] as const) {
      expect(() => parseMercariLeads([broken]), JSON.stringify(broken).slice(0, 80)).toThrow(`Invalid Mercari lead ${message}`);
    }
  });

  it("fails closed on economics and identity the view should never produce", () => {
    expect(() => parseMercariLeads([{ ...RAW, net_value_usd: null }])).toThrow("Invalid Mercari lead net value");
    expect(() => parseMercariLeads([{ ...RAW, net_value_usd: -1 }])).toThrow("Invalid Mercari lead multiple");
    expect(() => parseMercariLeads([{ ...RAW, multiple: null }])).toThrow("Invalid Mercari lead withheld reason");
    expect(() => parseMercariLeads([{ ...RAW, multiple_withheld_reason: "cheap" }])).toThrow("Invalid Mercari lead withheld reason");
    expect(() => parseMercariLeads([{ ...RAW, canonical_url: "https://evil.example/item/m12345678901" }])).toThrow("Invalid Mercari lead URL");
    expect(() => parseMercariLeads([{ ...RAW, canonical_url: "https://jp.mercari.com/item/m99999999999" }])).toThrow("Invalid Mercari lead URL");
    expect(() => parseMercariLeads([{ ...RAW, external_item_id: "m1" }])).toThrow("Invalid Mercari lead id");
    expect(() => parseMercariLeads([{ ...RAW, lane: "graded" }])).toThrow("Invalid Mercari lead lane");
    expect(() => parseMercariLeads([{ ...RAW, buyer_pays_shipping: true }])).toThrow("Invalid Mercari lead shipping payer");
    expect(() => parseMercariLeads([{ ...RAW, shipping_added_jpy: 230 }])).toThrow("Invalid Mercari lead shipping");
    expect(() => parseMercariLeads([{ ...RAW, title_card_in_photo_scope: null }])).toThrow("Invalid Mercari lead field: title_card_in_photo_scope");
    expect(() => parseMercariLeads([{ ...RAW, match_tier: "" }])).toThrow("Invalid Mercari lead field: match_tier");
    expect(() => parseMercariLeads([{ ...RAW, seller_condition_id: "7" }])).toThrow("Invalid Mercari lead seller condition");
    expect(() => parseMercariLeads([{ ...RAW, photo_check_state: "maybe" }])).toThrow("Invalid Mercari lead photo state");
    expect(() => parseMercariLeads([{ ...RAW, ask_jpy: 0 }])).toThrow("Invalid Mercari lead ask");
    expect(() => parseMercariLeads([{ ...RAW, value_as_of: "yesterday" }])).toThrow("Invalid Mercari lead value date");
    expect(() => parseMercariLeads([{ ...RAW, value_window_days: 90 }])).toThrow("Invalid Mercari lead value window");
    expect(() => parseMercariLeads([{ ...RAW, image_url: "javascript:alert(1)" }])).toThrow("Invalid Mercari lead URL scheme");
    expect(() => parseMercariLeads([{ ...RAW, latest_lead_action: "recheck_requested" }])).toThrow("Invalid Mercari lead action");
    expect(() => parseMercariLeads([{ ...RAW, dismissed: "false" }])).toThrow("Invalid Mercari lead field: dismissed");
  });
});

describe("MercariTab", () => {
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const freshness = () => ({
    lead_published_at: minutesAgo(18),
    lead_scan_at: minutesAgo(18),
    status_recheck_queued_rows: 0,
    status_confirmed_at: null,
  });

  function tab(leadsLoader: Loader, freshnessLoader = vi.fn(async () => freshness())) {
    render(
      <LanguageProvider>
        <MercariTab leadsLoader={leadsLoader} freshnessLoader={freshnessLoader} />
      </LanguageProvider>,
    );
    return freshnessLoader;
  }

  it("is the Leads feed alone, with no feed switch", async () => {
    const leadsLoader = vi.fn(async () => page([RAW]));
    tab(leadsLoader);

    expect(await screen.findByRole("heading", { name: "Mercari leads" })).toBeTruthy();
    expect(await screen.findAllByTestId("mercari-lead-card")).toHaveLength(1);
    expect(leadsLoader).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByText("Verified")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Mercari deals" })).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("says the feed's freshness beside the title, from one read, and warns of nothing while the chain delivers", async () => {
    const freshnessLoader = tab(vi.fn(async () => page([RAW])));

    const line = await screen.findByTestId("mercari-freshness");
    expect(line.textContent).toContain("Newest scan 18 min ago");
    const title = screen.getByRole("heading", { name: "Mercari leads" });
    expect(line.parentElement).toBe(title.parentElement);
    expect(screen.queryByTestId("mercari-freshness-alert")).toBeNull();
    expect(freshnessLoader).toHaveBeenCalledTimes(1);
  });

  it("puts the stopped-chain banner above the feed's title", async () => {
    tab(
      vi.fn(async () => page([RAW])),
      vi.fn(async () => ({ ...freshness(), lead_published_at: minutesAgo(5), lead_scan_at: minutesAgo(4 * 24 * 60 + 7) })),
    );

    const banner = await screen.findByTestId("mercari-freshness-alert");
    expect(banner.textContent).toContain("Mercari scans have stopped");
    const title = screen.getByRole("heading", { name: "Mercari leads" });
    expect(banner.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Newest scan 4 d ago").className).toContain("text-destructive");
  });

  // The tab held a second, Verified feed behind ?feed=verified until
  // 2026-12-16. A link saved then must still open, on Leads.
  it("opens a saved ?feed=verified link on Leads and takes the retired param out of the address", async () => {
    window.history.replaceState(null, "", "/dashboard?view=mercari&feed=verified&lane=psa");
    const leadsLoader = vi.fn(async () => page([PSA10]));
    tab(leadsLoader);

    expect(await screen.findByRole("heading", { name: "Mercari leads" })).toBeTruthy();
    expect(await screen.findAllByTestId("mercari-lead-card")).toHaveLength(1);
    expect(leadsLoader).toHaveBeenCalledTimes(1);
    expect(leadsLoader).toHaveBeenLastCalledWith(expect.objectContaining({ lane: "psa" }), null);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(window.location.search).toBe("?view=mercari&lane=psa");
  });
});

describe("setAge", () => {
  const now = new Date("2026-11-19T12:00:00Z");

  it("calls a set under 13 weeks old new, under a year recent, and older sets neither", () => {
    expect(setAge("2026-09-16", now)).toMatchObject({ weeks: 9, tier: "new" });
    expect(setAge("2026-05-22", now)).toMatchObject({ months: 5, tier: "recent" });
    expect(setAge("2025-11-28", now)).toMatchObject({ tier: "recent" });
    expect(setAge("2023-07-28", now)?.tier).toBeNull();
  });

  it("ignores a missing or malformed date", () => {
    expect(setAge(null, now)).toBeNull();
    expect(setAge(undefined, now)).toBeNull();
    expect(setAge("2026-13", now)).toBeNull();
  });

  it("reads a release date that is still in the future as zero weeks old", () => {
    expect(setAge("2026-12-01", now)).toMatchObject({ weeks: 0, tier: "new" });
  });
});

describe("MercariLeadsView status re-checks (#2774)", () => {
  it("says when a re-check last saw a deal still on sale, and nothing on a deal no re-check has seen", async () => {
    // The view read these rows at 2026-10-30T23:27Z (observed_at plus observed_age_hours).
    view(vi.fn(async () => page([
      { ...RAW, on_sale_confirmed_at: "2026-10-30T22:57:00+00:00" },
      { ...RAW, external_item_id: "m77777777779", canonical_url: "https://jp.mercari.com/item/m77777777779" },
    ])));
    const cards = await screen.findAllByTestId("mercari-lead-card");
    expect(cards).toHaveLength(2);
    // The age is spaced with no-break spaces, as every age on the tab is.
    expect(within(cards[0]).getByTestId("mercari-lead-on-sale-confirmed").textContent?.replace(/\s/g, " "))
      .toBe("Still on sale at a re-check (JST): Oct 31, 2026, 7:57 AM (under 1 h ago)");
    expect(within(cards[1]).queryByTestId("mercari-lead-on-sale-confirmed")).toBeNull();
  });

  it("refuses a confirmation no newer than the scan's observation, or on a cold-crawl row", () => {
    const at = "2026-10-30T22:57:00+00:00";
    expect(parseMercariLeads([{ ...RAW, on_sale_confirmed_at: at }])[0].on_sale_confirmed_at).toBe(at);
    expect(() => parseMercariLeads([{ ...RAW, on_sale_confirmed_at: RAW.observed_at }]))
      .toThrow("Invalid Mercari lead on-sale confirmation");
    expect(() => parseMercariLeads([{ ...COLD, on_sale_confirmed_at: at }]))
      .toThrow("Invalid Mercari lead on-sale confirmation");
    expect(() => parseMercariLeads([{ ...RAW, on_sale_confirmed_at: "yesterday" }]))
      .toThrow("Invalid Mercari lead timestamp: on_sale_confirmed_at");
  });
});

// The source cross-check (backend 000718, #3284): eBay's and TCGplayer's Near
// Mint values of a raw lead's card, compared when both have good data.
describe("MercariLeadsView source cross-check (#3284)", () => {
  // RAW is valued from eBay at $120 Near Mint.
  const AGREE = {
    value_cross_check: "agree", cross_check_ebay_usd: 120, cross_check_ebay_sales: 12,
    cross_check_tcgplayer_usd: 110, cross_check_tcgplayer_sales: 8,
  } as const;
  const DISAGREE = {
    value_cross_check: "disagree", cross_check_ebay_usd: 120, cross_check_ebay_sales: 7,
    cross_check_tcgplayer_usd: 200, cross_check_tcgplayer_sales: 3,
  } as const;

  it("marks a lead whose two sources agree, with both values and both counts", async () => {
    view(vi.fn(async () => page([{ ...RAW, ...AGREE }])));
    const line = within(await onlyCard()).getByTestId("mercari-lead-cross-check");
    expect(line.textContent).toBe(
      "Cross-checked: eBay $120.00 (12 sales) and TCGplayer $110.00 (8 sold) agree within 35% at Near Mint, over 90 days",
    );
    expect(line.getAttribute("data-cross-check")).toBe("agree");
    expect(line.className).toContain("text-muted-foreground");
  });

  it("flags a lead whose two sources disagree, in amber, and says it is priced on the lower", async () => {
    view(vi.fn(async () => page([{ ...RAW, ...DISAGREE }])));
    const card = await onlyCard();
    const line = within(card).getByTestId("mercari-lead-cross-check");
    expect(line.textContent).toBe(
      "Sources disagree: eBay $120.00 (7 sales) against TCGplayer $200.00 (3 sold) at Near Mint, over 90 days; priced on the lower",
    );
    expect(line.getAttribute("data-cross-check")).toBe("disagree");
    expect(line.className).toContain("text-amber-800");
    // The value shown is the lower of the two.
    expect(card.textContent).toContain("$120.00 · Provisional eBay value, from raw sales");
  });

  it("compares the Near Mint values on a lead priced at a ladder step", async () => {
    view(vi.fn(async () => page([{
      ...LADDER_MID, value_cross_check: "disagree", cross_check_ebay_usd: 160, cross_check_ebay_sales: 25,
      cross_check_tcgplayer_usd: 112.39, cross_check_tcgplayer_sales: 14,
    }])));
    const card = await onlyCard();
    expect(within(card).getByTestId("mercari-lead-nm-value").textContent).toBe("Near Mint $112.39");
    expect(within(card).getByTestId("mercari-lead-cross-check").textContent).toBe(
      "Sources disagree: eBay $160.00 (25 sales) against TCGplayer $112.39 (14 sold) at Near Mint, over 90 days; priced on the lower",
    );
  });

  it("says why a lead is not cross-checked: too few sales, or one source alone", async () => {
    const cases = [
      [{ value_cross_check: "not_checked", cross_check_ebay_usd: 120, cross_check_ebay_sales: 4,
        cross_check_tcgplayer_usd: 300, cross_check_tcgplayer_sales: 2 },
      "Not cross-checked: too few sales in 90 days to compare eBay (4) with TCGplayer (2)", "thin"],
      [{ value_cross_check: "not_checked", cross_check_ebay_usd: 120 },
        "Not cross-checked: only eBay prices this card", "ebay_only"],
      [{ value_cross_check: "not_checked", cross_check_tcgplayer_usd: 120, value_basis: "tcgplayer_market_v0", value_window_days: 30 },
        "Not cross-checked: only TCGplayer prices this card", "tcgplayer_only"],
    ] as const;
    for (const [fields, text, kind] of cases) {
      const { unmount } = view(vi.fn(async () => page([{ ...RAW, ...fields }])));
      const line = within(await onlyCard()).getByTestId("mercari-lead-cross-check");
      expect(line.textContent).toBe(text);
      expect(line.getAttribute("data-cross-check")).toBe(kind);
      expect(line.className).toContain("text-muted-foreground");
      unmount();
    }
  });

  it("shows no line on a row with no cross-check, a PSA lead or an unpriced one", async () => {
    for (const lead of [RAW, PSA10, UNPRICED]) {
      const { unmount } = view(vi.fn(async () => page([lead])));
      expect(within(await onlyCard()).queryByTestId("mercari-lead-cross-check")).toBeNull();
      unmount();
    }
  });

  it("shows no line that no longer describes the row's value (a row an older publisher rewrote)", () => {
    // Flagged as priced on the lower, yet valued at the higher: stale.
    expect(crossCheckNote({ ...RAW, ...DISAGREE, value_usd: 200, nm_value_usd: 200 })).toBeNull();
    // Marked as agreeing on values the row no longer carries.
    expect(crossCheckNote({ ...RAW, ...AGREE, value_usd: 95, nm_value_usd: 95 })).toBeNull();
    // A cross-check left on a row that is no longer a priced raw row.
    expect(crossCheckNote({ ...UNPRICED, ...AGREE })).toBeNull();
    expect(crossCheckNote({ ...PSA10, ...AGREE })).toBeNull();
    // The same columns on the row they describe.
    expect(crossCheckNote({ ...RAW, ...DISAGREE })).toEqual({
      kind: "disagree", ebayUsd: 120, ebaySales: 7, tcgplayerUsd: 200, tcgplayerSales: 3,
    });
    expect(crossCheckNote({ ...RAW, ...AGREE, value_usd: 110, nm_value_usd: 110 })?.kind).toBe("agree");
  });

  it("reads the five columns and refuses a cross-check the backend could not have written", () => {
    const parsed = parseMercariLeads([{ ...RAW, ...DISAGREE }])[0];
    expect(parsed.value_cross_check).toBe("disagree");
    expect([parsed.cross_check_ebay_usd, parsed.cross_check_ebay_sales,
      parsed.cross_check_tcgplayer_usd, parsed.cross_check_tcgplayer_sales]).toEqual([120, 7, 200, 3]);
    // A row from before backend 000718 names none of the columns.
    const {
      value_cross_check: _state, cross_check_ebay_usd: _ebay, cross_check_ebay_sales: _ebaySales,
      cross_check_tcgplayer_usd: _tcgplayer, cross_check_tcgplayer_sales: _tcgplayerSales, ...before
    } = RAW;
    expect(parseMercariLeads([before])[0].value_cross_check).toBeNull();
    for (const fields of [
      { value_cross_check: "checked", cross_check_ebay_usd: 120 },
      { cross_check_ebay_usd: 120 },
      { ...DISAGREE, cross_check_tcgplayer_usd: null },
      { ...DISAGREE, cross_check_tcgplayer_sales: null },
      { ...AGREE, cross_check_ebay_sales: 0 },
      { ...AGREE, cross_check_ebay_usd: 0 },
      { value_cross_check: "not_checked" },
      { value_cross_check: "not_checked", cross_check_ebay_usd: 120, cross_check_ebay_sales: 4 },
      { value_cross_check: "not_checked", cross_check_ebay_usd: 120, cross_check_tcgplayer_usd: 300 },
      { ...AGREE, cross_check_ebay_sales: 2.5 },
    ]) {
      expect(() => parseMercariLeads([{ ...RAW, ...fields }]), JSON.stringify(fields)).toThrow("Invalid Mercari lead");
    }
  });

  it("words a disagreement in Japanese", async () => {
    window.localStorage.setItem("language", "ja");
    view(vi.fn(async () => page([{ ...RAW, ...DISAGREE }])));
    expect(within(await onlyCard()).getByTestId("mercari-lead-cross-check").textContent).toBe(
      "情報源が不一致：eBay $120.00（成約 7 件）に対し TCGplayer $200.00（販売 3 枚）、美品の価値、過去90日。低い方で評価",
    );
  });
});

describe("MercariLeadsView other graders' slabs, priced cracked (#3313)", () => {
  // Another grader's slab valued as if cracked out and sold raw at Near Mint
  // (backend 000721): the ARS9 Hiroshima Pikachu shape of the design's replay,
  // raw Near Mint $128.96 from the eBay rule on 60 days, capped at its Card
  // Ladder PSA 9 price of $71.25, here at an ask that clears the crack bars.
  // The seller rates the slab 3, which a cracked card ignores: it is sold as
  // Near Mint.
  const CAPPED: MercariLead = {
    ...RAW,
    external_item_id: "m42431435569",
    canonical_url: "https://jp.mercari.com/item/m42431435569",
    sanitized_title: "【ARS9】ポケモンカード 広島のピカチュウ プロモ",
    seller_condition_id: "3",
    ask_jpy: 4500,
    landed_ask_usd: 29.7,
    value_basis: "crack_ebay_rule_v0",
    value_usd: 71.25,
    value_condition: "nm",
    nm_value_usd: 128.96,
    value_sample_count: 9,
    value_window_days: 60,
    selling_cost_usd: 18.35,
    net_value_usd: 52.9,
    multiple: 1.781,
    crack_cap_psa_grade: 9,
    crack_cap_usd: 71.25,
  };
  // Raw Near Mint $54.00 from TCGplayer on 30 days, under its PSA 9 price.
  const UNDER: MercariLead = {
    ...CAPPED,
    ...OTHER_ID,
    sanitized_title: "BGS9.5 ピカチュウ プロモ",
    seller_condition_id: "1",
    ask_jpy: 2400,
    landed_ask_usd: 15.84,
    value_basis: "crack_tcgplayer_market_v0",
    value_usd: 54,
    nm_value_usd: 54,
    value_sample_count: 6,
    value_window_days: 30,
    selling_cost_usd: 15.65,
    net_value_usd: 38.35,
    multiple: 2.421,
    crack_cap_psa_grade: 9,
    crack_cap_usd: 58.99,
  };
  // An unpriced crack row, as the publisher writes every one: no value, a
  // 180-day window and no sale, the crack eBay basis and no cap. Its card has
  // no Card Ladder price under its raw value, so it is screened at that value
  // (illustrative: the replay's 180-day rows with a raw screen never clear).
  const UNPRICED_CRACK: MercariLead = {
    ...UNPRICED,
    external_item_id: "m50000000021",
    source_item_type: "mercari",
    canonical_url: "https://jp.mercari.com/item/m50000000021",
    sanitized_title: "【ARS10】ミュウex SAR",
    ask_jpy: 55000,
    landed_ask_usd: 363,
    value_basis: "crack_ebay_rule_v0",
    value_sample_count: 0,
    value_window_days: 180,
    unpriced_reason: "crack_no_raw_pool_60d",
    other_listings: 0,
    screen_result: "may_clear",
    screen_evidence_usd: 532.93,
    screen_evidence_source: "crack_raw_nm",
    screen_evidence_as_of: "2026-10-20",
  };
  const NEVER_CRACK: MercariLead = {
    ...UNPRICED_CRACK,
    external_item_id: "m62614818733",
    canonical_url: "https://jp.mercari.com/item/m62614818733",
    sanitized_title: "ARS10 ゲンガー 30th",
    ask_jpy: 3000,
    landed_ask_usd: 19.8,
    unpriced_reason: "crack_no_psa_cap",
    other_listings: 2,
    screen_result: "never_clears",
    screen_evidence_usd: 32.96,
  };
  const CRACK_AUCTION: MercariLead = {
    ...CAPPED,
    ...OTHER_ID,
    lane: "modern_raw",
    ask_jpy: 900,
    landed_ask_usd: 5.94,
    multiple: null,
    observed_age_hours: 2,
    listing_format: "auction",
    auction_bid_count: 2,
    auction_ends_at: "2026-10-28T08:15:00+00:00",
    auction_last_seen_at: "2026-10-28T01:15:00+00:00",
    auction_max_bid_jpy: 5400,
    auction_bid_within_max: true,
    auction_ended: false,
  };

  it("badges another grader's slab, priced cracked and capped at its PSA 9 price, held to the crack bars", async () => {
    view(vi.fn(async () => page([CAPPED])));
    const card = await onlyCard();
    const scope = within(card);

    const badge = scope.getByTestId("mercari-lead-crack");
    expect(badge.textContent).toBe("Other grader's slab");
    expect(badge.className).toContain("fuchsia");
    expect(badge.getAttribute("title")).toContain("valued as if cracked out and sold raw at Near Mint");
    // Never a Raw or PSA holder, a slab play or a ladder step.
    expect(scope.queryByText("Raw")).toBeNull();
    expect(card.textContent).not.toMatch(/PSA 9 ·|PSA 10/);
    expect(scope.queryByTestId("mercari-lead-slab-badge")).toBeNull();
    expect(scope.queryByTestId("mercari-lead-nm-value")).toBeNull();

    expect(scope.getByTestId("mercari-lead-value-line").textContent).toBe("$71.25 · Cracked, sold as raw Near Mint");
    expect(scope.getByTestId("mercari-lead-crack-cap").textContent)
      .toBe("Raw Near Mint $128.96 (Provisional eBay value), capped at its PSA\u00a09\u00a0price\u00a0$71.25");
    // The evidence is the raw value's own pool.
    expect(scope.getByTestId("mercari-lead-evidence").textContent).toBe("9 sales in the last 60 days, newest Oct 28, 2026");
    expect(scope.getByTestId("mercari-lead-multiple").textContent).toContain("1.78x");
    expect(scope.getByTestId("mercari-lead-crack-bars").textContent)
      .toBe("Held to a cracked slab's bars: 1.15x and $20 of profit, not 1.0x and $10");
    expect(card.textContent).toContain("Net $52.90 after $18.35 of eBay fees and postage");
  });

  it("says when the raw value is under its PSA price, from TCGplayer on 30 days", async () => {
    view(vi.fn(async () => page([UNDER])));
    const scope = within(await onlyCard());
    expect(scope.getByTestId("mercari-lead-value-line").textContent).toBe("$54.00 · Cracked, sold as raw Near Mint");
    expect(scope.getByTestId("mercari-lead-crack-cap").textContent)
      .toBe("Raw Near Mint $54.00 (TCGplayer market), under its PSA\u00a09\u00a0price\u00a0$58.99");
    expect(scope.getByTestId("mercari-lead-evidence").textContent).toBe("6 sales in the last 30 days, newest Oct 28, 2026");
  });

  it("names a PSA 8 cap, and calls a cap equal to the raw value the cap", async () => {
    view(vi.fn(async () => page([
      { ...CAPPED, value_usd: 60, crack_cap_psa_grade: 8, crack_cap_usd: 60 },
      { ...UNDER, ...{ external_item_id: "m77777777777", canonical_url: "https://jp.mercari.com/item/m77777777777" }, crack_cap_usd: 54 },
    ])));
    const caps = await screen.findAllByTestId("mercari-lead-crack-cap");
    expect(caps[0].textContent).toBe("Raw Near Mint $128.96 (Provisional eBay value), capped at its PSA\u00a08\u00a0price\u00a0$60.00");
    expect(caps[1].textContent).toBe("Raw Near Mint $54.00 (TCGplayer market), capped at its PSA\u00a09\u00a0price\u00a0$54.00");
  });

  it("leads a crack auction with the highest bid that clears the crack bars", async () => {
    view(vi.fn(async () => page([CRACK_AUCTION])));
    const scope = within(await onlyCard());
    expect(scope.getByTestId("mercari-lead-crack").textContent).toBe("Other grader's slab");
    expect(scope.getByTestId("mercari-lead-max-bid").textContent).toBe("¥5,400");
    expect(scope.getByTestId("mercari-lead-max-bid-hint").textContent)
      .toBe("max bid: the highest that still clears a cracked slab's 1.15x and $20 of profit");
    expect(scope.getByTestId("mercari-lead-auction-summary").textContent).not.toContain("1.0x and $10");
    expect(scope.queryByTestId("mercari-lead-crack-bars")).toBeNull();
  });

  it("badges an unpriced crack row and screens it at its raw Near Mint value, never at 2x", async () => {
    view(vi.fn(async () => page([UNPRICED_CRACK, NEVER_CRACK])));
    const [mayClear, never] = await screen.findAllByTestId("mercari-lead-card");

    for (const card of [mayClear, never]) {
      expect(within(card).getByTestId("mercari-lead-crack").textContent).toBe("Other grader's slab");
      expect(within(card).getByText("No value yet")).toBeTruthy();
      expect(within(card).queryByTestId("mercari-lead-crack-cap")).toBeNull();
      expect(within(card).queryByTestId("mercari-lead-crack-bars")).toBeNull();
      expect(within(card).getByTestId("mercari-lead-screen-note").textContent).not.toMatch(/2x|best price on file/);
    }
    expect(within(mayClear).getByTestId("mercari-lead-multiple").textContent).toContain(
      "Unpriced: its raw value rests on 180 days of sales, and a cracked slab is valued only on 60 days or less",
    );
    expect(within(mayClear).getByTestId("mercari-lead-screen-note").textContent).toBe(
      "At its raw Near Mint value ($532.93, Oct 20, 2026), the most a cracked slab is valued at, this listing would clear 1.15x and $20 of profit.",
    );
    expect(within(mayClear).queryByTestId("mercari-lead-screened")).toBeNull();

    expect(within(never).getByTestId("mercari-lead-screened").textContent).toBe("Can't be a deal");
    expect(within(never).getByTestId("mercari-lead-screen-note").textContent).toBe(
      "Even at its raw Near Mint value ($32.96, Oct 20, 2026), the most a cracked slab is valued at, this listing could not clear 1.15x and $20 of profit at its ask.",
    );
    // It stands for the slabs of its card unpriced for the same reason.
    expect(within(never).getByTestId("mercari-lead-multiple").textContent).toContain(
      "+2 other listings · this is the cheapest still on sale among this card's other-grader slabs unpriced for the same reason",
    );
  });

  // The replay's two unpriced crack rows whose Card Ladder PSA 9 price is under
  // their raw value (backend crack_capped_nm): the Lillie's Clefairy ex, $532.93
  // raw on 180 days against PSA 9 at $201.60, which at the cap cannot clear a
  // landed $307.67; and the Pikachu ex promo auction titled only "ARS鑑定",
  // $195.87 raw against PSA 9 at $96, which still clears at a low bid. The
  // screen is dated as the cap's newest Card Ladder sale.
  const CAPPED_NEVER: MercariLead = {
    ...UNPRICED_CRACK,
    external_item_id: "m93686431108",
    canonical_url: "https://jp.mercari.com/item/m93686431108",
    sanitized_title: "ARS10 リーリエのピッピex MEGA スタートデッキ100",
    ask_jpy: 49800,
    landed_ask_usd: 307.67,
    screen_result: "never_clears",
    screen_evidence_usd: 201.6,
    screen_evidence_source: "crack_capped_nm",
    screen_evidence_as_of: "2026-12-02",
  };
  const CAPPED_MAY: MercariLead = {
    ...UNPRICED_CRACK,
    external_item_id: "m82971778821",
    canonical_url: "https://jp.mercari.com/item/m82971778821",
    sanitized_title: "ピカチュウex プロモ 132/M-P ARS鑑定",
    ask_jpy: 1500,
    landed_ask_usd: 9.27,
    unpriced_reason: "crack_grade_unread",
    screen_result: "may_clear",
    screen_evidence_usd: 96,
    screen_evidence_source: "crack_capped_nm",
    screen_evidence_as_of: "2026-12-13",
  };

  it("screens an unpriced crack row at its Card Ladder PSA price when that is under its raw value", async () => {
    view(vi.fn(async () => page([CAPPED_MAY, CAPPED_NEVER])));
    const [mayClear, never] = await screen.findAllByTestId("mercari-lead-card");
    for (const card of [mayClear, never]) {
      expect(within(card).getByTestId("mercari-lead-crack").textContent).toBe("Other grader's slab");
      expect(within(card).queryByTestId("mercari-lead-crack-cap")).toBeNull();
      // The row carries no cap grade, so the note names none.
      expect(within(card).getByTestId("mercari-lead-screen-note").textContent).not.toMatch(/2x|best price on file|PSA \d|PSA\u00a0\d/);
    }
    expect(within(mayClear).getByTestId("mercari-lead-screen-note").textContent).toBe(
      "At its raw Near Mint value capped at its Card Ladder PSA price ($96.00, Dec\u00a013,\u00a02026), the most a cracked slab is valued at, this listing would clear 1.15x and $20 of profit.",
    );
    expect(within(mayClear).queryByTestId("mercari-lead-screened")).toBeNull();
    expect(within(never).getByTestId("mercari-lead-screened").textContent).toBe("Can't be a deal");
    expect(within(never).getByTestId("mercari-lead-screen-note").textContent).toBe(
      "Even at its raw Near Mint value capped at its Card Ladder PSA price ($201.60, Dec\u00a02,\u00a02026), the most a cracked slab is valued at, this listing could not clear 1.15x and $20 of profit at its ask.",
    );
  });

  it("screens an unpriced crack row at its Card Ladder PSA price, in Japanese", async () => {
    localStorage.setItem("language", "ja");
    view(vi.fn(async () => page([CAPPED_MAY, CAPPED_NEVER])));
    const [mayClear, never] = await screen.findAllByTestId("mercari-lead-card");
    expect(within(mayClear).getByTestId("mercari-lead-screen-note").textContent).toBe(
      "素のカードの美品の価値は Card Ladder の PSA の価格（$96.00、2026年12月13日）で頭打ちになり、これがケースから出した場合の評価の上限です。この価格で評価すれば、1.15倍と利益20ドルを満たします。",
    );
    expect(within(never).getByTestId("mercari-lead-screen-note").textContent).toBe(
      "素のカードの美品の価値は Card Ladder の PSA の価格（$201.60、2026年12月2日）で頭打ちになり、これがケースから出した場合の評価の上限です。この価格で評価しても、出品価格で1.15倍と利益20ドルに届きません。",
    );
  });

  it("names each of the six crack reasons", async () => {
    const reasons = [
      ["crack_authentic_only", "the slab is graded authentic only, with no grade to value it at"],
      ["crack_grade_unread", "the title names another grader's slab but no grade that can be read"],
      ["crack_grade_under_7", "graded under 7, and only 7 or over is valued as raw Near Mint"],
      ["crack_no_raw_pool_60d", "its raw value rests on 180 days of sales, and a cracked slab is valued only on 60 days or less"],
      ["crack_psa_cap_frozen", "Card Ladder stopped updating this card's sales, so no PSA price caps it"],
      ["crack_no_psa_cap", "no Card Ladder PSA 9 or PSA 8 price on 3 or more sales to cap it"],
    ] as const;
    for (const [reason, text] of reasons) {
      const { unmount } = view(vi.fn(async () => page([{ ...UNPRICED_CRACK, unpriced_reason: reason }])));
      expect(within(await onlyCard()).getByTestId("mercari-lead-multiple").textContent).toContain(`Unpriced: ${text}`);
      unmount();
    }
  });

  // A crack row with no raw value: the backend screens it as any unpriced row,
  // at 2x its best price on file, but against the crack bars (barsFor), so
  // 2x $25.00 at a landed $20.00 clears 1.0x and $10 and is still hidden.
  const NO_RAW_CRACK: MercariLead = {
    ...UNPRICED_CRACK,
    ask_jpy: 3030,
    landed_ask_usd: 20,
    unpriced_reason: "no_raw_comps_180d",
    screen_result: "never_clears",
    screen_evidence_usd: 25,
    screen_evidence_source: "tcgplayer",
  };

  it("keeps the ordinary screen and the eBay rule's reason on a crack row with no raw value, at the crack bars", async () => {
    view(vi.fn(async () => page([{
      ...UNPRICED_CRACK,
      unpriced_reason: "thin_raw_comps_180d",
      value_sample_count: 2,
      screen_evidence_source: "snkrdunk",
      screen_evidence_usd: 80,
    }])));
    const scope = within(await onlyCard());
    expect(scope.getByTestId("mercari-lead-crack").textContent).toBe("Other grader's slab");
    expect(scope.getByTestId("mercari-lead-multiple").textContent).toContain(
      "Unpriced: fewer than 3 raw eBay sales in the last 180 days (2 found)",
    );
    expect(scope.getByTestId("mercari-lead-screen-note").textContent).toBe(
      "Best price on file: $80.00 (SNKRDUNK, Oct\u00a020,\u00a02026). It could clear a cracked slab's 1.15x and $20 of profit once its card has a raw value.",
    );
  });

  it("names the crack bars, not the feed's, when a crack row with no raw value never clears", async () => {
    view(vi.fn(async () => page([NO_RAW_CRACK])));
    const scope = within(await onlyCard());
    expect(scope.getByTestId("mercari-lead-screened").textContent).toBe("Can't be a deal");
    const note = scope.getByTestId("mercari-lead-screen-note").textContent;
    expect(note).toBe(
      "Even at 2x its best price on file ($25.00, TCGplayer, Oct\u00a020,\u00a02026), this listing could not clear a cracked slab's 1.15x and $20 of profit at its ask.",
    );
    expect(note).not.toContain("1.0x and $10");
  });

  it("names the crack bars when a crack row with no raw value never clears, in Japanese", async () => {
    localStorage.setItem("language", "ja");
    view(vi.fn(async () => page([NO_RAW_CRACK])));
    const note = within(await onlyCard()).getByTestId("mercari-lead-screen-note").textContent;
    expect(note).toBe(
      "記録にある最高値（$25.00、TCGplayer、2026年10月20日）の2倍で評価しても、出品価格でケースから出す鑑定品の条件、1.15倍と利益20ドルに届きません。",
    );
    expect(note).not.toContain("1.0倍と利益10ドル");
  });

  it("words a crack_raw_nm or crack_capped_nm screen as a crack note only on a crack row", async () => {
    for (const source of ["crack_raw_nm", "crack_capped_nm"]) {
      const { unmount } = view(vi.fn(async () => page([{
        ...UNPRICED,
        screen_result: "never_clears",
        screen_evidence_usd: 25,
        screen_evidence_source: source,
        screen_evidence_as_of: "2026-10-20",
      }])));
      const note = within(await onlyCard()).getByTestId("mercari-lead-screen-note").textContent;
      expect(note).toContain("could not clear 1.0x and $10 of profit");
      expect(note).not.toContain("raw Near Mint value");
      unmount();
    }
  });

  it("words the unpriced crack auction's group by its reason", async () => {
    view(vi.fn(async () => page([{
      ...UNPRICED_CRACK,
      listing_format: "auction",
      ask_jpy: 1500,
      unpriced_reason: "crack_grade_unread",
      other_listings: 1,
      auction_bid_count: 0,
      auction_ends_at: null,
      auction_last_seen_at: UNPRICED_CRACK.observed_at,
      auction_max_bid_jpy: null,
      auction_bid_within_max: null,
      auction_ended: false,
    }])));
    const card = await onlyCard();
    expect(within(card).getByTestId("mercari-lead-auction-summary").textContent).toContain(
      "Unpriced: the title names another grader's slab but no grade that can be read",
    );
    expect(card.textContent).toContain(
      "+1 other listing · this has the lowest current bid among the auctions of this card's other-grader slabs unpriced for the same reason",
    );
  });

  it("says on the unpriced lane that another grader's slab is screened against the crack bars", async () => {
    view(vi.fn(async (filters: MercariLeadFilters) => page(filters.lane === "unpriced" ? [UNPRICED_CRACK] : [])));
    expect(await screen.findByText("No leads in this lane")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Unpriced" }));
    await onlyCard();
    expect(screen.getByTestId("mercari-lane-hint").textContent).toContain(
      "it could not clear 1.0x and $10 of profit at its ask. Another grader's slab is screened against 1.15x and $20 of profit instead: when it has a raw Near Mint value, at that value, capped at its Card Ladder PSA price if the card has one; otherwise at 2x its best price.",
    );
  });

  it("shows the cross-check of the raw value on a priced crack row, worded for the raw value", async () => {
    const disagree = {
      value_cross_check: "disagree", cross_check_ebay_usd: 128.96, cross_check_ebay_sales: 7,
      cross_check_tcgplayer_usd: 190, cross_check_tcgplayer_sales: 4,
    } as const;
    view(vi.fn(async () => page([
      { ...CAPPED, ...disagree },
      { ...UNDER, value_cross_check: "not_checked", cross_check_tcgplayer_usd: 54 },
    ])));
    const [capped, under] = await screen.findAllByTestId("mercari-lead-cross-check");
    // The cap prices the row under the lower source, so the line says the raw
    // value took the lower, never that the row did.
    expect(capped.textContent).toBe(
      "Sources disagree: eBay $128.96 (7 sales) against TCGplayer $190.00 (4 sold) at Near Mint, over 90 days; the raw value is the lower",
    );
    expect(capped.getAttribute("data-cross-check")).toBe("disagree");
    expect(under.textContent).toBe("Not cross-checked: only TCGplayer prices this card");
    expect(crossCheckNote({ ...CAPPED, ...disagree })?.kind).toBe("disagree");
    // A cross-check left on an unpriced crack row shows nothing, as on any unpriced row.
    expect(crossCheckNote({ ...UNPRICED_CRACK, ...disagree })).toBeNull();
  });

  it("words a cracked slab in Japanese", async () => {
    localStorage.setItem("language", "ja");
    view(vi.fn(async () => page([CAPPED, NEVER_CRACK])));
    const [priced, unpriced] = await screen.findAllByTestId("mercari-lead-card");
    expect(within(priced).getByTestId("mercari-lead-crack").textContent).toBe("PSA 以外の鑑定品");
    expect(within(priced).getByTestId("mercari-lead-value-line").textContent).toBe("$71.25 · ケースから出し、素のカードの美品として売る想定");
    expect(within(priced).getByTestId("mercari-lead-crack-cap").textContent)
      .toBe("素のカードの美品 $128.96（eBay による暫定の価値）、上限は PSA\u00a09\u00a0の価格\u00a0$71.25");
    expect(within(priced).getByTestId("mercari-lead-crack-bars").textContent)
      .toBe("ケースから出す鑑定品の条件：1.15倍と利益20ドル（通常は1.0倍と利益10ドル）");
    expect(within(unpriced).getByTestId("mercari-lead-multiple").textContent)
      .toContain("価値なし: 上限にする Card Ladder の PSA 9 または PSA 8 の価格（成約3件以上）がありません");
    expect(within(unpriced).getByTestId("mercari-lead-screen-note").textContent).toBe(
      "素のカードの美品の価値（$32.96、2026年10月20日）が、ケースから出した場合の評価の上限です。この価値で評価しても、出品価格で1.15倍と利益20ドルに届きません。",
    );
  });

  it("words the cap under its PSA price, the may-clear note and all six reasons in Japanese", async () => {
    localStorage.setItem("language", "ja");
    const { unmount } = view(vi.fn(async () => page([UNDER, UNPRICED_CRACK])));
    const [under, mayClear] = await screen.findAllByTestId("mercari-lead-card");
    expect(within(under).getByTestId("mercari-lead-crack-cap").textContent)
      .toBe("素のカードの美品 $54.00（TCGplayer のマーケット価格）、PSA\u00a09\u00a0の価格\u00a0$58.99 を下回る");
    expect(within(mayClear).getByTestId("mercari-lead-screen-note").textContent).toBe(
      "素のカードの美品の価値（$532.93、2026年10月20日）が、ケースから出した場合の評価の上限です。この価値で評価すれば、1.15倍と利益20ドルを満たします。",
    );
    unmount();
    const reasons = [
      ["crack_authentic_only", "鑑定は本物の証明のみで、評価できるグレードがありません"],
      ["crack_grade_unread", "PSA 以外の鑑定品ですが、タイトルからグレードを読み取れません"],
      ["crack_grade_under_7", "グレードが7未満です。素のカードの美品として評価するのは7以上のみです"],
      ["crack_no_raw_pool_60d", "素のカードの価値が過去180日の成約に基づいています。ケースから出す鑑定品は60日以内の成約でのみ評価します"],
      ["crack_psa_cap_frozen", "Card Ladder がこのカードの成約を更新しなくなったため、上限にする PSA の価格がありません"],
      ["crack_no_psa_cap", "上限にする Card Ladder の PSA 9 または PSA 8 の価格（成約3件以上）がありません"],
    ] as const;
    for (const [reason, text] of reasons) {
      const rendered = view(vi.fn(async () => page([{ ...UNPRICED_CRACK, unpriced_reason: reason }])));
      expect(within(await onlyCard()).getByTestId("mercari-lead-multiple").textContent).toContain(`価値なし: ${text}`);
      rendered.unmount();
    }
  });

  it("marks a crack row by its basis alone", () => {
    expect(isCrackLead(CAPPED)).toBe(true);
    expect(isCrackLead(UNDER)).toBe(true);
    expect(isCrackLead(UNPRICED_CRACK)).toBe(true);
    expect(isCrackLead(RAW)).toBe(false);
    expect(isCrackLead({ value_basis: "tcgplayer_market_v0" })).toBe(false);
  });

  it("accepts every crack shape 000721's CHECKs allow", () => {
    const parsed = parseMercariLeads([
      CAPPED,
      UNDER,
      UNPRICED_CRACK,
      NEVER_CRACK,
      CRACK_AUCTION,
      // A PSA 8 cap, on 60 days.
      { ...CAPPED, value_usd: 60, crack_cap_psa_grade: 8, crack_cap_usd: 60 },
      // Every seller condition is sold as Near Mint.
      ...(["1", "2", "4", "5", "6"] as const).map((condition) => ({ ...CAPPED, seller_condition_id: condition })),
      // The cap at the raw value, and numeric strings compared to the cent.
      { ...UNDER, crack_cap_usd: 54 },
      { ...CAPPED, value_usd: "71.25", nm_value_usd: "128.96", crack_cap_usd: "71.25" },
      // Screened at its Card Ladder PSA price under its raw value, with no
      // cap columns.
      CAPPED_NEVER,
      CAPPED_MAY,
      // A crack row with no raw value keeps the eBay rule's reason and sales.
      { ...UNPRICED_CRACK, unpriced_reason: "no_raw_comps_180d", screen_result: "no_evidence",
        screen_evidence_usd: null, screen_evidence_source: null, screen_evidence_as_of: null },
      // Every lane of the card's era.
      { ...CAPPED, lane: "mid_raw" },
      { ...CAPPED, lane: "vintage_raw" },
    ]);
    expect(parsed).toHaveLength(18);
    expect(parsed[0]).toMatchObject({ crack_cap_psa_grade: 9, crack_cap_usd: 71.25, value_condition: "nm", seller_condition_id: "3" });
    expect(parsed[2]).toMatchObject({ crack_cap_psa_grade: null, crack_cap_usd: null, screen_evidence_source: "crack_raw_nm" });
    expect(parsed[13]).toMatchObject({
      crack_cap_psa_grade: null, crack_cap_usd: null, screen_result: "never_clears",
      screen_evidence_usd: 201.6, screen_evidence_source: "crack_capped_nm", screen_evidence_as_of: "2026-12-02",
    });
    // A row from before backend 000721 names neither cap column.
    const { crack_cap_psa_grade: _grade, crack_cap_usd: _usd, ...before } = RAW;
    expect(parseMercariLeads([before])[0]).toMatchObject({ crack_cap_psa_grade: null, crack_cap_usd: null });
  });

  it("fails closed on a crack row the CHECKs or the view forbid", () => {
    const slabFloor = {
      slab_floor_usd: 241, slab_floor_median_usd: 300, slab_floor_sales: 84, slab_floor_grades: [1, 2, 3, 4, 5, 6],
      slab_floor_as_of: "2026-10-27", slab_grading_cost_usd: 22.4, slab_grading_days: 45, slab_selling_cost_usd: 41.3,
      slab_net_value_usd: 177.3, slab_play_profit_usd: 137.7, slab_play_multiple: 4.477,
    } as const;
    const cases: [Record<string, unknown>, string][] = [
      // A slab play, a floor or a kept row on a crack row.
      [{ ...CAPPED, ...slabFloor, slab_play_state: "play" }, "slab play"],
      [{ ...CAPPED, ...slabFloor }, "slab play"],
      [{ ...CAPPED, multiple: null, net_value_usd: -1, kept_for: "slab_play" }, "kept for"],
      // A ladder step, or a value the cap does not explain.
      [{ ...CAPPED, value_condition: "nm_lp" }, "crack value"],
      [{ ...CAPPED, value_usd: 128.96 }, "crack value"],
      [{ ...CAPPED, value_usd: 70 }, "crack value"],
      [{ ...UNDER, value_usd: 53.99 }, "crack value"],
      [{ ...CAPPED, value_usd: 130 }, "crack value"],
      // No cap, half a cap, or a cap no rule gives.
      [{ ...CAPPED, crack_cap_psa_grade: null, crack_cap_usd: null }, "crack row"],
      [{ ...CAPPED, crack_cap_psa_grade: null }, "crack cap"],
      [{ ...CAPPED, crack_cap_usd: null }, "crack cap"],
      [{ ...CAPPED, crack_cap_psa_grade: 10 }, "crack cap"],
      [{ ...CAPPED, crack_cap_psa_grade: 7 }, "crack cap"],
      [{ ...CAPPED, crack_cap_usd: 0, value_usd: 0 }, "crack cap"],
      // A pool of 180 days, or 30 days on the eBay rule.
      [{ ...CAPPED, value_window_days: 180 }, "crack window"],
      [{ ...CAPPED, value_window_days: 30 }, "value window"],
      // A holder, a withheld multiple or the PSA lane.
      [{ ...CAPPED, holder_hint: "psa_10", title_psa_grade: 10 }, "crack row"],
      [{ ...CAPPED, multiple: null, multiple_withheld_reason: "psa_thin_comps" }, "crack row"],
      [{ ...CAPPED, lane: "psa", value_condition: null, nm_value_usd: null, value_psa_grade: null }, "crack row"],
      // An unpriced crack row with a cap, even one screened at its cap, or one
      // valued from TCGplayer.
      [{ ...UNPRICED_CRACK, crack_cap_psa_grade: 9, crack_cap_usd: 71.25 }, "crack row"],
      [{ ...CAPPED_NEVER, crack_cap_psa_grade: 9, crack_cap_usd: 201.6 }, "crack row"],
      [{ ...UNPRICED_CRACK, value_basis: "crack_tcgplayer_market_v0" }, "value basis"],
      // A cap on a row that is not a crack row.
      [{ ...RAW, crack_cap_psa_grade: 9, crack_cap_usd: 150 }, "crack cap"],
      [{ ...UNPRICED, crack_cap_psa_grade: 9, crack_cap_usd: 150 }, "crack cap"],
      // The plain rule still holds off a crack basis: Near Mint on a card rated 3.
      [{ ...CAPPED, value_basis: "ebay_rule_v0", crack_cap_psa_grade: null, crack_cap_usd: null }, "raw value"],
    ];
    for (const [row, what] of cases) {
      expect(() => parseMercariLeads([row]), JSON.stringify(row)).toThrow(`Invalid Mercari lead ${what}`);
    }
  });
});
