"use client";

import { useEffect, useState } from "react";

import MercariLeadsView, {
  parseMercariLeads,
  type MercariLead,
  type MercariLeadFilters,
  type MercariLeadsPage,
} from "@/app/dashboard/MercariLeadsView";
import {
  LANGUAGE_LABELS,
  useLanguage,
  type Language,
} from "@/app/dashboard/LanguageContext";

// Other graders' slabs valued as if cracked and sold raw at Near Mint, capped
// at the card's Card Ladder PSA 9 price (backend 000721, tcg_tracker #3313).
// The titles, raw values, caps and reasons are the rows of the design's replay
// on the publisher v23 dry-run dump of 2026-12-17; none of its priced rows
// cleared the crack bars, so the two priced fixed-price rows carry a lower ask
// than the listing had, and the priced auction is illustrative. Catalog fields
// are illustrative, and images are left out so the fixture makes no outside
// request. A plain raw lead sits beside them for contrast.
const RATE = 0.0066;

function landed(jpy: number): number {
  return Math.round(jpy * RATE * 100) / 100;
}

const PLAIN: MercariLead = {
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
  source_created_at: "2026-12-16T22:00:00+00:00",
  first_seen_at: "2026-12-16T22:10:00+00:00",
  observed_at: "2026-12-17T03:10:00+00:00",
  listing_age_hours: 5.4,
  observed_age_hours: 0.4,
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
  image_url: null,
  match_tier: "identity",
  source_kind: "lead_scan",
  title_card_in_photo_scope: true,
  lane: "modern_raw",
  value_usd: 120,
  value_condition: "nm",
  nm_value_usd: 120,
  value_psa_grade: 0,
  value_basis: "ebay_rule_v0",
  value_as_of: "2026-12-14",
  value_sample_count: 12,
  value_window_days: 60,
  unpriced_reason: null,
  landed_ask_usd: landed(6000),
  selling_cost_usd: 26.01,
  net_value_usd: 93.99,
  multiple: 2.373,
  multiple_withheld_reason: null,
  other_listings: 0,
  photo_check_state: "unchecked",
  photo_check_priority: 2,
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
  current_card_uid: "c0000000-0000-4000-8000-000000000101",
  value_age_days: 3,
  value_refreshed_at: "2026-12-16T11:20:00+00:00",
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
  value_cross_check: "agree",
  cross_check_ebay_usd: 120,
  cross_check_ebay_sales: 12,
  cross_check_tcgplayer_usd: 110,
  cross_check_tcgplayer_sales: 8,
  crack_cap_psa_grade: null,
  crack_cap_usd: null,
  group: { rows: 1, listings: 1, askMin: 6000, askMax: 6000, memberIds: ["m12345678901"] },
};

// The replay's ARS9 Hiroshima Pikachu: raw Near Mint $128.96 from the eBay
// rule on 60 days, capped at its Card Ladder PSA 9 price of $71.25. The two
// sources disagree and the raw value is the lower.
const CAPPED: MercariLead = {
  ...PLAIN,
  external_item_id: "m42431435569",
  canonical_url: "https://jp.mercari.com/item/m42431435569",
  sanitized_title: "ARS9 プロモ　ひろしまピカチュウ",
  ask_jpy: 4500,
  landed_ask_usd: landed(4500),
  seller_condition_id: "3",
  regional_name: "ひろしまのピカチュウ",
  english_name: "Hiroshima's Pikachu",
  set_code: "SV-P",
  set_name: "Scarlet & Violet promos",
  card_number: null,
  match_tier: "set_name",
  value_basis: "crack_ebay_rule_v0",
  value_usd: 71.25,
  nm_value_usd: 128.96,
  value_sample_count: 9,
  selling_cost_usd: 18.35,
  net_value_usd: 52.9,
  multiple: 1.781,
  value_cross_check: "disagree",
  cross_check_ebay_usd: 128.96,
  cross_check_ebay_sales: 7,
  cross_check_tcgplayer_usd: 190,
  cross_check_tcgplayer_sales: 4,
  crack_cap_psa_grade: 9,
  crack_cap_usd: 71.25,
  current_card_uid: "c0000000-0000-4000-8000-000000000102",
  group: { rows: 1, listings: 1, askMin: 4500, askMax: 4500, memberIds: ["m42431435569"] },
};

// The replay's BGS9 Espeon ex SAR: raw Near Mint $54.00, under its PSA 9
// price of $58.99, here from TCGplayer.
const UNDER: MercariLead = {
  ...CAPPED,
  external_item_id: "m44256797483",
  canonical_url: "https://jp.mercari.com/item/m44256797483",
  sanitized_title: "BGS9　エーフィex SAR　テラスタルフェス　※ PSA ではありません",
  ask_jpy: 2400,
  landed_ask_usd: landed(2400),
  seller_condition_id: "1",
  regional_name: "エーフィex",
  english_name: "Espeon ex",
  set_code: "SV8a",
  set_name: "Terastal Festival ex",
  match_tier: "name_rarity",
  value_basis: "crack_tcgplayer_market_v0",
  value_usd: 54,
  nm_value_usd: 54,
  value_sample_count: 4,
  selling_cost_usd: 15.65,
  net_value_usd: 38.35,
  multiple: 2.421,
  value_cross_check: "not_checked",
  cross_check_ebay_usd: null,
  cross_check_ebay_sales: null,
  cross_check_tcgplayer_usd: 54,
  cross_check_tcgplayer_sales: null,
  crack_cap_psa_grade: 9,
  crack_cap_usd: 58.99,
  current_card_uid: "c0000000-0000-4000-8000-000000000103",
  group: { rows: 1, listings: 1, askMin: 2400, askMax: 2400, memberIds: ["m44256797483"] },
};

// An illustrative priced crack auction: raw Near Mint $195.87 capped at a
// PSA 9 price of $150.00, its maximum bid the highest that clears 1.15x and
// $20 of profit.
const AUCTION: MercariLead = {
  ...CAPPED,
  external_item_id: "m50000000001",
  canonical_url: "https://jp.mercari.com/item/m50000000001",
  sanitized_title: "ピカチュウex プロモ 132/M-P 【ARS10】",
  ask_jpy: 1500,
  landed_ask_usd: landed(1500),
  seller_condition_id: "2",
  regional_name: "ピカチュウex",
  english_name: "Pikachu ex",
  set_code: "M-P",
  set_name: "MEGA promos",
  card_number: "132/M-P",
  match_tier: "exact",
  value_usd: 150,
  nm_value_usd: 195.87,
  selling_cost_usd: 30.71,
  net_value_usd: 119.29,
  multiple: null,
  value_cross_check: "not_checked",
  cross_check_ebay_usd: 195.87,
  cross_check_ebay_sales: null,
  cross_check_tcgplayer_usd: null,
  cross_check_tcgplayer_sales: null,
  crack_cap_psa_grade: 9,
  crack_cap_usd: 150,
  photo_check_priority: null,
  listing_format: "auction",
  auction_bid_count: 3,
  auction_ends_at: "2026-12-17T12:00:00+00:00",
  auction_last_seen_at: "2026-12-17T03:10:00+00:00",
  auction_max_bid_jpy: 15043,
  auction_bid_within_max: true,
  current_card_uid: "c0000000-0000-4000-8000-000000000104",
  group: { rows: 1, listings: 1, askMin: 1500, askMax: 1500, memberIds: ["m50000000001"] },
};

// An unpriced crack row, as the publisher writes every one: no value, a
// 180-day window, no sale, the crack eBay basis and no cap columns. The
// replay's ARS10 Lillie's Clefairy ex rests on a 180-day pool, and at its raw
// value ($532.93) it would clear; but its card's Card Ladder PSA 9 price,
// $201.60, is under that, the rule can never value it above the cap, and at
// the cap it cannot clear, so it is screened at the cap (crack_capped_nm,
// dated as the cap's newest sale) and shows only with the screened rows.
const POOL: MercariLead = {
  ...PLAIN,
  external_item_id: "m93686431108",
  canonical_url: "https://jp.mercari.com/item/m93686431108",
  sanitized_title: "ARS10 リーリエのピッピex MEGA スタートデッキ100",
  ask_jpy: 46600,
  landed_ask_usd: landed(46600),
  regional_name: "リーリエのピッピex",
  english_name: "Lillie's Clefairy ex",
  set_code: "MC",
  set_name: "MEGA start deck 100",
  card_number: null,
  match_tier: "set_name",
  lane: "unpriced",
  value_basis: "crack_ebay_rule_v0",
  value_usd: null,
  value_condition: null,
  nm_value_usd: null,
  value_psa_grade: null,
  value_as_of: null,
  value_age_days: null,
  value_sample_count: 0,
  value_window_days: 180,
  unpriced_reason: "crack_no_raw_pool_60d",
  selling_cost_usd: null,
  net_value_usd: null,
  multiple: null,
  photo_check_priority: null,
  value_cross_check: null,
  cross_check_ebay_usd: null,
  cross_check_ebay_sales: null,
  cross_check_tcgplayer_usd: null,
  cross_check_tcgplayer_sales: null,
  screen_result: "never_clears",
  screen_evidence_usd: 201.6,
  screen_evidence_source: "crack_capped_nm",
  screen_evidence_as_of: "2026-12-02",
  current_card_uid: "c0000000-0000-4000-8000-000000000105",
  group: { rows: 1, listings: 1, askMin: 46600, askMax: 46600, memberIds: ["m93686431108"] },
};

// An illustrative unpriced crack row on a 180-day pool whose card has no Card
// Ladder price under its raw value, so it is screened at the raw value itself
// (crack_raw_nm) and, at this ask, would clear. The replay had no such row
// shown by default; its raw-screened rows all failed the bars.
const RAW_MAY: MercariLead = {
  ...POOL,
  external_item_id: "m50000000003",
  canonical_url: "https://jp.mercari.com/item/m50000000003",
  sanitized_title: "【ARS10】ミュウex SAR 151",
  ask_jpy: 7000,
  landed_ask_usd: landed(7000),
  regional_name: "ミュウex",
  english_name: "Mew ex",
  set_code: "SV2a",
  set_name: "Pokemon Card 151",
  card_number: "205/165",
  match_tier: "identity",
  screen_result: "may_clear",
  screen_evidence_usd: 120,
  screen_evidence_source: "crack_raw_nm",
  screen_evidence_as_of: "2026-12-09",
  current_card_uid: "c0000000-0000-4000-8000-000000000109",
  group: { rows: 1, listings: 1, askMin: 7000, askMax: 7000, memberIds: ["m50000000003"] },
};

// The replay's ARS10 Zoroark GX: the eBay rule gives it no raw value, so it
// keeps that reason and the ordinary screen, now badged.
const THIN: MercariLead = {
  ...POOL,
  external_item_id: "m96037387495",
  canonical_url: "https://jp.mercari.com/item/m96037387495",
  sanitized_title: "ARS10 ゾロアークGX SSR",
  ask_jpy: 4800,
  landed_ask_usd: landed(4800),
  seller_condition_id: "1",
  regional_name: "ゾロアークGX",
  english_name: "Zoroark GX",
  set_code: "SM8b",
  set_name: "GX Ultra Shiny",
  unpriced_reason: "thin_raw_comps_180d",
  value_sample_count: 2,
  other_listings: 1,
  screen_result: "may_clear",
  screen_evidence_usd: 41,
  screen_evidence_source: "sold:ebay",
  screen_evidence_as_of: "2026-11-30",
  current_card_uid: "c0000000-0000-4000-8000-000000000106",
  group: { rows: 1, listings: 2, askMin: 4800, askMax: 4800, memberIds: ["m96037387495"] },
};

// A crack row with no raw value, screened as any unpriced row at 2x its best
// price on file but against the crack bars: 2x $25.00 would clear the feed's
// 1.0x and $10 at this ask, not 1.15x and $20, so it shows only with the
// screened rows, and its note names the crack bars. Its card is illustrative.
const NO_RAW_SCREENED: MercariLead = {
  ...POOL,
  external_item_id: "m50000000002",
  canonical_url: "https://jp.mercari.com/item/m50000000002",
  sanitized_title: "【ARS10】ニンフィアex SAR テラスタルフェス",
  ask_jpy: 3200,
  landed_ask_usd: landed(3200),
  regional_name: "ニンフィアex",
  english_name: "Sylveon ex",
  set_code: "SV8a",
  set_name: "Terastal Festival ex",
  unpriced_reason: "no_raw_comps_180d",
  screen_result: "never_clears",
  screen_evidence_usd: 25,
  screen_evidence_source: "tcgplayer",
  screen_evidence_as_of: "2026-12-08",
  current_card_uid: "c0000000-0000-4000-8000-000000000108",
  group: { rows: 1, listings: 1, askMin: 3200, askMax: 3200, memberIds: ["m50000000002"] },
};

// The replay's two unpriced crack auctions: a Pikachu ex promo titled only
// "ARS鑑定", raw $195.87, screened at its Card Ladder PSA 9 price of $96
// (crack_capped_nm), at which it still clears at this bid; and an ARS10
// Gengar with no Card Ladder PSA 8 or 9 price, which cannot clear the crack
// bars even at its raw value (crack_raw_nm) and shows only with the screened
// rows.
const UNREAD_AUCTION: MercariLead = {
  ...POOL,
  external_item_id: "m82971778821",
  canonical_url: "https://jp.mercari.com/item/m82971778821",
  sanitized_title: "ピカチュウex プロモ 132/M-P ARS鑑定",
  ask_jpy: 1500,
  landed_ask_usd: landed(1500),
  regional_name: "ピカチュウex",
  english_name: "Pikachu ex",
  set_code: "M-P",
  set_name: "MEGA promos",
  card_number: "132/M-P",
  match_tier: "exact",
  unpriced_reason: "crack_grade_unread",
  screen_result: "may_clear",
  screen_evidence_usd: 96,
  screen_evidence_source: "crack_capped_nm",
  screen_evidence_as_of: "2026-12-13",
  listing_format: "auction",
  auction_bid_count: 5,
  auction_ends_at: "2026-12-17T14:30:00+00:00",
  auction_last_seen_at: "2026-12-17T03:10:00+00:00",
  current_card_uid: "c0000000-0000-4000-8000-000000000104",
  group: { rows: 1, listings: 1, askMin: 1500, askMax: 1500, memberIds: ["m82971778821"] },
};

const NO_CAP_AUCTION: MercariLead = {
  ...UNREAD_AUCTION,
  external_item_id: "m62614818733",
  canonical_url: "https://jp.mercari.com/item/m62614818733",
  sanitized_title: "【オークション】【ARS10】ゲンガー 30th 拡張パック",
  ask_jpy: 900,
  landed_ask_usd: landed(900),
  regional_name: "ゲンガー",
  english_name: "Gengar",
  set_code: "M30",
  set_name: "30th Celebration",
  card_number: null,
  match_tier: "set_name",
  unpriced_reason: "crack_no_psa_cap",
  screen_result: "never_clears",
  screen_evidence_usd: 32.96,
  screen_evidence_source: "crack_raw_nm",
  screen_evidence_as_of: "2026-12-09",
  auction_bid_count: 1,
  auction_ends_at: "2026-12-18T11:00:00+00:00",
  current_card_uid: "c0000000-0000-4000-8000-000000000107",
  group: { rows: 1, listings: 1, askMin: 900, askMax: 900, memberIds: ["m62614818733"] },
};

async function loader(filters: MercariLeadFilters): Promise<MercariLeadsPage> {
  const leads = filters.format === "auction"
    ? filters.lane === "unpriced"
      ? [UNREAD_AUCTION, ...(filters.includeScreened ? [NO_CAP_AUCTION] : [])]
      : filters.lane === "modern_raw" ? [AUCTION] : []
    : filters.lane === "unpriced"
      ? [RAW_MAY, THIN, ...(filters.includeScreened ? [POOL, NO_RAW_SCREENED] : [])]
      : filters.lane === "modern_raw" ? [CAPPED, UNDER, PLAIN] : [];
  // Every row goes through the tab's own parser first, so the fixture can
  // only show a shape the parser accepts; one it refuses fails the page.
  parseMercariLeads(leads);
  return { leads, nextCursor: null };
}

async function groupLoader(): Promise<MercariLead[]> {
  return [];
}

async function actor(): Promise<void> {}

export function MercariCrackPlaysFixture() {
  const { language, setLanguage } = useLanguage();
  // The dashboard mounts the leads tab on the client only, and the tab reads
  // its lane and format from the URL as it mounts, so the fixture does the
  // same rather than server-render a lane the client then replaces.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <main className="mx-auto min-h-screen w-full max-w-7xl p-4 sm:p-8" data-testid="mercari-crack-plays-fixture">
      <header className="mb-6 flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-muted-foreground text-xs font-medium uppercase tracking-wide">Controlled browser fixture</p>
          <h1 className="break-words text-2xl font-semibold sm:text-3xl">Mercari other graders&apos; slabs</h1>
        </div>
        <select
          aria-label="Language"
          className="min-h-11 rounded-md border bg-background px-3 text-sm sm:min-h-0 sm:py-1"
          value={language}
          onChange={(event) => setLanguage(event.target.value as Language)}
        >
          {(Object.keys(LANGUAGE_LABELS) as Language[]).map((code) => (
            <option key={code} value={code}>{LANGUAGE_LABELS[code]}</option>
          ))}
        </select>
      </header>
      {mounted && <MercariLeadsView loader={loader} actor={actor} groupLoader={groupLoader} />}
    </main>
  );
}
