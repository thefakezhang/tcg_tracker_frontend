"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Camera, Clock, EyeOff, ExternalLink, Gavel, Info, LoaderCircle, RefreshCw } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate } from "@/lib/dates";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { formatJpy, formatUsd } from "@/lib/money";
import { pokemonVariantLabel } from "@/lib/pokemon-variant";
import {
  DEFAULT_MERCARI_FORMAT,
  DEFAULT_MERCARI_LANE,
  DEFAULT_MERCARI_SORT,
  MERCARI_FORMAT_PARAM,
  MERCARI_LANE_PARAM,
  MERCARI_FEED_LANES,
  MERCARI_LEAD_FORMATS,
  MERCARI_LEAD_LANES,
  MERCARI_SORT_PARAM,
  parseMercariFormatParam,
  parseMercariLaneParam,
  parseMercariSortParam,
  readUrlParam,
  writeUrlParam,
  type MercariFeedLane,
  type MercariLeadFormat,
  type MercariLeadLane,
  type MercariLeadSort,
} from "./url-params";
import { classifyQueryError } from "./use-query";

export type { MercariFeedLane, MercariLeadFormat, MercariLeadLane, MercariLeadSort } from "./url-params";
// The seller's own condition, as Mercari numbers it: 1 is new and unused, 6
// poor overall.
export type MercariSellerConditionID = "1" | "2" | "3" | "4" | "5" | "6";
export type MercariPhotoState = "unchecked" | "confirmed" | "conflict" | "inconclusive" | "rejected";
export type MercariLeadAction = "dismissed" | "photo_check_requested";
export type MercariSourceStatus = "ON_SALE" | "TRADING" | "SOLD_OUT" | "UNKNOWN";
// Why a priced row carries no multiple: only ever a PSA row's (backend 000689,
// #2916, dropped publisher v18's seller_condition_3_6).
export type MercariWithheldReason = "psa_grade_unread" | "psa_thin_comps";
// How a raw row is valued (backend 000681, #2905): Near Mint for a card the
// seller rates 1-2, and for 3-6 a step of a condition ladder below its Near
// Mint value, in every era. Backend 000689 (#2916) dropped publisher v18's
// damaged_p25, so nothing else parses.
export type MercariLadderStep = "nm_lp" | "lp" | "mp" | "damaged";
export type MercariValueCondition = "nm" | MercariLadderStep;
// Where a lead comes from: the fresh lead scan, or the cold crawl, whose rows
// were retired on 2026-11-02 (backend 000620).
export type MercariLeadSourceKind = "cold_crawl" | "lead_scan";
// The band of a fresh lead waiting for its photo check (backend 000623): 1 the
// operator asked, 2 a lead with a multiple (queued by profit), 3 a PSA lead
// without one.
export type MercariPhotoCheckPriority = 1 | 2 | 3;
// The never-a-deal screen of an unpriced row (backend 000638, #2517): even at
// screen_multiplier times its highest price on file it could not clear the
// bars, it could, or nothing prices it.
export type MercariScreenResult = "never_clears" | "may_clear" | "no_evidence";
// A raw lead whose card's Card Ladder PSA 1-6 floor clears its ask after
// grading (backend 000646, #2707): a play when the card is trusted (the photo
// check confirmed it, or the title gave its printed number), unverified when
// only a set and name named it.
export type MercariSlabPlayState = "play" | "unverified";
// Why a row that misses the raw bars was published (backend 000648, #2710).
export type MercariKeptFor = "slab_play";
// The source cross-check of a raw lead's card (backend 000718, #3284): eBay
// and TCGplayer both have good data (5 Japanese-title eBay sales and 3 Near
// Mint TCGplayer copies sold in 90 days) and their values are within 35% of
// each other ("agree"), or further apart, so the lead is priced on the lower
// ("disagree"); or not both have good data ("not_checked").
export type MercariCrossCheck = "agree" | "disagree" | "not_checked";

// The group a feed row stands for (backend mercari_lead_groups, 000638): the
// visible copies of one card at one holder or grade, this row the best under
// the sort and first among memberIds.
export type MercariLeadGroup = {
  rows: number;
  // Every listing the group stands for, counting the ones each unpriced row
  // represents (other_listings).
  listings: number;
  askMin: number;
  askMax: number;
  memberIds: string[];
};

// One row of the backend view mercari_leads_v (migrations 000616, 000617 and 000623),
// restricted to the columns the feed shows. The parser below holds every row
// to the lane rules the table's CHECKs enforce, so a row that breaks one fails
// closed instead of rendering a value it should not carry.
export type MercariLead = {
  external_item_id: string;
  source_item_type: "mercari" | "beyond";
  canonical_url: string;
  sanitized_title: string;
  ask_jpy: number;
  shipping_payer: "seller" | "buyer" | "unknown";
  buyer_pays_shipping: boolean;
  shipping_added_jpy: number;
  seller_condition_id: MercariSellerConditionID;
  source_status: MercariSourceStatus;
  source_created_at: string | null;
  first_seen_at: string;
  observed_at: string;
  listing_age_hours: number;
  observed_age_hours: number;
  // "holder_unknown", "psa_unknown", or "psa_<grade>".
  holder_hint: string;
  title_psa_grade: number | null;
  card_resolution: "uid" | "identity" | "unresolved";
  regional_name: string;
  english_name: string | null;
  set_code: string;
  set_name: string | null;
  // ISO date from pokemon_sets; null when the card has no catalog set row.
  set_release_date?: string | null;
  card_number: string | null;
  misc_info: string | null;
  // The typed variant axes, so a first edition or a mirror shows on the label.
  edition: string | null;
  foil_treatment: string | null;
  image_url: string | null;
  // The shared matcher tier that read the card from the title.
  match_tier: string;
  source_kind: MercariLeadSourceKind;
  // Whether a photo check can compare this listing with the title's card; when
  // it cannot, no photo result can confirm the lead. On a lead_scan row it is
  // false only when the title's card has no reference image; on a cold_crawl
  // row it means the recognition frontier did not include the title's card.
  title_card_in_photo_scope: boolean;
  lane: MercariLeadLane;
  value_usd: number | null;
  value_condition: MercariValueCondition | null;
  nm_value_usd: number | null;
  value_psa_grade: number | null;
  value_basis: string;
  value_as_of: string | null;
  value_sample_count: number;
  value_window_days: number | null;
  unpriced_reason: string | null;
  landed_ask_usd: number;
  selling_cost_usd: number | null;
  net_value_usd: number | null;
  multiple: number | null;
  multiple_withheld_reason: MercariWithheldReason | null;
  other_listings: number;
  photo_check_state: MercariPhotoState;
  // Set only on an unchecked lead_scan row whose title card a check can see.
  photo_check_priority: MercariPhotoCheckPriority | null;
  photo_source_card_uid: string | null;
  photo_card_uid: string | null;
  photo_regional_name: string | null;
  photo_english_name: string | null;
  photo_set_code: string | null;
  photo_card_number: string | null;
  photo_image_url: string | null;
  photo_psa_grade: number | null;
  photo_checked_at: string | null;
  latest_lead_action: MercariLeadAction | null;
  latest_lead_action_reason: string | null;
  latest_lead_action_at: string | null;
  dismissed: boolean;
  photo_check_requested: boolean;
  // The row's publication ran while photo checks were paused on the
  // acquisition host (backend 000634, #2437): nothing is queued, and a request
  // waits until checks resume.
  photo_checks_paused: boolean;
  // How the lead sells (backend 000633, #2436). An auction's ask_jpy is its
  // current bid and it never carries a multiple; its bid count and stated end
  // come from the newest lead scan that marked it as an auction
  // (auction_last_seen_at), and are null when that scan did not read them.
  // auction_max_bid_jpy is the highest bid that still clears 1.0x and $10 of
  // profit, on a priced auction only.
  listing_format: MercariLeadFormat;
  auction_bid_count: number | null;
  auction_ends_at: string | null;
  auction_last_seen_at: string | null;
  auction_max_bid_jpy: number | null;
  auction_bid_within_max: boolean | null;
  auction_ended: boolean;
  // A lighter feed (backend 000638, #2517). The card a group is keyed on; how
  // many days old the value's newest sale is, and when the values were
  // computed (the daily refresh); and an unpriced row's screen with the
  // evidence it weighed, at the latest publication's multiplier.
  current_card_uid: string;
  value_age_days: number | null;
  value_refreshed_at: string | null;
  screen_result: MercariScreenResult | null;
  screen_evidence_usd: number | null;
  screen_evidence_source: string | null;
  screen_evidence_as_of: string | null;
  screen_multiplier: number | null;
  // The slab play (backend 000646, #2707), on a raw fixed-price row whose
  // card holds at least five Card Ladder PSA 1-6 sales in 365 days: their
  // lower quartile (the floor), median, count, grades and newest date; the
  // eBay selling cost of a slab at the floor and the grading cost and days;
  // the net (floor less both), the profit over the landed ask, the net over
  // the landed ask when that profit is positive, and the state. Every field
  // is null on a row with no floor; the net and what follows from it are
  // null when no grading cost is set.
  slab_floor_usd: number | null;
  slab_floor_median_usd: number | null;
  slab_floor_sales: number | null;
  slab_floor_grades: number[] | null;
  slab_floor_as_of: string | null;
  slab_grading_cost_usd: number | null;
  slab_grading_days: number | null;
  slab_selling_cost_usd: number | null;
  slab_net_value_usd: number | null;
  slab_play_profit_usd: number | null;
  slab_play_multiple: number | null;
  slab_play_state: MercariSlabPlayState | null;
  // "slab_play" on a raw fixed-price row the publisher kept below the raw bars
  // only for its slab play (backend 000648); only the slab_play lane shows it.
  kept_for: MercariKeptFor | null;
  // The PSA service level the play is graded at (the cheapest whose max
  // insured value covers the floor) and its turnaround in business days
  // (backend 000653, #2755); all null when the publication records no PSA
  // schedule (publisher v14 and before, graded at the flat yen) or no level
  // covers the floor.
  slab_grading_service_level: string | null;
  slab_grading_business_days_min: number | null;
  slab_grading_business_days_max: number | null;
  // When a status re-check last read the listing still on sale, newer than
  // observed_at (backend 000658, #2774); null when none has since.
  on_sale_confirmed_at: string | null;
  // The source cross-check (backend 000718, #3284): its outcome, each
  // source's Near Mint value of the card (null for a source that does not
  // price it), and the two 90-day sales counts (null when only one source
  // prices the card). All null off a priced raw row and on a row a publisher
  // before v24 wrote.
  value_cross_check: MercariCrossCheck | null;
  cross_check_ebay_usd: number | null;
  cross_check_ebay_sales: number | null;
  cross_check_tcgplayer_usd: number | null;
  cross_check_tcgplayer_sales: number | null;
  // The crack check of another grader's slab (backend 000721, #3313): the
  // Card Ladder PSA grade (9, else 8) and its price that cap a priced crack
  // row's raw Near Mint value. Both are set on every priced crack row and
  // null on every other row; the view returns them only on a crack basis.
  crack_cap_psa_grade: number | null;
  crack_cap_usd: number | null;
  // The group a feed row stands for; null on a group member read in full.
  group: MercariLeadGroup | null;
};

export type MercariLeadFilters = {
  lane: MercariFeedLane;
  format: MercariLeadFormat;
  sort: MercariLeadSort;
  // "" is every photo state except rejected.
  photo: "" | MercariPhotoState;
  includeDismissed: boolean;
  includeUnavailable: boolean;
  // Hidden by default since backend 000638 (#2517).
  includeEvidence: boolean;
  includeScreened: boolean;
  includeShops: boolean;
  // The seller conditions to show (#2708); empty is all six.
  conditions: MercariSellerConditionID[];
  // Slab plays whose card only a set and name named; the slab lane only.
  includeUnverified: boolean;
};

export type MercariLeadCursor = {
  after: string | null;
  after_key: string;
  // The second key of the auctions' "ending" sort: the last row's first sighting.
  after_seen?: string;
  // The first key of the "condition" sort: the last row's seller condition.
  after_condition?: string;
};

export type MercariLeadsPage = {
  leads: MercariLead[];
  nextCursor: MercariLeadCursor | null;
};

export type MercariLeadsLoader = (
  filters: MercariLeadFilters,
  cursor: MercariLeadCursor | null,
) => Promise<MercariLeadsPage>;

// Reads a group's other members in full, in the order given.
export type MercariLeadGroupLoader = (
  lane: MercariFeedLane,
  ids: readonly string[],
) => Promise<MercariLead[]>;

export type MercariLeadActor = (
  externalItemId: string,
  action: MercariLeadAction,
  reason: string,
) => Promise<void>;

export const DEFAULT_LEAD_FILTERS: MercariLeadFilters = {
  lane: DEFAULT_MERCARI_LANE,
  format: DEFAULT_MERCARI_FORMAT,
  sort: DEFAULT_MERCARI_SORT,
  photo: "",
  includeDismissed: false,
  includeUnavailable: false,
  includeEvidence: false,
  includeScreened: false,
  includeShops: false,
  conditions: [],
  includeUnverified: false,
};

export const SELLER_CONDITION_IDS: readonly MercariSellerConditionID[] = ["1", "2", "3", "4", "5", "6"];

export const SELLER_CONDITION_KEYS: Record<MercariSellerConditionID, TranslationKey> = {
  "1": "mercari.sellerCondition.1",
  "2": "mercari.sellerCondition.2",
  "3": "mercari.sellerCondition.3",
  "4": "mercari.sellerCondition.4",
  "5": "mercari.sellerCondition.5",
  "6": "mercari.sellerCondition.6",
};

export const PHOTO_STATES: readonly MercariPhotoState[] = ["unchecked", "confirmed", "conflict", "inconclusive", "rejected"];

const PAGE_SIZE = 50;

export class MercariLeadsRequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "MercariLeadsRequestError";
    this.status = status;
  }
}

const SAFE_ITEM_ID = /^(m[0-9]{9,11}|[A-Za-z0-9]{20,32})$/;
const HOLDER_HINT = /^(holder_unknown|psa_unknown|psa_(10|[1-9]))$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const SELLER_CONDITIONS = new Set(["1", "2", "3", "4", "5", "6"]);
const SOURCE_STATUSES = new Set(["ON_SALE", "TRADING", "SOLD_OUT", "UNKNOWN"]);
const SHIPPING_PAYERS = new Set(["seller", "buyer", "unknown"]);
const RESOLUTIONS = new Set(["uid", "identity", "unresolved"]);
const WITHHELD_REASONS = new Set(["psa_grade_unread", "psa_thin_comps"]);
const VALUE_CONDITIONS = new Set(["nm", "nm_lp", "lp", "mp", "damaged"]);
// The raw lanes, one per era of the card's set (backend 000681, #2905).
const RAW_LANES: ReadonlySet<MercariLeadLane> = new Set(["modern_raw", "mid_raw", "vintage_raw"]);
const CROSS_CHECKS: ReadonlySet<string> = new Set(["agree", "disagree", "not_checked"]);
// A listing whose title names another grader's slab (ARS, BGS, CGC and
// others) is valued as if cracked out and sold raw at Near Mint, capped at the
// card's Card Ladder PSA 9 price, else PSA 8 (backend 000721, #3313). Its
// value basis marks it, priced or unpriced, and names the raw value's source.
export const CRACK_VALUE_BASES: ReadonlySet<string> = new Set(["crack_ebay_rule_v0", "crack_tcgplayer_market_v0"]);
// The bases valued from TCGplayer, whose window can be 30 days.
const TCGPLAYER_BASES: ReadonlySet<string> = new Set(["tcgplayer_market_v0", "crack_tcgplayer_market_v0"]);
// The grades whose Card Ladder price can cap a crack row: 9, else 8, never 10.
const CRACK_CAP_GRADES: ReadonlySet<number> = new Set([8, 9]);
// The screen evidence of an unpriced crack row with a raw value is the most
// the crack rule could ever value it at, min(raw, cap): the raw Near Mint
// value itself (crack_raw_nm), or, when the card's Card Ladder PSA 9 (else
// PSA 8) price is under it, that price (crack_capped_nm). An unpriced row
// carries no cap columns, so the note names no cap grade.
export const CRACK_SCREEN_SOURCE = "crack_raw_nm";
export const CRACK_CAPPED_SCREEN_SOURCE = "crack_capped_nm";

export function isCrackLead(lead: Pick<MercariLead, "value_basis">): boolean {
  return CRACK_VALUE_BASES.has(lead.value_basis);
}

// Dollars to whole cents, so two numeric(12,2) values compare exactly.
function cents(usd: number): number {
  return Math.round(usd * 100);
}
// The ladder step a seller condition of 3 to 6 is valued at, and its share of
// the Near Mint value: TCGplayer's played-condition sales against Near Mint on
// Japanese cards over $20 (operator, 2026-11-25). The backend names the step
// on the row; the share is shown, never recomputed.
export const LADDER_STEP_BY_CONDITION: Readonly<Record<"3" | "4" | "5" | "6", MercariLadderStep>> = {
  "3": "nm_lp",
  "4": "lp",
  "5": "mp",
  "6": "damaged",
};
export const LADDER_SHARE: Readonly<Record<MercariLadderStep, string>> = {
  nm_lp: "0.875",
  lp: "0.75",
  mp: "0.54",
  damaged: "0.30",
};

export function isLadderStep(condition: MercariValueCondition | null): condition is MercariLadderStep {
  return condition === "nm_lp" || condition === "lp" || condition === "mp" || condition === "damaged";
}
const SOURCE_KINDS = new Set(["cold_crawl", "lead_scan"]);
const SCREEN_RESULTS = new Set(["never_clears", "may_clear", "no_evidence"]);
const SLAB_PLAY_STATES = new Set(["play", "unverified"]);
// The most group members one expansion reads, best first.
export const GROUP_EXPANSION_LIMIT = 50;
const LISTING_FORMATS = new Set<string>(MERCARI_LEAD_FORMATS);

function invalid(what: string, index: number): Error {
  return new Error(`Invalid Mercari lead ${what}: ${index}`);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Invalid Mercari lead field: ${field}`);
  }
  return value;
}

// How old the card's set is, so a lead from a brand-new set carries a warning.
// Measured on our own TCGplayer sales (Oct-Nov 2026): cards from sets a few
// weeks old fell 43-54% in the five weeks after we bought them, sets 3-12
// months old fell 21-36%, and sets from 2022-2024 held within 15%. This is a
// heads-up for the operator, not a price adjustment.
export type SetAge = { released: Date; weeks: number; months: number; tier: "new" | "recent" | null };

export function setAge(release: string | null | undefined, now: Date = new Date()): SetAge | null {
  if (!release || !/^\d{4}-\d{2}-\d{2}$/.test(release)) return null;
  const released = new Date(`${release}T00:00:00Z`);
  if (Number.isNaN(released.getTime())) return null;
  const days = Math.max(0, Math.floor((now.getTime() - released.getTime()) / 86_400_000));
  const weeks = Math.floor(days / 7);
  const months = Math.floor(days / 30.44);
  const tier = days < 91 ? "new" : days < 365 ? "recent" : null;
  return { released, weeks, months, tier };
}

function optionalString(value: unknown, field: string): string | null {
  if (value == null) return null;
  if (typeof value !== "string") throw new Error(`Invalid Mercari lead field: ${field}`);
  return value;
}

// PostgREST serializes bigint and numeric as JSON numbers, but a numeric can
// arrive as a string through some clients; accept both and refuse anything else.
function optionalNumber(value: unknown, field: string): number | null {
  if (value == null) return null;
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(parsed)) throw new Error(`Invalid Mercari lead number: ${field}`);
  return parsed;
}

function requiredNumber(value: unknown, field: string): number {
  const parsed = optionalNumber(value, field);
  if (parsed === null) throw new Error(`Invalid Mercari lead number: ${field}`);
  return parsed;
}

function optionalInteger(value: unknown, field: string): number | null {
  const parsed = optionalNumber(value, field);
  if (parsed !== null && !Number.isInteger(parsed)) throw new Error(`Invalid Mercari lead number: ${field}`);
  return parsed;
}

function requiredInteger(value: unknown, field: string): number {
  const parsed = optionalInteger(value, field);
  if (parsed === null) throw new Error(`Invalid Mercari lead number: ${field}`);
  return parsed;
}

function requiredBoolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw new Error(`Invalid Mercari lead field: ${field}`);
  return value;
}

function requiredTimestamp(value: unknown, field: string): string {
  const parsed = requiredString(value, field);
  if (Number.isNaN(Date.parse(parsed))) throw new Error(`Invalid Mercari lead timestamp: ${field}`);
  return parsed;
}

function optionalTimestamp(value: unknown, field: string): string | null {
  if (value == null) return null;
  return requiredTimestamp(value, field);
}

function imageURL(value: unknown, field: string): string | null {
  if (value == null) return null;
  const parsed = requiredString(value, field);
  let url: URL;
  try {
    url = new URL(parsed, "http://fixture.local");
  } catch {
    throw new Error(`Invalid Mercari lead URL: ${field}`);
  }
  if (!["http:", "https:", "data:"].includes(url.protocol)) {
    throw new Error(`Invalid Mercari lead URL scheme: ${field}`);
  }
  return parsed;
}

// The grades a floor's sales were at: distinct PSA grades 1 to 6, ascending.
function slabGrades(value: unknown, index: number): number[] | null {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value) || value.length === 0
    || value.some((grade, at) => !Number.isInteger(grade) || grade < 1 || grade > 6 || (at > 0 && grade <= value[at - 1]))) {
    throw invalid("slab grades", index);
  }
  return value as number[];
}

function oneOf<T extends string>(values: Set<string>, value: unknown, what: string, index: number): T {
  if (typeof value !== "string" || !values.has(value)) throw invalid(what, index);
  return value as T;
}

export function parseMercariLeads(value: unknown): MercariLead[] {
  if (!Array.isArray(value)) throw new Error("Invalid Mercari leads response");
  return value.map((raw, index) => {
    if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
      throw invalid("row", index);
    }
    const row = raw as Record<string, unknown>;
    const externalItemId = requiredString(row.external_item_id, "external_item_id");
    if (!SAFE_ITEM_ID.test(externalItemId)) throw invalid("id", index);
    const sourceItemType = oneOf<"mercari" | "beyond">(new Set(["mercari", "beyond"]), row.source_item_type, "source", index);
    // The table CHECKs that the URL is exactly the listing's own page.
    const canonicalURL = requiredString(row.canonical_url, "canonical_url");
    const expectedURL = sourceItemType === "mercari"
      ? `https://jp.mercari.com/item/${externalItemId}`
      : `https://jp.mercari.com/shops/product/${externalItemId}`;
    if (canonicalURL !== expectedURL) throw invalid("URL", index);

    const lane = oneOf<MercariLeadLane>(new Set(MERCARI_LEAD_LANES), row.lane, "lane", index);
    const holderHint = requiredString(row.holder_hint, "holder_hint");
    if (!HOLDER_HINT.test(holderHint)) throw invalid("holder", index);
    const titleGrade = optionalInteger(row.title_psa_grade, "title_psa_grade");
    const hintGrade = holderHint.startsWith("psa_") && holderHint !== "psa_unknown" ? Number(holderHint.slice(4)) : null;
    if (titleGrade !== hintGrade) throw invalid("grade", index);

    const valueUsd = optionalNumber(row.value_usd, "value_usd");
    const valueGrade = optionalInteger(row.value_psa_grade, "value_psa_grade");
    const netValue = optionalNumber(row.net_value_usd, "net_value_usd");
    const multiple = optionalNumber(row.multiple, "multiple");
    const withheld = optionalString(row.multiple_withheld_reason, "multiple_withheld_reason");
    if (withheld !== null && !WITHHELD_REASONS.has(withheld)) throw invalid("withheld reason", index);
    const valueCondition = optionalString(row.value_condition, "value_condition");
    if (valueCondition !== null && !VALUE_CONDITIONS.has(valueCondition)) throw invalid("value condition", index);
    const nmValue = optionalNumber(row.nm_value_usd, "nm_value_usd");
    const unpricedReason = optionalString(row.unpriced_reason, "unpriced_reason");
    const sellerCondition = oneOf<MercariSellerConditionID>(SELLER_CONDITIONS, row.seller_condition_id, "seller condition", index);
    const ratedThreeToSix = sellerCondition !== "1" && sellerCondition !== "2";
    const valueBasis = requiredString(row.value_basis, "value_basis");

    // Another grader's slab (backend 000721, #3313), as its CHECKs hold it:
    // the cap is both columns or neither, a PSA 9 or 8 price above zero, and
    // the view returns it only on a crack basis; a crack row names no holder,
    // withholds no multiple, and is priced on a raw lane with its cap or
    // unpriced without one.
    const crack = CRACK_VALUE_BASES.has(valueBasis);
    const capGrade = optionalInteger(row.crack_cap_psa_grade, "crack_cap_psa_grade");
    const capUsd = optionalNumber(row.crack_cap_usd, "crack_cap_usd");
    if ((capGrade === null) !== (capUsd === null)
      || (capGrade !== null && (!CRACK_CAP_GRADES.has(capGrade) || capUsd === null || capUsd <= 0))
      || (!crack && capGrade !== null)) {
      throw invalid("crack cap", index);
    }
    if (crack && (holderHint !== "holder_unknown" || withheld !== null
      || (lane !== "unpriced" && !RAW_LANES.has(lane))
      || (lane === "unpriced") !== (capGrade === null))) {
      throw invalid("crack row", index);
    }

    // The value rules. A raw lane carries a raw value; a PSA lane carries a
    // value at exactly the title's grade, or none when the grade is unread; an
    // unpriced row carries none. Anything else would put a raw value on a slab
    // or a neighbouring grade's value on this one, so it never renders.
    if (RAW_LANES.has(lane)) {
      if (holderHint !== "holder_unknown" || valueUsd === null || valueGrade !== 0
        || valueCondition === null || nmValue === null
        || (valueCondition !== "nm" && valueUsd > nmValue)) {
        throw invalid("raw value", index);
      }
      if (crack) {
        // A cracked slab is sold as a raw Near Mint card whatever the seller
        // rates the slab, at its raw Near Mint value capped at its PSA price.
        if (valueCondition !== "nm" || capUsd === null || cents(valueUsd) !== cents(Math.min(nmValue, capUsd))) {
          throw invalid("crack value", index);
        }
      } else {
        if (valueCondition === "nm" && nmValue !== valueUsd) throw invalid("raw value", index);
        // The seller's condition, as the operator set it on 2026-11-25
        // (#2905): a card rated 1-2 is valued Near Mint, and one rated 3-6 at
        // its step of the ladder, each with a multiple, in every era.
        const allowed = withheld === null && valueCondition === (!ratedThreeToSix
          ? "nm"
          : LADDER_STEP_BY_CONDITION[sellerCondition as "3" | "4" | "5" | "6"]);
        if (!allowed) throw invalid("seller condition", index);
      }
    } else if (lane === "psa") {
      if (valueCondition !== null || nmValue !== null) throw invalid("PSA value", index);
      if (holderHint === "psa_unknown") {
        if (valueUsd !== null || valueGrade !== null || multiple !== null || withheld !== "psa_grade_unread") {
          throw invalid("PSA value", index);
        }
      } else if (titleGrade === null || valueUsd === null || valueGrade !== titleGrade
        || (withheld !== null && withheld !== "psa_thin_comps")) {
        // A PSA value on fewer than three exact-grade sales is shown as
        // evidence (psa_thin_comps); it is still that grade's value.
        throw invalid("PSA value", index);
      }
    } else if (valueUsd !== null || valueGrade !== null || multiple !== null || withheld !== null
      || valueCondition !== null || nmValue !== null
      || holderHint === "psa_unknown" || unpricedReason === null || unpricedReason.trim() === "") {
      throw invalid("unpriced row", index);
    }
    if (valueUsd !== null && valueUsd <= 0) throw invalid("value", index);
    if ((valueUsd === null) !== (netValue === null)) throw invalid("net value", index);
    if (multiple !== null && (multiple < 0 || netValue === null || netValue <= 0)) throw invalid("multiple", index);
    // How the lead sells, as 000633's CHECKs hold it: a fixed-price row carries
    // no auction fact; an auction row carries no multiple, says when it was
    // last seen as an auction (no later than its newest observation), and has
    // a maximum bid exactly when it is priced, at or above its current bid.
    const format = oneOf<MercariLeadFormat>(LISTING_FORMATS, row.listing_format, "listing format", index);
    const auction = format === "auction";
    const bidCount = optionalInteger(row.auction_bid_count, "auction_bid_count");
    const endsAt = optionalTimestamp(row.auction_ends_at, "auction_ends_at");
    const lastSeenAt = optionalTimestamp(row.auction_last_seen_at, "auction_last_seen_at");
    const maxBid = optionalInteger(row.auction_max_bid_jpy, "auction_max_bid_jpy");
    const withinMax = row.auction_bid_within_max == null ? null : requiredBoolean(row.auction_bid_within_max, "auction_bid_within_max");
    const ended = requiredBoolean(row.auction_ended, "auction_ended");
    // A row kept below the raw bars only for its slab play (backend 000648)
    // is a priced raw fixed-price row, as the backend CHECK holds it.
    const keptFor = optionalString(row.kept_for, "kept_for");
    // A crack row is never kept for a slab play (000721's crack_shape_check).
    if (keptFor !== null && (keptFor !== "slab_play" || auction || holderHint !== "holder_unknown"
      || !RAW_LANES.has(lane) || valueUsd === null || crack)) {
      throw invalid("kept for", index);
    }
    if (!auction) {
      if (bidCount !== null || endsAt !== null || lastSeenAt !== null || maxBid !== null || withinMax !== null || ended) {
        throw invalid("fixed-price auction facts", index);
      }
      // A fixed-price lead has a multiple or says why it has none, except a
      // kept slab play whose raw value nets nothing: it has neither.
      const keptNetsNothing = keptFor !== null && multiple === null && withheld === null
        && netValue !== null && netValue <= 0;
      if (lane !== "unpriced" && (multiple === null) !== (withheld !== null) && !keptNetsNothing) {
        throw invalid("withheld reason", index);
      }
    }

    const ask = requiredNumber(row.ask_jpy, "ask_jpy");
    if (auction) {
      if (multiple !== null || lastSeenAt === null
        || Date.parse(lastSeenAt) > Date.parse(requiredTimestamp(row.observed_at, "observed_at"))
        || (bidCount !== null && bidCount < 0)
        || (maxBid !== null && maxBid < 1)
        || (valueUsd === null) !== (maxBid === null)
        || (maxBid !== null && ask > maxBid)
        || withinMax !== (maxBid === null ? null : ask <= maxBid)
        || (ended && endsAt === null)) {
        throw invalid("auction", index);
      }
    }

    const valueAsOf = optionalString(row.value_as_of, "value_as_of");
    if ((valueAsOf === null) !== (valueUsd === null) || (valueAsOf !== null && !DATE_ONLY.test(valueAsOf))) {
      throw invalid("value date", index);
    }
    const windowDays = optionalInteger(row.value_window_days, "value_window_days");
    // A raw card is valued from TCGplayer or the eBay rule, whichever had more
    // sales in 30 days, then 60, then 180 (backend 000681, #2905): basis
    // tcgplayer_market_v0 counts the copies sold in the window that decided,
    // so its window is 30, 60 or 180 days and its count at least one, on a raw
    // lane at any of its value conditions.
    // Every other basis keeps the eBay rule's and Card Ladder's 60 or 180 days.
    // A crack basis is its raw value's source, so crack_tcgplayer_market_v0
    // is a TCGplayer basis; a priced crack row rests on a pool of 60 days or
    // less (000721), never 180.
    const tcgplayerBasis = TCGPLAYER_BASES.has(valueBasis);
    if (windowDays !== null && !(windowDays === 60 || windowDays === 180 || (tcgplayerBasis && windowDays === 30))) {
      throw invalid("value window", index);
    }
    if (crack && RAW_LANES.has(lane) && windowDays !== 30 && windowDays !== 60) {
      throw invalid("crack window", index);
    }
    const sampleCount = requiredInteger(row.value_sample_count, "value_sample_count");
    if (sampleCount < 0) throw invalid("sample count", index);
    if (tcgplayerBasis && (!RAW_LANES.has(lane) || valueUsd === null || valueCondition === null
      || windowDays === null || sampleCount < 1)) {
      throw invalid("value basis", index);
    }

    if (ask <= 0) throw invalid("ask", index);
    const landed = requiredNumber(row.landed_ask_usd, "landed_ask_usd");
    if (landed <= 0) throw invalid("landed ask", index);
    const shippingPayer = oneOf<MercariLead["shipping_payer"]>(SHIPPING_PAYERS, row.shipping_payer, "shipping payer", index);
    const buyerPays = requiredBoolean(row.buyer_pays_shipping, "buyer_pays_shipping");
    if (buyerPays !== (shippingPayer === "buyer")) throw invalid("shipping payer", index);
    const shippingAdded = requiredInteger(row.shipping_added_jpy, "shipping_added_jpy");
    if (shippingAdded < 0 || (!buyerPays && shippingAdded !== 0)) throw invalid("shipping", index);

    const otherListings = requiredInteger(row.other_listings, "other_listings");
    if (otherListings < 0) throw invalid("other listings", index);

    const action = optionalString(row.latest_lead_action, "latest_lead_action");
    if (action !== null && action !== "dismissed" && action !== "photo_check_requested") {
      throw invalid("action", index);
    }

    // The photo-check queue, as 000623's CHECKs hold it: a band is 1 to 3, and
    // only an unchecked lead_scan row whose title card a check can see is
    // queued, so a badge never says a check is on its way when none can come.
    const sourceKind = oneOf<MercariLeadSourceKind>(SOURCE_KINDS, row.source_kind, "source kind", index);
    const photoState = oneOf<MercariPhotoState>(new Set(PHOTO_STATES), row.photo_check_state, "photo state", index);
    const inPhotoScope = requiredBoolean(row.title_card_in_photo_scope, "title_card_in_photo_scope");
    const priority = optionalInteger(row.photo_check_priority, "photo_check_priority");
    // A publication that ran while photo checks were paused queues nothing
    // (000634), so a band beside the pause is a row that breaks the rule.
    const checksPaused = requiredBoolean(row.photo_checks_paused, "photo_checks_paused");
    if (checksPaused && sourceKind !== "lead_scan") throw invalid("photo checks paused", index);
    if (priority !== null && (priority < 1 || priority > 3 || checksPaused
      || sourceKind !== "lead_scan" || photoState !== "unchecked" || !inPhotoScope)) {
      throw invalid("photo check priority", index);
    }

    // The value's age exists exactly when its newest sale's date does.
    const valueAge = optionalInteger(row.value_age_days, "value_age_days");
    if ((valueAge === null) !== (valueAsOf === null)) throw invalid("value age", index);
    // The screen, as 000638's CHECK holds it: only an unpriced row is
    // screened; a verdict names its evidence, and no evidence names none.
    const screen = optionalString(row.screen_result, "screen_result");
    if (screen !== null && !SCREEN_RESULTS.has(screen)) throw invalid("screen", index);
    const screenUsd = optionalNumber(row.screen_evidence_usd, "screen_evidence_usd");
    const screenSource = optionalString(row.screen_evidence_source, "screen_evidence_source");
    const screenAsOf = optionalString(row.screen_evidence_as_of, "screen_evidence_as_of");
    if (screenAsOf !== null && !DATE_ONLY.test(screenAsOf)) throw invalid("screen date", index);
    const screenMultiplier = optionalNumber(row.screen_multiplier, "screen_multiplier");
    const weighed = screen === "never_clears" || screen === "may_clear";
    if ((screen !== null && lane !== "unpriced")
      || (weighed && (screenUsd === null || screenUsd <= 0 || screenSource === null || screenSource.trim() === ""))
      || (!weighed && (screenUsd !== null || screenSource !== null || screenAsOf !== null))
      || (screenMultiplier !== null && screenMultiplier < 1)) {
      throw invalid("screen", index);
    }

    // The slab play, as 000646's view derives it: a floor only on a raw
    // fixed-price row, from five or more sales; costs and a net only with a
    // floor; a multiple exactly when the profit is positive; a state only on
    // a positive profit.
    const slabFloor = optionalNumber(row.slab_floor_usd, "slab_floor_usd");
    const slabMedian = optionalNumber(row.slab_floor_median_usd, "slab_floor_median_usd");
    const slabSales = optionalInteger(row.slab_floor_sales, "slab_floor_sales");
    const slabFloorGrades = slabGrades(row.slab_floor_grades, index);
    const slabAsOf = optionalString(row.slab_floor_as_of, "slab_floor_as_of");
    const slabGrading = optionalNumber(row.slab_grading_cost_usd, "slab_grading_cost_usd");
    const slabDays = optionalInteger(row.slab_grading_days, "slab_grading_days");
    const slabSelling = optionalNumber(row.slab_selling_cost_usd, "slab_selling_cost_usd");
    const slabNet = optionalNumber(row.slab_net_value_usd, "slab_net_value_usd");
    const slabProfit = optionalNumber(row.slab_play_profit_usd, "slab_play_profit_usd");
    const slabMultiple = optionalNumber(row.slab_play_multiple, "slab_play_multiple");
    const slabState = optionalString(row.slab_play_state, "slab_play_state");
    const slabLevel = optionalString(row.slab_grading_service_level, "slab_grading_service_level");
    const slabBusinessMin = optionalInteger(row.slab_grading_business_days_min, "slab_grading_business_days_min");
    const slabBusinessMax = optionalInteger(row.slab_grading_business_days_max, "slab_grading_business_days_max");
    const onSaleConfirmedAt = optionalTimestamp(row.on_sale_confirmed_at, "on_sale_confirmed_at");
    // A confirmation is a re-check since the scan saw the listing, so it is
    // newer than observed_at, and only a fresh lead is re-checked.
    if (onSaleConfirmedAt !== null
      && (sourceKind !== "lead_scan"
        || Date.parse(onSaleConfirmedAt) <= Date.parse(requiredTimestamp(row.observed_at, "observed_at")))) {
      throw invalid("on-sale confirmation", index);
    }
    // The source cross-check, as 000718's CHECK holds it, which relates only
    // these five columns: none without an outcome; both values and both
    // counts on a compared pair; and on a card not compared, the value of
    // each source that prices it and the two counts exactly when both do.
    const crossCheck = optionalString(row.value_cross_check, "value_cross_check");
    const crossEbayUsd = optionalNumber(row.cross_check_ebay_usd, "cross_check_ebay_usd");
    const crossEbaySales = optionalInteger(row.cross_check_ebay_sales, "cross_check_ebay_sales");
    const crossTcgUsd = optionalNumber(row.cross_check_tcgplayer_usd, "cross_check_tcgplayer_usd");
    const crossTcgSales = optionalInteger(row.cross_check_tcgplayer_sales, "cross_check_tcgplayer_sales");
    if (crossCheck === null) {
      if (crossEbayUsd !== null || crossEbaySales !== null || crossTcgUsd !== null || crossTcgSales !== null) {
        throw invalid("cross-check", index);
      }
    } else if (!CROSS_CHECKS.has(crossCheck)
      || (crossEbayUsd !== null && crossEbayUsd <= 0) || (crossTcgUsd !== null && crossTcgUsd <= 0)
      || (crossEbaySales !== null && crossEbaySales < 0) || (crossTcgSales !== null && crossTcgSales < 0)
      || (crossEbayUsd === null && crossTcgUsd === null)
      || (crossEbaySales !== null) !== (crossEbayUsd !== null && crossTcgUsd !== null)
      || (crossTcgSales !== null) !== (crossEbaySales !== null)
      || (crossCheck !== "not_checked"
        && (crossEbaySales === null || crossEbaySales < 1 || crossTcgSales === null || crossTcgSales < 1))) {
      throw invalid("cross-check", index);
    }
    // A service level comes whole, with its price and a turnaround, or not
    // at all (000653).
    if (slabLevel === null
      ? slabBusinessMin !== null || slabBusinessMax !== null
      : slabLevel.trim() === "" || slabBusinessMin === null || slabBusinessMax === null || slabBusinessMin <= 0
        || slabBusinessMax < slabBusinessMin || slabGrading === null) {
      throw invalid("slab grading level", index);
    }
    if (slabFloor === null
      ? [slabMedian, slabSales, slabFloorGrades, slabAsOf, slabGrading, slabDays, slabSelling, slabNet, slabLevel]
        .some((field) => field !== null)
      : slabFloor <= 0 || slabMedian === null || slabSales === null || slabSales < 5 || slabFloorGrades === null
        || slabAsOf === null || !DATE_ONLY.test(slabAsOf) || slabSelling === null
        || holderHint !== "holder_unknown" || lane === "psa" || format !== "fixed_price") {
      throw invalid("slab floor", index);
    }
    if ((slabNet === null) !== (slabProfit === null)
      || (slabNet !== null && slabGrading === null)
      || (slabMultiple !== null) !== (slabProfit !== null && slabProfit > 0)
      || (slabMultiple !== null && slabMultiple <= 0)
      || (slabState !== null && (!SLAB_PLAY_STATES.has(slabState) || slabProfit === null || slabProfit <= 0))) {
      throw invalid("slab play", index);
    }
    // Another grader's slab has no slab play: 000721's view joins no PSA 1-6
    // floor to a crack row.
    if (crack && (slabFloor !== null || slabState !== null)) throw invalid("slab play", index);

    return {
      external_item_id: externalItemId,
      source_item_type: sourceItemType,
      canonical_url: canonicalURL,
      sanitized_title: requiredString(row.sanitized_title, "sanitized_title"),
      ask_jpy: ask,
      shipping_payer: shippingPayer,
      buyer_pays_shipping: buyerPays,
      shipping_added_jpy: shippingAdded,
      seller_condition_id: sellerCondition,
      source_status: oneOf<MercariSourceStatus>(SOURCE_STATUSES, row.source_status, "source status", index),
      source_created_at: optionalTimestamp(row.source_created_at, "source_created_at"),
      first_seen_at: requiredTimestamp(row.first_seen_at, "first_seen_at"),
      observed_at: requiredTimestamp(row.observed_at, "observed_at"),
      listing_age_hours: requiredNumber(row.listing_age_hours, "listing_age_hours"),
      observed_age_hours: requiredNumber(row.observed_age_hours, "observed_age_hours"),
      holder_hint: holderHint,
      title_psa_grade: titleGrade,
      card_resolution: oneOf<MercariLead["card_resolution"]>(RESOLUTIONS, row.card_resolution, "card resolution", index),
      regional_name: requiredString(row.regional_name, "regional_name"),
      english_name: optionalString(row.english_name, "english_name"),
      set_code: requiredString(row.set_code, "set_code"),
      set_name: optionalString(row.set_name, "set_name"),
      set_release_date: optionalString(row.set_release_date, "set_release_date"),
      card_number: optionalString(row.card_number, "card_number"),
      misc_info: optionalString(row.misc_info, "misc_info"),
      edition: optionalString(row.edition, "edition"),
      foil_treatment: optionalString(row.foil_treatment, "foil_treatment"),
      image_url: imageURL(row.image_url, "image_url"),
      // A tier the matcher adds later is shown by its code, not refused: it
      // says how the card was read, not what it is worth.
      match_tier: requiredString(row.match_tier, "match_tier"),
      source_kind: sourceKind,
      title_card_in_photo_scope: inPhotoScope,
      lane,
      value_usd: valueUsd,
      value_condition: valueCondition as MercariValueCondition | null,
      nm_value_usd: nmValue,
      value_psa_grade: valueGrade,
      value_basis: valueBasis,
      value_as_of: valueAsOf,
      value_sample_count: sampleCount,
      value_window_days: windowDays,
      unpriced_reason: unpricedReason,
      landed_ask_usd: landed,
      selling_cost_usd: optionalNumber(row.selling_cost_usd, "selling_cost_usd"),
      net_value_usd: netValue,
      multiple,
      multiple_withheld_reason: withheld as MercariWithheldReason | null,
      other_listings: otherListings,
      photo_check_state: photoState,
      photo_check_priority: priority as MercariPhotoCheckPriority | null,
      photo_source_card_uid: optionalString(row.photo_source_card_uid, "photo_source_card_uid"),
      photo_card_uid: optionalString(row.photo_card_uid, "photo_card_uid"),
      photo_regional_name: optionalString(row.photo_regional_name, "photo_regional_name"),
      photo_english_name: optionalString(row.photo_english_name, "photo_english_name"),
      photo_set_code: optionalString(row.photo_set_code, "photo_set_code"),
      photo_card_number: optionalString(row.photo_card_number, "photo_card_number"),
      photo_image_url: imageURL(row.photo_image_url, "photo_image_url"),
      photo_psa_grade: optionalInteger(row.photo_psa_grade, "photo_psa_grade"),
      photo_checked_at: optionalTimestamp(row.photo_checked_at, "photo_checked_at"),
      latest_lead_action: action,
      latest_lead_action_reason: optionalString(row.latest_lead_action_reason, "latest_lead_action_reason"),
      latest_lead_action_at: optionalTimestamp(row.latest_lead_action_at, "latest_lead_action_at"),
      dismissed: requiredBoolean(row.dismissed, "dismissed"),
      photo_check_requested: requiredBoolean(row.photo_check_requested, "photo_check_requested"),
      photo_checks_paused: checksPaused,
      listing_format: format,
      auction_bid_count: bidCount,
      auction_ends_at: endsAt,
      auction_last_seen_at: lastSeenAt,
      auction_max_bid_jpy: maxBid,
      auction_bid_within_max: withinMax,
      auction_ended: ended,
      current_card_uid: requiredString(row.current_card_uid, "current_card_uid"),
      value_age_days: valueAge,
      value_refreshed_at: optionalTimestamp(row.value_refreshed_at, "value_refreshed_at"),
      screen_result: screen as MercariScreenResult | null,
      screen_evidence_usd: screenUsd,
      screen_evidence_source: screenSource,
      screen_evidence_as_of: screenAsOf,
      screen_multiplier: screenMultiplier,
      slab_floor_usd: slabFloor,
      slab_floor_median_usd: slabMedian,
      slab_floor_sales: slabSales,
      slab_floor_grades: slabFloorGrades,
      slab_floor_as_of: slabAsOf,
      slab_grading_cost_usd: slabGrading,
      slab_grading_days: slabDays,
      slab_selling_cost_usd: slabSelling,
      slab_net_value_usd: slabNet,
      slab_play_profit_usd: slabProfit,
      slab_play_multiple: slabMultiple,
      slab_play_state: slabState as MercariSlabPlayState | null,
      kept_for: keptFor as MercariKeptFor | null,
      slab_grading_service_level: slabLevel,
      slab_grading_business_days_min: slabBusinessMin,
      slab_grading_business_days_max: slabBusinessMax,
      on_sale_confirmed_at: onSaleConfirmedAt,
      value_cross_check: crossCheck as MercariCrossCheck | null,
      cross_check_ebay_usd: crossEbayUsd,
      cross_check_ebay_sales: crossEbaySales,
      cross_check_tcgplayer_usd: crossTcgUsd,
      cross_check_tcgplayer_sales: crossTcgSales,
      crack_cap_psa_grade: capGrade,
      crack_cap_usd: capUsd,
      group: parseGroup(row, externalItemId, index),
    };
  });
}

// The group fields the route attaches to a feed row; a group member read in
// full carries none.
function parseGroup(row: Record<string, unknown>, externalItemId: string, index: number): MercariLeadGroup | null {
  if (row.group_rows === undefined) return null;
  const rows = requiredInteger(row.group_rows, "group_rows");
  const listings = requiredInteger(row.group_listings, "group_listings");
  const askMin = requiredInteger(row.group_ask_min_jpy, "group_ask_min_jpy");
  const askMax = requiredInteger(row.group_ask_max_jpy, "group_ask_max_jpy");
  const members = row.group_member_ids;
  if (!Array.isArray(members) || members.length !== rows || members[0] !== externalItemId
    || members.some((member) => typeof member !== "string" || !SAFE_ITEM_ID.test(member))
    || rows < 1 || listings < rows || askMin < 1 || askMin > askMax) {
    throw invalid("group", index);
  }
  return { rows, listings, askMin, askMax, memberIds: members as string[] };
}

function parseCursor(value: unknown): MercariLeadCursor | null {
  if (value === null) return null;
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid Mercari leads cursor");
  }
  const raw = value as Record<string, unknown>;
  const after = optionalString(raw.after, "next_cursor.after");
  const afterKey = requiredString(raw.after_key, "next_cursor.after_key");
  if (!SAFE_ITEM_ID.test(afterKey) || after === "") throw new Error("Invalid Mercari leads cursor");
  const cursor: MercariLeadCursor = { after, after_key: afterKey };
  if (raw.after_seen != null) cursor.after_seen = requiredTimestamp(raw.after_seen, "next_cursor.after_seen");
  if (raw.after_condition != null) {
    const condition = requiredString(raw.after_condition, "next_cursor.after_condition");
    if (!SELLER_CONDITIONS.has(condition)) throw new Error("Invalid Mercari leads cursor");
    cursor.after_condition = condition;
  }
  return cursor;
}

async function readBody(response: Response): Promise<unknown> {
  return response.json().catch(() => null) as Promise<unknown>;
}

function errorMessage(body: unknown, status: number): string {
  return body != null && typeof body === "object" && "error" in body && typeof body.error === "string"
    ? body.error
    : `HTTP ${status}`;
}

export const loadMercariLeads: MercariLeadsLoader = async (filters, cursor) => {
  const query = new URLSearchParams({
    lane: filters.lane,
    format: filters.format,
    sort: filters.sort,
    limit: String(PAGE_SIZE),
  });
  if (filters.photo) query.set("photo", filters.photo);
  if (filters.includeDismissed) query.set("include_dismissed", "1");
  if (filters.includeUnavailable) query.set("include_unavailable", "1");
  if (filters.includeEvidence) query.set("include_evidence", "1");
  if (filters.includeScreened) query.set("include_screened", "1");
  if (filters.includeShops) query.set("include_shops", "1");
  if (filters.conditions.length > 0) {
    query.set("conditions", SELLER_CONDITION_IDS.filter((id) => filters.conditions.includes(id)).join(","));
  }
  // The route refuses it outside the slab lane, where it means nothing.
  if (filters.lane === "slab_play" && filters.includeUnverified) query.set("include_unverified", "1");
  if (cursor) {
    // A best-multiple page can end inside the rows without a multiple, and an
    // ending-soonest page inside the auctions whose end no scan read.
    query.set("after", cursor.after ?? "null");
    query.set("after_key", cursor.after_key);
    if (cursor.after_seen) query.set("after_seen", cursor.after_seen);
    if (cursor.after_condition) query.set("after_condition", cursor.after_condition);
  }
  const response = await fetch(`/api/mercari-leads?${query}`, {
    cache: "no-store",
    headers: { accept: "application/json" },
  });
  const body = await readBody(response);
  if (!response.ok) {
    throw new MercariLeadsRequestError(response.status, errorMessage(body, response.status));
  }
  if (body == null || typeof body !== "object" || !("leads" in body) || !("next_cursor" in body)) {
    throw new Error("Invalid Mercari leads response");
  }
  return {
    leads: parseMercariLeads(body.leads),
    nextCursor: parseCursor(body.next_cursor),
  };
};

export const loadMercariLeadGroup: MercariLeadGroupLoader = async (lane, ids) => {
  const query = new URLSearchParams({ lane, ids: ids.join(",") });
  const response = await fetch(`/api/mercari-leads?${query}`, {
    cache: "no-store",
    headers: { accept: "application/json" },
  });
  const body = await readBody(response);
  if (!response.ok) {
    throw new MercariLeadsRequestError(response.status, errorMessage(body, response.status));
  }
  if (body == null || typeof body !== "object" || !("leads" in body)) {
    throw new Error("Invalid Mercari leads response");
  }
  return parseMercariLeads(body.leads);
};

export const recordMercariLeadAction: MercariLeadActor = async (externalItemId, action, reason) => {
  const response = await fetch("/api/mercari-leads/action", {
    method: "POST",
    cache: "no-store",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ external_item_id: externalItemId, action, reason }),
  });
  if (!response.ok) {
    const body = await readBody(response);
    throw new MercariLeadsRequestError(response.status, errorMessage(body, response.status));
  }
};

function asError(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error(String(reason));
}

// Listing and catalog images come through the same-origin image proxy.
function previewURL(sourceURL: string): string {
  if (sourceURL.startsWith("data:") || sourceURL.startsWith("/")) return sourceURL;
  return `/api/proxy-image?url=${encodeURIComponent(sourceURL)}`;
}

// A failed read, said by its cause: an ended session and a refused operator
// each get their own way forward, and anything else a retry.
function LoadFailure({
  error,
  title,
  onRetry,
}: {
  error: Error;
  title: string;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const kind = classifyQueryError(error);

  if (kind === "session-expired") {
    return (
      <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-4" role="alert">
        <p className="font-medium">{t("mercari.sessionExpiredTitle")}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t("mercari.sessionExpiredBody")}</p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <a
            href="/login"
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center justify-center rounded-lg border bg-background px-4 text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:min-h-8"
          >
            {t("mercari.signInAgain")}
          </a>
          <Button className="min-h-11 sm:min-h-8" variant="outline" onClick={onRetry}>
            <RefreshCw aria-hidden="true" />
            {t("mercari.continueAfterSignIn")}
          </Button>
        </div>
      </div>
    );
  }

  if (kind === "forbidden") {
    return (
      <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-4" role="alert">
        <p className="font-medium">{t("mercari.operatorRequiredTitle")}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t("mercari.operatorRequiredBody")}</p>
        <a
          href="/login"
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-flex min-h-11 items-center justify-center rounded-lg border bg-background px-4 text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:min-h-8"
        >
          {t("mercari.signInAsOperator")}
        </a>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-4" role="alert">
      <p className="font-medium">{title}</p>
      <p className="mt-1 break-words text-sm text-muted-foreground">{error.message}</p>
      <Button className="mt-3 min-h-11 sm:min-h-8" variant="outline" onClick={onRetry}>
        <RefreshCw aria-hidden="true" />
        {t("mercari.retry")}
      </Button>
    </div>
  );
}

// A date or an age reads as one value, so it never breaks across lines.
function unbroken(text: string): string {
  return text.replace(/ /g, "\u00a0");
}

function isUnknown(value: string | null): boolean {
  return value === null || value.trim() === "" || value === "UNKNOWN";
}

/**
 * The sorts each feed offers, its default first: an auction has no multiple
 * and a fixed-price lead no end; the slab plays rank by their profit after
 * grading. Slab plays are fixed price only.
 */
export function sortsFor(format: MercariLeadFormat, lane: MercariFeedLane): readonly MercariLeadSort[] {
  if (format === "auction") return ["ending", "newest"];
  if (lane === "slab_play") return ["profit", "condition", "newest"];
  return ["multiple", "condition", "newest"];
}

/**
 * The sort a feed actually uses. Unpriced fixed-price leads carry no multiple,
 * so "Best multiple" would only be id order there. An auction is never ranked by
 * a multiple on a bid that rises: its decision is due at its end, so a sort the
 * auctions do not offer reads as ending soonest, and one the fixed-price feed
 * does not offer reads as its default.
 */
export function effectiveSort(filters: MercariLeadFilters): MercariLeadSort {
  const offered = sortsFor(filters.format, filters.lane);
  const sort = offered.includes(filters.sort) ? filters.sort : offered[0];
  return filters.format === "fixed_price" && filters.lane === "unpriced" && sort === "multiple" ? "newest" : sort;
}

const LANE_KEYS: Record<MercariFeedLane, TranslationKey> = {
  modern_raw: "mercariLeads.lane.modern_raw",
  mid_raw: "mercariLeads.lane.mid_raw",
  vintage_raw: "mercariLeads.lane.vintage_raw",
  psa: "mercariLeads.lane.psa",
  unpriced: "mercariLeads.lane.unpriced",
  slab_play: "mercariLeads.lane.slab_play",
};

const LANE_HINT_KEYS: Record<MercariFeedLane, TranslationKey> = {
  modern_raw: "mercariLeads.laneHint.modern_raw",
  mid_raw: "mercariLeads.laneHint.mid_raw",
  vintage_raw: "mercariLeads.laneHint.vintage_raw",
  psa: "mercariLeads.laneHint.psa",
  unpriced: "mercariLeads.laneHint.unpriced",
  slab_play: "mercariLeads.laneHint.slab_play",
};

const SORT_KEYS: Record<MercariLeadSort, TranslationKey> = {
  multiple: "mercariLeads.sort.multiple",
  newest: "mercariLeads.sort.newest",
  ending: "mercariLeads.sort.ending",
  condition: "mercariLeads.sort.condition",
  profit: "mercariLeads.sort.profit",
};

// A slab play on a trusted card reads green; one whose card only a set and
// name named reads amber until its photos are checked.
const SLAB_PLAY_CLASS = "border-emerald-500/50 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200";
const SLAB_UNVERIFIED_CLASS = "border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-200";

// "1-6", "6" or "1-3, 5": the grades a floor's sales were at.
export function slabGradeText(grades: readonly number[]): string {
  const runs: string[] = [];
  for (let start = 0; start < grades.length;) {
    let end = start;
    while (end + 1 < grades.length && grades[end + 1] === grades[end] + 1) end++;
    runs.push(end === start ? String(grades[start]) : `${grades[start]}-${grades[end]}`);
    start = end + 1;
  }
  return runs.join(", ");
}

const FORMAT_KEYS: Record<MercariLeadFormat, TranslationKey> = {
  fixed_price: "mercariLeads.format.fixed_price",
  auction: "mercariLeads.format.auction",
};

const PHOTO_KEYS: Record<MercariPhotoState, TranslationKey> = {
  unchecked: "mercariLeads.photo.unchecked",
  confirmed: "mercariLeads.photo.confirmed",
  conflict: "mercariLeads.photo.conflict",
  inconclusive: "mercariLeads.photo.inconclusive",
  rejected: "mercariLeads.photo.rejected",
};

// A fresh lead is judged by the lead photo checker (backend #2480), which
// answers whether the photos show the title's card: they match, they show a
// different card, or it cannot tell. It proves the art, not the printing.
type MercariCheckerState = "confirmed" | "conflict" | "inconclusive";

const CHECKER_KEYS: Record<MercariCheckerState, TranslationKey> = {
  confirmed: "mercariLeads.photo.checker.confirmed",
  conflict: "mercariLeads.photo.checker.conflict",
  inconclusive: "mercariLeads.photo.checker.inconclusive",
};

// An unclear photo is a caution, not a shrug: the operator review of
// 2026-11-08 found the title was right on only 3 of 10 such galleries, so it
// reads orange, a colour no other photo state uses.
const CHECKER_UNCLEAR_CLASS = "border-orange-500/60 bg-orange-500/10 text-orange-800 dark:text-orange-200";

const CHECKER_NOTES: Partial<Record<MercariCheckerState, TranslationKey>> = {
  confirmed: "mercariLeads.photoNote.checkerConfirmed",
  inconclusive: "mercariLeads.photoNote.checkerUnclear",
};

function isCheckerState(state: MercariPhotoState): state is MercariCheckerState {
  return state === "confirmed" || state === "conflict" || state === "inconclusive";
}

// Amber, green, red and grey, as the design fixes them; a rejected lead is
// visible only when asked for and reads as finished, not as a warning.
const PHOTO_CLASSES: Record<MercariPhotoState, string> = {
  unchecked: "border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-200",
  confirmed: "border-emerald-500/50 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
  conflict: "border-red-500/50 bg-red-500/10 text-red-800 dark:text-red-200",
  inconclusive: "border-zinc-500/50 bg-zinc-500/10 text-zinc-700 dark:text-zinc-300",
  rejected: "border-zinc-500/50 bg-transparent text-muted-foreground line-through",
};

const STATUS_KEYS: Record<Exclude<MercariSourceStatus, "ON_SALE">, TranslationKey> = {
  TRADING: "mercariLeads.status.TRADING",
  SOLD_OUT: "mercariLeads.status.SOLD_OUT",
  UNKNOWN: "mercariLeads.status.UNKNOWN",
};

const VALUE_BASIS_KEYS: Record<string, TranslationKey> = {
  ebay_rule_v0: "mercariLeads.valueBasis.ebay_rule_v0",
  cardladder_psa_v0: "mercariLeads.valueBasis.cardladder_psa_v0",
  tcgplayer_market_v0: "mercariLeads.valueBasis.tcgplayer_market_v0",
  // A crack basis names its raw Near Mint value's source, which the cap line
  // shows; the row's value is that value or its PSA cap, whichever is lower.
  crack_ebay_rule_v0: "mercariLeads.valueBasis.crack_ebay_rule_v0",
  crack_tcgplayer_market_v0: "mercariLeads.valueBasis.crack_tcgplayer_market_v0",
};

// Another grader's slab reads fuchsia, a colour no age, photo state, auction
// or slab play uses, so it is never taken for a raw card or a PSA slab.
const CRACK_CLASS = "border-fuchsia-500/50 bg-fuchsia-500/10 text-fuchsia-800 dark:text-fuchsia-200";

const LADDER_STEP_KEYS: Record<MercariLadderStep, TranslationKey> = {
  nm_lp: "mercariLeads.ladder.nm_lp",
  lp: "mercariLeads.ladder.lp",
  mp: "mercariLeads.ladder.mp",
  damaged: "mercariLeads.ladder.damaged",
};

// psa_thin_comps names its sale count and grade, so it is worded in LeadCard.
const WITHHELD_KEYS: Record<Exclude<MercariWithheldReason, "psa_thin_comps">, TranslationKey> = {
  psa_grade_unread: "mercariLeads.withheld.psa_grade_unread",
};

const MATCH_TIER_KEYS: Record<string, TranslationKey> = {
  exact: "mercariLeads.matchTier.exact",
  memory: "mercariLeads.matchTier.memory",
  family_default: "mercariLeads.matchTier.family_default",
  identity: "mercariLeads.matchTier.identity",
  identity_standard: "mercariLeads.matchTier.identity_standard",
  setless_number: "mercariLeads.matchTier.setless_number",
  setless_variant: "mercariLeads.matchTier.setless_variant",
  setless_name: "mercariLeads.matchTier.setless_name",
  sql_family: "mercariLeads.matchTier.sql_family",
  set_name: "mercariLeads.matchTier.set_name",
  name_rarity: "mercariLeads.matchTier.name_rarity",
  photo_identity: "mercariLeads.matchTier.photo_identity",
};

// A fresh lead waiting for its photo check reads blue, not amber: the check is
// on its way, and the band says why it was queued.
const QUEUED_KEYS: Record<MercariPhotoCheckPriority, TranslationKey> = {
  1: "mercariLeads.photo.queued.requested",
  2: "mercariLeads.photo.queued.profit",
  3: "mercariLeads.photo.queued.psa",
};

const QUEUED_CLASS = "border-sky-500/50 bg-sky-500/10 text-sky-800 dark:text-sky-200";

// An auction reads violet, a colour no photo state or age uses, so it is never
// taken for a deal's green; one whose stated end has passed reads as finished.
const AUCTION_CLASS = "border-violet-500/50 bg-violet-500/10 text-violet-800 dark:text-violet-200";
const AUCTION_ENDED_CLASS = "border-zinc-500/50 bg-transparent text-muted-foreground";

const SOURCE_KIND_KEYS: Record<Exclude<MercariLeadSourceKind, "lead_scan">, TranslationKey> = {
  cold_crawl: "mercariLeads.source.cold_crawl",
};

// The band a fresh lead waits in, as the next lead-scan publication (every 30
// minutes) will queue it. A request that publication has not read yet goes
// first, so it reads as band 1 at once; a dismissed lead is never queued, so a
// band from before the dismissal is not shown. Only an unchecked lead_scan row
// whose title card a check can see is ever queued, and nothing is while photo
// checks are paused (#2437): a check is not on its way then, whatever was asked.
function queuedBand(lead: MercariLead): MercariPhotoCheckPriority | null {
  if (lead.source_kind !== "lead_scan" || lead.photo_check_state !== "unchecked"
    || !lead.title_card_in_photo_scope || lead.dismissed || lead.listing_format === "auction"
    || lead.photo_checks_paused) {
    return null;
  }
  return lead.photo_check_requested ? 1 : lead.photo_check_priority;
}

// A request leads to a check only when a check can compare the listing with the
// title's card. A fresh lead is checked once, so it can ask only while it waits
// and is not already first in line; a cold-crawl lead keeps its old rule, where
// a photo that already agrees with the title needs no second check.
function canRequestPhotoCheck(lead: MercariLead): boolean {
  // An auction is never photo-checked (backend #2436), so a request would wait
  // for a check that cannot come.
  if (!lead.title_card_in_photo_scope || lead.listing_format === "auction") return false;
  // While photo checks are paused no check comes, so the button is not offered;
  // the badge says the checks are paused instead (#2437).
  if (lead.photo_checks_paused) return false;
  if (lead.source_kind === "lead_scan") {
    return lead.photo_check_state === "unchecked" && queuedBand(lead) !== 1;
  }
  return !lead.photo_check_requested && lead.photo_check_state !== "confirmed";
}

// The photo-check badge and the note beneath it. When no check can compare the
// listing with the title's card, an unchecked lead must not read as one waiting
// for its check: on a fresh lead the card has no reference image, and on a
// cold-crawl lead the recognition frontier did not include the card.
function photoStatus(lead: MercariLead): { key: TranslationKey; className: string; note: TranslationKey | null } {
  const state = lead.photo_check_state;
  const scopeNote: TranslationKey | null = lead.title_card_in_photo_scope || state === "rejected"
    ? null
    : lead.source_kind === "lead_scan"
      ? "mercariLeads.photoNote.noReferenceImage"
      : "mercariLeads.photoNote.frontier";
  if (lead.source_kind === "lead_scan" && isCheckerState(state)) {
    return {
      key: CHECKER_KEYS[state],
      className: state === "inconclusive" ? CHECKER_UNCLEAR_CLASS : PHOTO_CLASSES[state],
      note: scopeNote ?? CHECKER_NOTES[state] ?? null,
    };
  }
  if (state !== "unchecked") {
    return { key: PHOTO_KEYS[state], className: PHOTO_CLASSES[state], note: scopeNote };
  }
  if (!lead.title_card_in_photo_scope) {
    return { key: "mercariLeads.photo.outOfScope", className: PHOTO_CLASSES.inconclusive, note: scopeNote };
  }
  // Paused checks read grey, as no check is coming, never amber or blue; a
  // request made before the pause is kept and goes first when they resume.
  if (lead.photo_checks_paused && lead.listing_format !== "auction") {
    return {
      key: "mercariLeads.photo.paused",
      className: PHOTO_CLASSES.inconclusive,
      note: lead.photo_check_requested ? "mercariLeads.photoNote.pausedRequested" : "mercariLeads.photoNote.paused",
    };
  }
  const band = queuedBand(lead);
  if (band !== null) return { key: QUEUED_KEYS[band], className: QUEUED_CLASS, note: null };
  return {
    key: PHOTO_KEYS.unchecked,
    // Amber means a check may still come; none comes for an auction.
    className: lead.listing_format === "auction" ? PHOTO_CLASSES.inconclusive : PHOTO_CLASSES.unchecked,
    note: lead.listing_format === "auction"
      ? "mercariLeads.photoNote.auction"
      : lead.source_kind === "lead_scan" ? "mercariLeads.photoNote.notQueued" : null,
  };
}

// The view computes every age at read time (observed_age_hours is now() less
// observed_at), so an age derived from it agrees with the others on the card
// and does not depend on the viewer's clock.
function hoursAtRead(lead: MercariLead, timestamp: string): number {
  return Math.max(0, lead.observed_age_hours + (Date.parse(lead.observed_at) - Date.parse(timestamp)) / 3_600_000);
}

// Hours from the read until a later time, such as an auction's stated end, on
// the same clock; negative once it has passed.
function hoursUntilAtRead(lead: MercariLead, timestamp: string): number {
  return (Date.parse(timestamp) - Date.parse(lead.observed_at)) / 3_600_000 - lead.observed_age_hours;
}

const UNPRICED_KEYS: Record<string, TranslationKey> = {
  no_raw_comps_180d: "mercariLeads.unpricedReason.no_raw_comps_180d",
  thin_raw_comps_180d: "mercariLeads.unpricedReason.thin_raw_comps_180d",
  no_psa_comps_at_grade_180d: "mercariLeads.unpricedReason.no_psa_comps_at_grade_180d",
  no_cardladder_psa_at_grade_180d: "mercariLeads.unpricedReason.no_cardladder_psa_at_grade_180d",
  cardladder_comps_frozen: "mercariLeads.unpricedReason.cardladder_comps_frozen",
  card_unresolved: "mercariLeads.unpricedReason.card_unresolved",
  // Why the crack check leaves another grader's slab unpriced (#3313), the
  // first that applies in this order after a missing raw value.
  crack_authentic_only: "mercariLeads.unpricedReason.crack_authentic_only",
  crack_grade_unread: "mercariLeads.unpricedReason.crack_grade_unread",
  crack_grade_under_7: "mercariLeads.unpricedReason.crack_grade_under_7",
  crack_no_raw_pool_60d: "mercariLeads.unpricedReason.crack_no_raw_pool_60d",
  crack_psa_cap_frozen: "mercariLeads.unpricedReason.crack_psa_cap_frozen",
  crack_no_psa_cap: "mercariLeads.unpricedReason.crack_no_psa_cap",
};

// The listing's age decides whether a lead is still worth opening, because
// Mercari listings sell within days. Fresh under a day, aging under three, old
// after that.
function ageClass(hours: number): string {
  if (hours < 24) return "border-emerald-500/50 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200";
  if (hours < 72) return "border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-200";
  return "border-red-500/50 bg-red-500/10 text-red-800 dark:text-red-200";
}

// The cross-check line of a lead (backend 000718, #3284), or null when there
// is none to show. The two values are the card's Near Mint values, so the
// line is read against nm_value_usd, never the ladder's stepped value.
// The backend relates the cross-check columns only to each other, because a
// publisher before v24 rewrites a row without them; so the line is shown
// only while it still describes the row's value: a priced raw row whose Near
// Mint value is the lower of the two on a disagreement, and one of the
// values present otherwise.
// On a priced crack row (#3313) nm_value_usd is the raw Near Mint value the
// cap was applied to, which is what the cross-check decided, so the same test
// holds there and the card words a disagreement as the raw value's, not the
// row's. An unpriced crack row carries its raw value only as screen
// evidence, so like every unpriced row it shows no line.
export type MercariCrossCheckNote =
  | { kind: "agree" | "disagree"; ebayUsd: number; ebaySales: number; tcgplayerUsd: number; tcgplayerSales: number }
  | { kind: "thin"; ebaySales: number; tcgplayerSales: number }
  | { kind: "ebay_only" | "tcgplayer_only" };

export function crossCheckNote(lead: MercariLead): MercariCrossCheckNote | null {
  const state = lead.value_cross_check;
  const nm = lead.nm_value_usd;
  if (state === null || nm === null || lead.value_usd === null || !RAW_LANES.has(lead.lane)) return null;
  const ebayUsd = lead.cross_check_ebay_usd;
  const tcgplayerUsd = lead.cross_check_tcgplayer_usd;
  const same = (value: number | null) => value !== null && Math.abs(value - nm) < 0.005;
  if (ebayUsd === null || tcgplayerUsd === null) {
    if (state !== "not_checked") return null;
    if (tcgplayerUsd === null && same(ebayUsd)) return { kind: "ebay_only" };
    if (ebayUsd === null && same(tcgplayerUsd)) return { kind: "tcgplayer_only" };
    return null;
  }
  const ebaySales = lead.cross_check_ebay_sales;
  const tcgplayerSales = lead.cross_check_tcgplayer_sales;
  if (ebaySales === null || tcgplayerSales === null) return null;
  if (state === "disagree" ? !same(Math.min(ebayUsd, tcgplayerUsd)) : !(same(ebayUsd) || same(tcgplayerUsd))) return null;
  if (state === "not_checked") return { kind: "thin", ebaySales, tcgplayerSales };
  return { kind: state, ebayUsd, ebaySales, tcgplayerUsd, tcgplayerSales };
}

// A value's newest sale more than two weeks old reads amber: the value may
// have moved since, and only a newer sale says where to (#2516, #2517).
const STALE_VALUE_DAYS = 14;
const STALE_VALUE_CLASS = "text-amber-800 dark:text-amber-200";

// The screen's evidence sources, named as the rest of the app names them; a
// sale is named by its platform, and an unknown source by its code.
const SCREEN_SOURCE_NAMES: Record<string, string> = {
  tcgplayer: "TCGplayer",
  snkrdunk: "SNKRDUNK",
  "130point": "130point",
  cardrush: "Cardrush",
  hareruya2: "Hareruya 2",
  fukufuku: "Fukufuku",
  shinsoku: "Shinsoku",
};

const SALE_PLATFORM_NAMES: Record<string, string> = {
  ebay: "eBay",
  fanatics: "Fanatics",
  pwcc: "PWCC",
  "goldin.co": "Goldin",
  "cardhobby.com": "CardHobby",
};

// A never-a-deal row reads grey and struck, like a finished lead, so it is
// never taken for one that could still pay.
const SCREENED_CLASS = "border-zinc-500/50 bg-zinc-500/10 text-zinc-700 dark:text-zinc-300";

function askRange(group: MercariLeadGroup): string {
  return group.askMin === group.askMax ? formatJpy(group.askMin) : `${formatJpy(group.askMin)}-${formatJpy(group.askMax)}`;
}

function LeadActions({
  lead,
  actor,
  onActed,
}: {
  lead: MercariLead;
  actor: MercariLeadActor;
  onActed: (action: MercariLeadAction, reason: string) => void;
}) {
  const { t } = useTranslation();
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState<MercariLeadAction | null>(null);
  const [error, setError] = useState<Error | null>(null);

  const act = async (action: MercariLeadAction, actionReason: string) => {
    setPending(action);
    setError(null);
    try {
      await actor(lead.external_item_id, action, actionReason);
      onActed(action, actionReason);
      setDismissing(false);
      setReason("");
    } catch (reasonForFailure) {
      setError(asError(reasonForFailure));
    } finally {
      setPending(null);
    }
  };

  const reasonId = `mercari-lead-dismiss-reason-${lead.external_item_id}`;
  const canRequestPhoto = canRequestPhotoCheck(lead);
  return (
    <div className="space-y-2">
      {dismissing ? (
        <form
          className="flex min-w-0 flex-col gap-2 rounded-lg border p-2 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = reason.trim();
            if (trimmed) void act("dismissed", trimmed);
          }}
        >
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor={reasonId}>{t("mercari.dismissReason")}</Label>
            <Input
              id={reasonId}
              className="h-11 sm:h-8"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t("mercariLeads.dismissReasonPlaceholder")}
              maxLength={500}
              autoComplete="off"
            />
          </div>
          <Button type="submit" className="h-11 sm:h-8" variant="destructive" disabled={pending !== null || reason.trim() === ""}>
            {pending === "dismissed" ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <EyeOff className="size-4" aria-hidden="true" />}
            {t("mercari.confirmDismiss")}
          </Button>
          <Button type="button" className="h-11 sm:h-8" variant="outline" disabled={pending !== null} onClick={() => { setDismissing(false); setReason(""); setError(null); }}>
            {t("mercari.cancel")}
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {!lead.dismissed && (
            <Button type="button" className="h-11 sm:h-8" variant="outline" onClick={() => setDismissing(true)}>
              <EyeOff className="size-4" aria-hidden="true" />
              {t("mercari.dismiss")}
            </Button>
          )}
          {canRequestPhoto && (
            <Button type="button" className="h-11 sm:h-8" variant="outline" disabled={pending !== null} onClick={() => void act("photo_check_requested", "")}>
              {pending === "photo_check_requested" ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Camera className="size-4" aria-hidden="true" />}
              {t("mercariLeads.requestPhotoCheck")}
            </Button>
          )}
        </div>
      )}
      {error && (
        <p className="break-words text-xs text-destructive" role="alert">
          {t("mercari.actionFailed")}: {error.message}
        </p>
      )}
    </div>
  );
}

function ChoiceGroup<T extends string>({
  label,
  options,
  value,
  labelFor,
  disabled,
  onChange,
}: {
  label: string;
  options: readonly T[];
  value: T;
  labelFor: (option: T) => string;
  disabled?: (option: T) => boolean;
  onChange: (option: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="min-w-0 space-y-1.5">
      <p className="text-sm font-medium" aria-hidden="true">{label}</p>
      <div className="flex flex-wrap gap-1">
        {options.map((option) => (
          <Button
            key={option}
            type="button"
            // The lane decides what every number on the page means, so the
            // active choice takes the primary fill rather than a faint tint.
            variant={option === value ? "default" : "outline"}
            className="h-11 px-3 sm:h-8"
            aria-pressed={option === value}
            disabled={disabled?.(option) ?? false}
            onClick={() => onChange(option)}
          >
            {labelFor(option)}
          </Button>
        ))}
      </div>
    </div>
  );
}

// The conditions as Mercari spells them, short enough to sit in one row; the
// full label (with its English in the English tab) is the button's title.
const CONDITION_CHIP_KEYS: Record<MercariSellerConditionID, TranslationKey> = {
  "1": "mercariLeads.conditionChip.1",
  "2": "mercariLeads.conditionChip.2",
  "3": "mercariLeads.conditionChip.3",
  "4": "mercariLeads.conditionChip.4",
  "5": "mercariLeads.conditionChip.5",
  "6": "mercariLeads.conditionChip.6",
};

// The seller conditions to show (#2708): any of the six, or all of them. A
// condition is a toggle, so several can be on at once; choosing all six is
// the same as none.
function ConditionFilter({
  value,
  onChange,
}: {
  value: readonly MercariSellerConditionID[];
  onChange: (conditions: MercariSellerConditionID[]) => void;
}) {
  const { t } = useTranslation();
  const label = t("mercariLeads.conditionFilter");
  const toggle = (condition: MercariSellerConditionID) => {
    const next = value.includes(condition) ? value.filter((id) => id !== condition) : [...value, condition];
    onChange(next.length === SELLER_CONDITION_IDS.length ? [] : SELLER_CONDITION_IDS.filter((id) => next.includes(id)));
  };
  return (
    <div role="group" aria-label={label} className="min-w-0 space-y-1.5" data-testid="mercari-condition-filter">
      <p className="text-sm font-medium" aria-hidden="true">{label}</p>
      <div className="flex flex-wrap gap-1">
        <Button
          type="button"
          variant={value.length === 0 ? "default" : "outline"}
          className="h-11 px-3 sm:h-8"
          aria-pressed={value.length === 0}
          onClick={() => onChange([])}
        >
          {t("mercariLeads.conditionAll")}
        </Button>
        {SELLER_CONDITION_IDS.map((condition) => (
          <Button
            key={condition}
            type="button"
            variant={value.includes(condition) ? "default" : "outline"}
            className="h-11 px-3 sm:h-8"
            aria-pressed={value.includes(condition)}
            title={t(SELLER_CONDITION_KEYS[condition])}
            onClick={() => toggle(condition)}
          >
            {t(CONDITION_CHIP_KEYS[condition])}
          </Button>
        ))}
      </div>
    </div>
  );
}

// The other copies of a group, read when the operator expands it: the best
// GROUP_EXPANSION_LIMIT by the feed's sort, each on one compact line with what
// sets it apart (its ask, multiple or reason, condition, age and photo state).
function GroupMembers({
  lead,
  group,
  feedLane,
  loadGroup,
}: {
  lead: MercariLead;
  group: MercariLeadGroup;
  // The feed the group came from: the slab plays read their members as slab
  // plays, whatever row lane each is in.
  feedLane: MercariFeedLane;
  loadGroup: MercariLeadGroupLoader;
}) {
  const { t, language } = useTranslation();
  const others = group.memberIds.slice(1);
  const ids = others.slice(0, GROUP_EXPANSION_LIMIT);
  const [members, setMembers] = useState<MercariLead[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);

  // The ids are compared as one key, so a new array with the same members
  // does not read them again.
  const idsKey = ids.join(",");
  useEffect(() => {
    let current = true;
    setMembers(null);
    setError(null);
    loadGroup(feedLane, idsKey.split(",")).then(
      (loaded) => { if (current) setMembers(loaded); },
      (reason) => { if (current) setError(asError(reason)); },
    );
    return () => { current = false; };
  }, [loadGroup, lead.lane, idsKey, attempt, feedLane]);

  const multipleFormat = new Intl.NumberFormat(language === "ja" ? "ja-JP" : "en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const age = (hours: number) => {
    if (hours < 1) return unbroken(t("mercariLeads.ageUnderHour"));
    if (hours < 48) return unbroken(t("mercariLeads.ageHours", { hours: Math.floor(hours) }));
    return unbroken(t("mercariLeads.ageDays", { days: Math.floor(hours / 24) }));
  };
  return (
    <div className="mt-2 space-y-1.5" data-testid="mercari-lead-group-members">
      <p className="text-xs font-medium text-muted-foreground">
        {others.length > ids.length
          ? t("mercariLeads.group.capped", { shown: ids.length, count: others.length })
          : t("mercariLeads.group.title")}
      </p>
      {error ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-destructive" role="alert">
          {t("mercariLeads.group.error")}: {error.message}
          <Button type="button" variant="outline" className="h-11 sm:h-7" onClick={() => setAttempt((n) => n + 1)}>
            {t("mercariLeads.group.retry")}
          </Button>
        </div>
      ) : members === null ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
          {t("mercariLeads.group.loading")}
        </p>
      ) : members.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("mercariLeads.group.gone")}</p>
      ) : (
        <ul className="space-y-1.5">
          {members.map((member) => {
            const photo = photoStatus(member);
            const summary = feedLane === "slab_play" && member.slab_play_profit_usd !== null
              ? t("mercariLeads.slab.memberProfit", { profit: formatUsd(member.slab_play_profit_usd) })
              : member.listing_format === "auction"
              ? member.auction_max_bid_jpy !== null
                ? t("mercariLeads.auction.maxBidShort", { jpy: formatJpy(member.auction_max_bid_jpy) })
                : member.lane === "unpriced" ? t("mercariLeads.unpriced") : t("mercariLeads.auction.noMaxBid")
              : member.multiple !== null
                ? t("mercariLeads.multipleValue", { multiple: multipleFormat.format(member.multiple) })
                : member.lane === "unpriced" ? t("mercariLeads.unpriced") : t("mercariLeads.evidenceOnly");
            return (
              <li
                key={member.external_item_id}
                className="min-w-0 rounded-md border px-2 py-1.5 text-sm"
                data-testid="mercari-lead-group-member"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <a
                    href={member.canonical_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-11 items-center gap-1 font-medium tabular-nums underline-offset-4 hover:underline sm:min-h-0"
                  >
                    {formatJpy(member.ask_jpy)}
                    <ExternalLink className="size-3 text-muted-foreground" aria-hidden="true" />
                  </a>
                  <span className={`tabular-nums ${member.multiple !== null && member.multiple >= 2 ? "text-emerald-700 dark:text-emerald-300" : ""}`}>
                    {summary}
                  </span>
                  <span className="text-xs text-muted-foreground">{t(SELLER_CONDITION_KEYS[member.seller_condition_id])}</span>
                  <Badge variant="outline" className={`h-auto px-1.5 py-0 text-xs ${ageClass(member.listing_age_hours)}`}>
                    {age(member.listing_age_hours)}
                  </Badge>
                  <Badge variant="outline" className={`h-auto px-1.5 py-0 text-xs ${photo.className}`}>{t(photo.key)}</Badge>
                  {member.screen_result === "never_clears" && (
                    <Badge variant="outline" className={`h-auto px-1.5 py-0 text-xs ${SCREENED_CLASS}`}>
                      {t("mercariLeads.screen.never_clears")}
                    </Badge>
                  )}
                </div>
                <p className="truncate text-xs text-muted-foreground" title={member.sanitized_title}>{member.sanitized_title}</p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// The slab play of a raw lead (#2707): the profit even a PSA 1-6 copy leaves
// after selling costs and grading, how it is reached, and a warning when only
// a set and name named the card. A lead with a floor but no play says why in
// one line.
function SlabPlay({ lead }: { lead: MercariLead }) {
  const { t, language } = useTranslation();
  if (lead.slab_floor_usd === null || lead.slab_floor_sales === null || lead.slab_floor_grades === null
    || lead.slab_floor_as_of === null) {
    return null;
  }
  const floorLine = t("mercariLeads.slab.floor", {
    grades: slabGradeText(lead.slab_floor_grades),
    floor: formatUsd(lead.slab_floor_usd),
    count: lead.slab_floor_sales,
    date: unbroken(formatDate(lead.slab_floor_as_of, language)),
  });
  if (lead.slab_play_state === null || lead.slab_play_profit_usd === null || lead.slab_net_value_usd === null
    || lead.slab_selling_cost_usd === null || lead.slab_grading_cost_usd === null) {
    const reason = lead.slab_net_value_usd === null || lead.slab_play_profit_usd === null
      ? t("mercariLeads.slab.noGradingCost")
      : lead.slab_play_profit_usd <= 0
        ? t("mercariLeads.slab.doesNotPay", { profit: formatUsd(lead.slab_play_profit_usd) })
        : t("mercariLeads.slab.photosDisagree");
    return (
      <p className="text-xs text-muted-foreground" data-testid="mercari-lead-slab-floor">
        {floorLine} · {reason}
      </p>
    );
  }
  const unverified = lead.slab_play_state === "unverified";
  const multiple = lead.slab_play_multiple === null
    ? null
    : t("mercariLeads.multipleValue", {
      multiple: new Intl.NumberFormat(language === "ja" ? "ja-JP" : "en-US", {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }).format(lead.slab_play_multiple),
    });
  const costs = {
    floor: formatUsd(lead.slab_floor_usd),
    selling: formatUsd(lead.slab_selling_cost_usd),
    grading: formatUsd(lead.slab_grading_cost_usd),
    net: formatUsd(lead.slab_net_value_usd),
    landed: formatUsd(lead.landed_ask_usd),
  };
  return (
    <div
      className={`rounded-lg border px-3 py-2 ${unverified ? SLAB_UNVERIFIED_CLASS : SLAB_PLAY_CLASS}`}
      data-testid="mercari-lead-slab-play"
    >
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-2xl font-semibold tabular-nums">
          {t("mercariLeads.slab.profit", { profit: formatUsd(lead.slab_play_profit_usd) })}
        </span>
        <span className="text-xs">
          {multiple === null ? t("mercariLeads.slab.profitHint") : t("mercariLeads.slab.profitHintMultiple", { multiple })}
        </span>
      </div>
      {unverified && (
        <p className="mt-1 text-sm font-medium" data-testid="mercari-lead-slab-unverified">{t("mercariLeads.slab.unverified")}</p>
      )}
      {lead.kept_for !== null && (
        <p className="mt-1 text-xs" data-testid="mercari-lead-slab-kept">{t("mercariLeads.slab.kept")}</p>
      )}
      <p className="mt-1 text-xs">{floorLine}</p>
      <p className="text-xs tabular-nums" data-testid="mercari-lead-slab-math">
        {lead.slab_grading_service_level !== null
          && lead.slab_grading_business_days_min !== null && lead.slab_grading_business_days_max !== null
          ? t("mercariLeads.slab.mathLevel", {
            ...costs,
            level: lead.slab_grading_service_level,
            min: lead.slab_grading_business_days_min,
            max: lead.slab_grading_business_days_max,
          })
          : lead.slab_grading_days === null
            ? t("mercariLeads.slab.math", costs)
            : t("mercariLeads.slab.mathDays", { ...costs, days: lead.slab_grading_days })}
      </p>
    </div>
  );
}

function LeadCard({
  lead,
  feedLane,
  actor,
  onActed,
  loadGroup,
}: {
  lead: MercariLead;
  feedLane: MercariFeedLane;
  actor: MercariLeadActor;
  onActed: (action: MercariLeadAction, reason: string) => void;
  loadGroup: MercariLeadGroupLoader;
}) {
  const { t, language } = useTranslation();
  const [expanded, setExpanded] = useState(false);

  // Listings live in Japan, so times are pinned to JST like the Arrivals tab
  // rather than rendered in the viewer's local zone.
  const dateTime = (value: string | null) => {
    if (value === null) return t("mercari.unknownTime");
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return t("mercari.unknownTime");
    return new Intl.DateTimeFormat(language === "ja" ? "ja-JP" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Tokyo",
    }).format(parsed);
  };

  const age = (hours: number) => {
    if (hours < 1) return unbroken(t("mercariLeads.ageUnderHour"));
    if (hours < 48) return unbroken(t("mercariLeads.ageHours", { hours: Math.floor(hours) }));
    return unbroken(t("mercariLeads.ageDays", { days: Math.floor(hours / 24) }));
  };

  const multipleText = (value: number) => t("mercariLeads.multipleValue", {
    multiple: new Intl.NumberFormat(language === "ja" ? "ja-JP" : "en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value),
  });

  const cardLabel = `${lead.regional_name} (${lead.set_code}${isUnknown(lead.card_number) ? "" : ` ${lead.card_number}`})`;
  // Another grader's slab, valued cracked (#3313), priced or unpriced.
  const crack = isCrackLead(lead);
  const holderLabel = crack
    ? t("mercariLeads.crack.badge")
    : lead.holder_hint === "psa_unknown"
      ? t("mercariLeads.psaGradeUnread")
      : lead.title_psa_grade !== null
        ? t("mercari.psaGrade", { grade: lead.title_psa_grade })
        : t("mercari.raw");
  const unpricedKey = UNPRICED_KEYS[lead.unpriced_reason ?? ""];
  const unpricedReason = unpricedKey
    ? t(unpricedKey, { grade: lead.title_psa_grade ?? "" })
    : t("mercariLeads.unpricedReasonOther", { reason: lead.unpriced_reason ?? "" });
  const unpricedText = lead.value_sample_count > 0
    ? `${unpricedReason} (${t("mercariLeads.salesFound", { count: lead.value_sample_count })})`
    : unpricedReason;
  const basisKey = VALUE_BASIS_KEYS[lead.value_basis];
  const basis = basisKey ? t(basisKey) : t("mercariLeads.valueBasisOther", { basis: lead.value_basis });
  // A raw row priced below Near Mint, at a ladder step (#2905), shows its
  // Near Mint value beneath.
  const ladderStep = isLadderStep(lead.value_condition) ? lead.value_condition : null;
  const ladderTier = ladderStep === null ? "" : t(LADDER_STEP_KEYS[ladderStep]);
  const belowNearMint = ladderStep !== null;
  const valueHolder = lead.value_psa_grade !== null && lead.value_psa_grade > 0
    ? t("mercariLeads.valueAtGrade", { grade: lead.value_psa_grade })
    : ladderStep !== null
      ? t("mercariLeads.valueLadder", { tier: ladderTier, share: LADDER_SHARE[ladderStep] })
      : t("mercariLeads.valueRaw");
  const withheldText = lead.multiple_withheld_reason === null
    ? null
    : lead.multiple_withheld_reason === "psa_thin_comps"
      ? t(lead.value_sample_count === 1 ? "mercariLeads.withheld.psa_thin_comps_one" : "mercariLeads.withheld.psa_thin_comps", {
        count: lead.value_sample_count,
        grade: lead.title_psa_grade ?? "",
      })
      : t(WITHHELD_KEYS[lead.multiple_withheld_reason]);
  // A priced crack row's raw Near Mint value against the PSA price that caps
  // it: the cap binds when it is at or under the raw value.
  const crackCapText = crack && lead.nm_value_usd !== null && lead.crack_cap_usd !== null && lead.crack_cap_psa_grade !== null
    ? t(cents(lead.crack_cap_usd) <= cents(lead.nm_value_usd) ? "mercariLeads.crack.capBound" : "mercariLeads.crack.capUnder", {
      nm: formatUsd(lead.nm_value_usd),
      basis,
      grade: lead.crack_cap_psa_grade,
      cap: formatUsd(lead.crack_cap_usd),
    })
    : null;
  const crossCheck = crossCheckNote(lead);
  // On a crack row the cap may price it under the lower source, so a
  // disagreement says the raw value took the lower, not the row.
  const disagreeKey: TranslationKey = crack ? "mercariLeads.crack.crossCheckDisagree" : "mercariLeads.crossCheck.disagree";
  const crossCheckText = crossCheck === null
    ? null
    : crossCheck.kind === "agree" || crossCheck.kind === "disagree"
      ? t(crossCheck.kind === "agree" ? "mercariLeads.crossCheck.agree" : disagreeKey, {
        ebay: formatUsd(crossCheck.ebayUsd),
        ebaySales: crossCheck.ebaySales,
        tcgplayer: formatUsd(crossCheck.tcgplayerUsd),
        tcgplayerSales: crossCheck.tcgplayerSales,
      })
      : crossCheck.kind === "thin"
        ? t("mercariLeads.crossCheck.thin", { ebaySales: crossCheck.ebaySales, tcgplayerSales: crossCheck.tcgplayerSales })
        : t(crossCheck.kind === "ebay_only" ? "mercariLeads.crossCheck.ebayOnly" : "mercariLeads.crossCheck.tcgplayerOnly");
  const listedKey: TranslationKey = lead.source_created_at ? "mercariLeads.listedAgo" : "mercariLeads.firstSeenAgo";
  const setLabel = lead.set_name ? `${lead.set_name} (${lead.set_code})` : lead.set_code;
  const releaseInfo = setAge(lead.set_release_date);
  const releaseDate = releaseInfo ? formatDate(lead.set_release_date, language) : "";
  // Edition and finish come from the typed axes, never from misc_info alone.
  const variant = pokemonVariantLabel(lead);
  const tierKey = MATCH_TIER_KEYS[lead.match_tier];
  // A refused title whose photo 1 named the printing (backend #2937).
  const photoIdentified = lead.match_tier === "photo_identity";
  const photo = photoStatus(lead);
  // An auction (backend #2436): its shown price is the current bid, so the card
  // leads with the highest bid that still clears the bars, then the bid, the
  // bid count and the end, each said to be unknown when no scan read it. Hours
  // to the end are taken at read time, as every age on the card is.
  const auction = lead.listing_format === "auction";
  const maxBid = lead.auction_max_bid_jpy;
  const bidsText = lead.auction_bid_count === null
    ? t("mercariLeads.auction.bidsUnknown")
    : t(lead.auction_bid_count === 1 ? "mercariLeads.auction.bidsOne" : "mercariLeads.auction.bids", { count: lead.auction_bid_count });
  const endText = lead.auction_ends_at === null
    ? t("mercariLeads.auction.endUnknown")
    : lead.auction_ended
      ? t("mercariLeads.auction.ended", { date: dateTime(lead.auction_ends_at) })
      : t("mercariLeads.auction.ends", {
        date: dateTime(lead.auction_ends_at),
        in: age(Math.max(0, hoursUntilAtRead(lead, lead.auction_ends_at))),
      });
  const markLost = auction && lead.auction_last_seen_at !== null
    && Date.parse(lead.auction_last_seen_at) < Date.parse(lead.observed_at);
  // How old the value's newest sale is, so a value that has not moved in
  // weeks reads as such (#2517).
  const valueAge = lead.value_age_days === null
    ? null
    : lead.value_age_days <= 0
      ? t("mercariLeads.valueAge.today")
      : lead.value_age_days === 1
        ? t("mercariLeads.valueAge.oneDay")
        : t("mercariLeads.valueAge.days", { days: lead.value_age_days });
  const staleValue = lead.value_age_days !== null && lead.value_age_days > STALE_VALUE_DAYS;
  // The never-a-deal screen of an unpriced row and the price it weighed.
  const screenSource = lead.screen_evidence_source === null
    ? ""
    : lead.screen_evidence_source.startsWith("sold:")
      ? t("mercariLeads.screen.source.sold", {
        platform: SALE_PLATFORM_NAMES[lead.screen_evidence_source.slice(5)] ?? lead.screen_evidence_source.slice(5),
      })
      : SCREEN_SOURCE_NAMES[lead.screen_evidence_source] ?? lead.screen_evidence_source;
  const screenParams = {
    multiplier: lead.screen_multiplier ?? 2,
    evidence: lead.screen_evidence_usd === null ? "" : formatUsd(lead.screen_evidence_usd),
    source: screenSource,
    date: lead.screen_evidence_as_of === null ? t("mercari.unknownTime") : unbroken(formatDate(lead.screen_evidence_as_of, language)),
  };
  // An unpriced crack row is screened against the crack bars (#3313): one
  // with a raw value at that value, or at its Card Ladder PSA price when that
  // is lower, never at a multiple of a price on file, because the rule can
  // never value it higher; one with none at the usual multiple of its best
  // price on file. The crack wording applies only on a crack basis.
  const crackScreen: "raw" | "capped" | "none" | null = !crack
    ? null
    : lead.screen_evidence_source === CRACK_SCREEN_SOURCE
      ? "raw"
      : lead.screen_evidence_source === CRACK_CAPPED_SCREEN_SOURCE ? "capped" : "none";
  const neverClearsKey: TranslationKey = crackScreen === "raw"
    ? "mercariLeads.crack.screenNeverClears"
    : crackScreen === "capped"
      ? "mercariLeads.crack.screenNeverClearsCapped"
      : crackScreen === "none" ? "mercariLeads.crack.screenNeverClearsNoRaw" : "mercariLeads.screen.neverClearsNote";
  const mayClearKey: TranslationKey = crackScreen === "raw"
    ? "mercariLeads.crack.screenMayClear"
    : crackScreen === "capped"
      ? "mercariLeads.crack.screenMayClearCapped"
      : crackScreen === "none" ? "mercariLeads.crack.screenMayClearNoRaw" : "mercariLeads.screen.mayClearNote";
  const screenNote = lead.screen_result === "never_clears"
    ? t(neverClearsKey, screenParams)
    : lead.screen_result === "may_clear"
      ? t(mayClearKey, screenParams)
      : lead.screen_result === "no_evidence"
        ? t("mercariLeads.screen.noEvidenceNote")
        : null;
  const group = lead.group;
  return (
    <Card className="min-w-0" data-testid="mercari-lead-card">
      <CardHeader className="space-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {auction && (
            <Badge
              variant="outline"
              className={`h-auto gap-1 px-2 py-0.5 text-sm font-semibold ${lead.auction_ended ? AUCTION_ENDED_CLASS : AUCTION_CLASS}`}
              data-testid="mercari-lead-auction"
            >
              <Gavel className="size-3.5" aria-hidden="true" />
              {t(lead.auction_ended ? "mercariLeads.auction.badgeEnded" : "mercariLeads.auction.badge")}
            </Badge>
          )}
          <Badge
            variant="outline"
            className={`h-auto gap-1 px-2 py-0.5 text-sm font-semibold ${ageClass(lead.listing_age_hours)}`}
            data-testid="mercari-lead-age"
          >
            <Clock className="size-3.5" aria-hidden="true" />
            {t(listedKey, { age: age(lead.listing_age_hours) })}
          </Badge>
          {/* Every lead is a fresh lead-scan row now, so only the exception is named. */}
          {lead.source_kind !== "lead_scan" && (
            <Badge variant="outline" className="text-muted-foreground" data-testid="mercari-lead-source">
              {t(SOURCE_KIND_KEYS[lead.source_kind])}
            </Badge>
          )}
          <Badge variant="outline" className={photo.className} data-testid="mercari-lead-photo">
            {t(photo.key)}
          </Badge>
          {photoIdentified && (
            <Badge
              variant="outline"
              className="border-sky-500/50 bg-sky-500/10 text-sky-800 dark:text-sky-200"
              title={t("mercariLeads.photoIdentity.hint")}
              data-testid="mercari-lead-photo-identity"
            >
              {t("mercariLeads.photoIdentity.badge")}
            </Badge>
          )}
          {crack ? (
            <Badge
              variant="outline"
              className={CRACK_CLASS}
              title={t("mercariLeads.crack.hint")}
              data-testid="mercari-lead-crack"
            >
              {holderLabel}
            </Badge>
          ) : (
            <Badge variant="outline">{holderLabel}</Badge>
          )}
          {lead.slab_play_state !== null && (
            <Badge
              variant="outline"
              className={lead.slab_play_state === "play" ? SLAB_PLAY_CLASS : SLAB_UNVERIFIED_CLASS}
              data-testid="mercari-lead-slab-badge"
            >
              {t(lead.slab_play_state === "play" ? "mercariLeads.slab.badge" : "mercariLeads.slab.badgeUnverified")}
            </Badge>
          )}
          {lead.screen_result === "never_clears" && (
            <Badge variant="outline" className={SCREENED_CLASS} data-testid="mercari-lead-screened">
              {t("mercariLeads.screen.never_clears")}
            </Badge>
          )}
          {lead.source_status !== "ON_SALE" && (
            <Badge variant="outline" className="border-red-500/50 bg-red-500/10 text-red-800 dark:text-red-200">
              {t(STATUS_KEYS[lead.source_status])}
            </Badge>
          )}
          {lead.dismissed && <Badge variant="outline">{t("mercari.dismissed")}</Badge>}
          {/* A fresh lead's request is its queued badge; a cold-crawl lead's is recorded only. */}
          {lead.source_kind === "cold_crawl" && lead.photo_check_requested && (
            <Badge variant="outline">{t("mercariLeads.photoCheckRequested")}</Badge>
          )}
        </div>
        <CardTitle className="min-w-0 break-words text-base leading-snug">
          {/* A one-line title still gets a 44px target on a phone. */}
          <a
            href={lead.canonical_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:min-h-0"
          >
            <span>
              {lead.sanitized_title}
              <ExternalLink className="ml-1 inline size-3.5 align-baseline text-muted-foreground" aria-hidden="true" />
            </span>
          </a>
        </CardTitle>
        <CardDescription className="break-words">
          {t("mercariLeads.observed")}: {dateTime(lead.observed_at)} ({t("mercariLeads.observedAgo", { age: age(lead.observed_age_hours) })})
          {lead.on_sale_confirmed_at !== null && (
            <span className="block" data-testid="mercari-lead-on-sale-confirmed">
              {t("mercariLeads.onSaleConfirmed")}: {dateTime(lead.on_sale_confirmed_at)} ({t("mercariLeads.observedAgo", { age: age(hoursAtRead(lead, lead.on_sale_confirmed_at)) })})
            </span>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="rounded-lg border bg-muted/30 px-3 py-2" data-testid="mercari-lead-multiple">
          {auction ? (
            <div className="space-y-1" data-testid="mercari-lead-auction-summary">
              {maxBid !== null ? (
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-2xl font-semibold tabular-nums" data-testid="mercari-lead-max-bid">
                    {formatJpy(maxBid)}
                  </span>
                  <span className="text-xs text-muted-foreground" data-testid="mercari-lead-max-bid-hint">
                    {t(crack ? "mercariLeads.crack.maxBidHint" : "mercariLeads.auction.maxBidHint")}
                  </span>
                </div>
              ) : lead.lane === "unpriced" ? (
                <p className="text-sm">
                  <span className="text-muted-foreground">{t("mercariLeads.unpriced")}: </span>
                  {unpricedText}
                </p>
              ) : (
                <p className="text-sm">{withheldText ?? t("mercariLeads.auction.noMaxBid")}</p>
              )}
              <p className="text-sm">
                <span className="text-muted-foreground">{t("mercariLeads.auction.currentBid")}: </span>
                <span className="font-medium tabular-nums">{formatJpy(lead.ask_jpy)}</span>
                {maxBid !== null && (
                  <span className="text-muted-foreground">
                    {" · "}
                    {maxBid > lead.ask_jpy
                      ? t("mercariLeads.auction.headroom", { jpy: formatJpy(maxBid - lead.ask_jpy) })
                      : t("mercariLeads.auction.atMax")}
                  </span>
                )}
              </p>
              {maxBid !== null && withheldText !== null && (
                <p className="text-xs text-muted-foreground">{withheldText}</p>
              )}
              <p className="text-xs text-muted-foreground" data-testid="mercari-lead-auction-facts">
                <span className="whitespace-nowrap">{bidsText}</span>
                {" · "}
                {endText}
              </p>
            </div>
          ) : lead.multiple !== null ? (
            <>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className={`text-2xl font-semibold tabular-nums ${lead.multiple >= 2 ? "text-emerald-700 dark:text-emerald-300" : ""}`}>
                  {multipleText(lead.multiple)}
                </span>
                <span className="text-xs text-muted-foreground">
                  {ladderStep !== null
                    ? t("mercariLeads.multipleHintLadder", { tier: ladderTier })
                    : t("mercariLeads.multipleHint")}
                </span>
              </div>
              {crack && (
                <p className="mt-1 text-xs text-muted-foreground" data-testid="mercari-lead-crack-bars">
                  {t("mercariLeads.crack.bars")}
                </p>
              )}
            </>
          ) : withheldText !== null ? (
            <p className="text-sm">{withheldText}</p>
          ) : lead.kept_for !== null && lead.net_value_usd !== null ? (
            <p className="text-sm" data-testid="mercari-lead-raw-nets-nothing">
              {t("mercariLeads.slab.rawNetsNothing", { net: formatUsd(lead.net_value_usd) })}
            </p>
          ) : (
            <p className="text-sm">
              <span className="text-muted-foreground">{t("mercariLeads.unpriced")}: </span>
              {unpricedText}
            </p>
          )}
          {lead.lane === "unpriced" && lead.other_listings > 0 && (
            <p className="mt-1 text-sm">
              <span className="font-medium">
                {t(lead.other_listings === 1 ? "mercariLeads.otherListingsOne" : "mercariLeads.otherListings", { count: lead.other_listings })}
              </span>
              <span className="text-muted-foreground">
                {" · "}
                {/* A crack row stands for the slabs of its card unpriced for the same reason, whatever the seller's condition. */}
                {t(crack
                  ? auction ? "mercariLeads.crack.auctionOtherListingsHint" : "mercariLeads.crack.otherListingsHint"
                  : auction ? "mercariLeads.auction.otherListingsHint" : "mercariLeads.otherListingsHint")}
              </span>
            </p>
          )}
          {screenNote !== null && (
            <p className="mt-1 text-xs text-muted-foreground" data-testid="mercari-lead-screen-note">{screenNote}</p>
          )}
          {group !== null && group.rows > 1 && (
            <div className="mt-2" data-testid="mercari-lead-group">
              <Button
                type="button"
                variant="outline"
                className="h-auto min-h-11 max-w-full whitespace-normal text-left sm:min-h-8"
                aria-expanded={expanded}
                onClick={() => setExpanded((open) => !open)}
              >
                {expanded
                  ? t("mercariLeads.group.hide")
                  : t("mercariLeads.group.more", { count: group.rows - 1, range: askRange(group) })}
              </Button>
              {group.listings > group.rows && (
                <p className="mt-1 text-xs text-muted-foreground">{t("mercariLeads.group.listings", { count: group.listings })}</p>
              )}
              {expanded && <GroupMembers lead={lead} group={group} feedLane={feedLane} loadGroup={loadGroup} />}
            </div>
          )}
        </div>
        <SlabPlay lead={lead} />
        <div className="grid min-w-0 grid-cols-[5rem_1fr] gap-3 sm:grid-cols-[7rem_1fr]">
          <div className="flex aspect-[3/4] min-w-0 items-center justify-center overflow-hidden rounded-lg border bg-muted">
            {lead.image_url ? (
              <img
                src={previewURL(lead.image_url)}
                alt={t("mercari.imageAlt", { card: cardLabel })}
                className="h-full w-full object-contain"
                loading="lazy"
              />
            ) : (
              <Info className="size-5 text-muted-foreground" aria-hidden="true" />
            )}
          </div>
          <dl className="min-w-0 space-y-1.5 text-sm">
            <div>
              <dt className="text-muted-foreground">{t("mercariLeads.card")}</dt>
              <dd className="break-words">
                <span className="font-medium">{lead.regional_name}</span>
                {lead.english_name && lead.english_name !== lead.regional_name ? ` · ${lead.english_name}` : ""}
                <br />
                {setLabel}
                {isUnknown(lead.card_number) ? "" : ` ${lead.card_number}`}
                {variant ? <>{" · "}<span className="whitespace-nowrap">{variant}</span></> : null}
              </dd>
              {releaseInfo ? (
                <dd
                  className={`text-xs ${releaseInfo.tier === "new" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`}
                  data-testid="mercari-lead-set-age"
                >
                  {t("mercariLeads.setReleased", { date: releaseDate })}
                  {releaseInfo.tier === "new"
                    ? ` · ${t("mercariLeads.setNew", { weeks: releaseInfo.weeks })}`
                    : releaseInfo.tier === "recent"
                      ? ` · ${t("mercariLeads.setRecent", { months: releaseInfo.months })}`
                      : ""}
                </dd>
              ) : null}
              <dd className="text-xs text-muted-foreground" data-testid="mercari-lead-match">
                {photoIdentified
                  ? t("mercariLeads.photoIdentity.matched")
                  : t("mercariLeads.matchedBy", {
                      tier: tierKey ? t(tierKey) : lead.match_tier,
                    })}
              </dd>
              {lead.card_resolution === "unresolved" && (
                <dd className="text-xs text-muted-foreground">{t("mercariLeads.unresolved")}</dd>
              )}
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">{t(auction ? "mercariLeads.auction.currentBid" : "mercari.ask")}</dt>
              <dd className="font-medium">
                {formatJpy(lead.ask_jpy)}
                {lead.shipping_added_jpy > 0 ? ` ${t("mercariLeads.shippingAdded", { jpy: formatJpy(lead.shipping_added_jpy) })}` : ""}
                {" · "}
                {t("mercariLeads.landed", { usd: formatUsd(lead.landed_ask_usd) })}
              </dd>
              {lead.buyer_pays_shipping && (
                <dd>
                  <Badge variant="outline" className="border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-200">
                    {t("mercariLeads.buyerPaysShipping")}
                  </Badge>
                </dd>
              )}
              {markLost && lead.auction_last_seen_at !== null && (
                <dd className="basis-full text-xs text-muted-foreground" data-testid="mercari-lead-auction-mark-lost">
                  {t("mercariLeads.auction.markLost", { age: age(hoursAtRead(lead, lead.auction_last_seen_at)) })}
                </dd>
              )}
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">{t("mercari.sellerCondition")}</dt>
              <dd>{t(SELLER_CONDITION_KEYS[lead.seller_condition_id])}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("mercariLeads.value")}</dt>
              {lead.value_usd !== null ? (
                <>
                  <dd data-testid="mercari-lead-value-line">
                    <span className="font-medium">{formatUsd(lead.value_usd)}</span>
                    {" · "}
                    {/* A crack row's value is its raw value or its PSA cap, so the line names the sale, and the cap line beneath names both. */}
                    {crack ? t("mercariLeads.crack.value") : t("mercariLeads.valueLine", { basis, holder: valueHolder })}
                  </dd>
                  {crackCapText !== null && (
                    <dd className="text-pretty text-xs text-muted-foreground" data-testid="mercari-lead-crack-cap">
                      {crackCapText}
                    </dd>
                  )}
                  {belowNearMint && lead.nm_value_usd !== null && (
                    <dd className="text-xs text-muted-foreground" data-testid="mercari-lead-nm-value">
                      {t("mercariLeads.nmValue", { value: formatUsd(lead.nm_value_usd) })}
                    </dd>
                  )}
                  <dd className="text-xs text-muted-foreground" data-testid="mercari-lead-evidence">
                    {lead.value_window_days !== null
                      ? t(lead.value_sample_count === 1 ? "mercariLeads.valueEvidenceOne" : "mercariLeads.valueEvidence", {
                        count: lead.value_sample_count,
                        days: lead.value_window_days,
                        date: unbroken(formatDate(lead.value_as_of, language)),
                      })
                      : t(lead.value_sample_count === 1 ? "mercariLeads.valueEvidenceNoWindowOne" : "mercariLeads.valueEvidenceNoWindow", {
                        count: lead.value_sample_count,
                        date: unbroken(formatDate(lead.value_as_of, language)),
                      })}
                  </dd>
                  {crossCheck !== null && (
                    <dd
                      className={`text-pretty text-xs ${crossCheck.kind === "disagree" ? `font-medium ${STALE_VALUE_CLASS}` : "text-muted-foreground"}`}
                      data-testid="mercari-lead-cross-check"
                      data-cross-check={crossCheck.kind}
                    >
                      {crossCheckText}
                    </dd>
                  )}
                  {valueAge !== null && (
                    <dd
                      className={`text-xs ${staleValue ? `font-medium ${STALE_VALUE_CLASS}` : "text-muted-foreground"}`}
                      data-testid="mercari-lead-value-age"
                    >
                      {t(staleValue ? "mercariLeads.valueAge.stale" : "mercariLeads.valueAge.fresh", { age: valueAge })}
                    </dd>
                  )}
                  {lead.net_value_usd !== null && (
                    <dd className="text-xs text-muted-foreground">
                      {lead.selling_cost_usd !== null
                        ? t("mercariLeads.netValueDetail", {
                          net: formatUsd(lead.net_value_usd),
                          costs: formatUsd(lead.selling_cost_usd),
                        })
                        : t("mercariLeads.netValue", { net: formatUsd(lead.net_value_usd) })}
                    </dd>
                  )}
                </>
              ) : (
                <dd className="text-muted-foreground">
                  {lead.holder_hint === "psa_unknown"
                    ? t("mercariLeads.noValuePsaUnread")
                    : t("mercariLeads.noValue")}
                </dd>
              )}
            </div>
          </dl>
        </div>
        {lead.photo_check_state === "conflict" && (
          <div className="grid min-w-0 grid-cols-[3.5rem_1fr] gap-3 rounded-lg border border-red-500/40 bg-red-500/5 p-2" data-testid="mercari-lead-photo-card">
            <div className="flex aspect-[3/4] min-w-0 items-center justify-center overflow-hidden rounded border bg-muted">
              {lead.photo_image_url ? (
                <img
                  src={previewURL(lead.photo_image_url)}
                  alt={t("mercariLeads.photoCardAlt", { card: lead.photo_regional_name ?? "" })}
                  className="h-full w-full object-contain"
                  loading="lazy"
                />
              ) : (
                <Camera className="size-4 text-muted-foreground" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 text-sm">
              <p className="text-muted-foreground">{t("mercariLeads.photoCard")}</p>
              <p className="break-words">
                {lead.photo_regional_name !== null ? (
                  <>
                    <span className="font-medium">{lead.photo_regional_name}</span>
                    {lead.photo_english_name && lead.photo_english_name !== lead.photo_regional_name ? ` · ${lead.photo_english_name}` : ""}
                    {lead.photo_set_code ? ` · ${lead.photo_set_code}` : ""}
                    {isUnknown(lead.photo_card_number) ? "" : ` ${lead.photo_card_number}`}
                  </>
                ) : lead.photo_source_card_uid !== null ? (
                  t("mercariLeads.photoCardUnresolved")
                ) : lead.source_kind === "lead_scan" && lead.photo_psa_grade !== null ? (
                  t("mercariLeads.photoCardOtherGrade")
                ) : (
                  t("mercariLeads.photoCardNone")
                )}
                {lead.photo_psa_grade !== null ? ` · ${t("mercari.psaGrade", { grade: lead.photo_psa_grade })}` : ""}
              </p>
            </div>
          </div>
        )}
        {photo.note !== null && (
          <p className="text-xs text-muted-foreground" data-testid="mercari-lead-photo-note">
            {t(photo.note)}
          </p>
        )}
        {lead.photo_checked_at !== null && (
          <p className="text-xs text-muted-foreground" data-testid="mercari-lead-photo-checked">
            {t("mercariLeads.photoChecked")}: {dateTime(lead.photo_checked_at)} ({t("mercariLeads.observedAgo", { age: age(hoursAtRead(lead, lead.photo_checked_at)) })})
          </p>
        )}
        {lead.dismissed && lead.latest_lead_action_reason && (
          <p className="text-sm text-muted-foreground">
            {t("mercari.dismissedBecause", { reason: lead.latest_lead_action_reason })}
          </p>
        )}
        <LeadActions
          lead={lead}
          actor={actor}
          onActed={onActed}
        />
      </CardContent>
    </Card>
  );
}

function readFiltersFromUrl(base: MercariLeadFilters): MercariLeadFilters {
  return {
    ...base,
    lane: parseMercariLaneParam(readUrlParam(MERCARI_LANE_PARAM)) ?? DEFAULT_MERCARI_LANE,
    format: parseMercariFormatParam(readUrlParam(MERCARI_FORMAT_PARAM)) ?? DEFAULT_MERCARI_FORMAT,
    sort: parseMercariSortParam(readUrlParam(MERCARI_SORT_PARAM)) ?? DEFAULT_MERCARI_SORT,
  };
}

export default function MercariLeadsView({
  loader = loadMercariLeads,
  actor = recordMercariLeadAction,
  groupLoader = loadMercariLeadGroup,
  headerAside,
}: {
  loader?: MercariLeadsLoader;
  actor?: MercariLeadActor;
  groupLoader?: MercariLeadGroupLoader;
  // Shown beside the title, or beneath it where the two do not fit on one
  // row: the Mercari tab puts the feed's freshness line here.
  headerAside?: ReactNode;
}) {
  const { t, language } = useTranslation();
  // Lane and sort are leaf URL params (?lane=, ?sort=) so one lane can be
  // linked and bookmarked; the defaults stay out of the URL.
  const [filters, setFilters] = useState<MercariLeadFilters>(() => readFiltersFromUrl(DEFAULT_LEAD_FILTERS));
  const [leads, setLeads] = useState<MercariLead[]>([]);
  const [nextCursor, setNextCursor] = useState<MercariLeadCursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<Error | null>(null);
  const requestGeneration = useRef(0);

  const sort = effectiveSort(filters);

  useEffect(() => {
    writeUrlParam(MERCARI_LANE_PARAM, filters.lane === DEFAULT_MERCARI_LANE ? null : filters.lane);
    writeUrlParam(MERCARI_FORMAT_PARAM, filters.format === DEFAULT_MERCARI_FORMAT ? null : filters.format);
    // Each feed's first sort is its default, so it stays out of the URL.
    writeUrlParam(MERCARI_SORT_PARAM, filters.sort === sortsFor(filters.format, filters.lane)[0] ? null : filters.sort);
  }, [filters.lane, filters.format, filters.sort]);

  useEffect(() => {
    const onPop = () => setFilters((current) => readFiltersFromUrl(current));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const load = useCallback(async (
    requested: MercariLeadFilters,
    cursor: MercariLeadCursor | null,
    append: boolean,
  ) => {
    const generation = ++requestGeneration.current;
    if (append) {
      setLoadingMore(true);
      setLoadMoreError(null);
    } else {
      setLoading(true);
      setError(null);
      setLoadMoreError(null);
      setLeads([]);
      setNextCursor(null);
    }
    try {
      const page = await loader({ ...requested, sort: effectiveSort(requested) }, cursor);
      if (requestGeneration.current !== generation) return;
      setLeads((current) => {
        if (!append) return page.leads;
        const seen = new Set(current.map((lead) => lead.external_item_id));
        return [
          ...current,
          ...page.leads.filter((lead) => {
            if (seen.has(lead.external_item_id)) return false;
            seen.add(lead.external_item_id);
            return true;
          }),
        ];
      });
      setNextCursor(page.nextCursor);
    } catch (reason) {
      if (requestGeneration.current !== generation) return;
      const failure = asError(reason);
      if (append) setLoadMoreError(failure);
      else setError(failure);
    } finally {
      if (requestGeneration.current === generation) {
        if (append) setLoadingMore(false);
        else setLoading(false);
      }
    }
  }, [loader]);

  useEffect(() => {
    void load(filters, null, false);
  }, [filters, load]);

  const change = (patch: Partial<MercariLeadFilters>) => setFilters((current) => ({ ...current, ...patch }));

  const markActed = useCallback((externalItemId: string, action: MercariLeadAction, reason: string) => {
    const actedAt = new Date().toISOString();
    // The view reads the latest action, so a photo-check request after a
    // dismissal brings the lead back, and the local row says the same.
    setLeads((current) => current.map((lead) => (
      lead.external_item_id === externalItemId
        ? {
          ...lead,
          latest_lead_action: action,
          latest_lead_action_reason: reason || null,
          latest_lead_action_at: actedAt,
          dismissed: action === "dismissed",
          photo_check_requested: action === "photo_check_requested",
        }
        : lead
    )));
  }, []);

  // When the values were computed: one daily refresh for the whole page, so
  // it is said once, aged on the view's clock as every age is.
  const computedFrom = leads.find((lead) => lead.value_refreshed_at !== null) ?? null;
  const valuesComputedAt = computedFrom === null || computedFrom.value_refreshed_at === null
    ? null
    : {
      date: new Intl.DateTimeFormat(language === "ja" ? "ja-JP" : "en-US", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Tokyo",
      }).format(new Date(computedFrom.value_refreshed_at)),
      age: (() => {
        const hours = hoursAtRead(computedFrom, computedFrom.value_refreshed_at);
        if (hours < 1) return t("mercariLeads.ageUnderHour");
        if (hours < 48) return t("mercariLeads.ageHours", { hours: Math.floor(hours) });
        return t("mercariLeads.ageDays", { days: Math.floor(hours / 24) });
      })(),
    };
  // The screen's multiplier, as the page's rows record it.
  const screenMultiplier = leads.find((lead) => lead.screen_multiplier !== null)?.screen_multiplier ?? 2;

  return (
    <section className="mx-auto w-full max-w-6xl min-w-0 space-y-4" aria-labelledby="mercari-leads-title">
      <div className="space-y-1">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h1 id="mercari-leads-title" className="text-xl font-semibold sm:text-2xl">
            {t("mercariLeads.title")}
          </h1>
          {headerAside}
        </div>
        <p className="max-w-3xl text-sm text-muted-foreground">
          {t("mercariLeads.subtitle")}
        </p>
      </div>

      <div className="min-w-0 space-y-3 rounded-xl border bg-card p-3">
        <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-start lg:justify-between">
          {/* Auctions are a feed of their own, never ranked against fixed-price leads. */}
          <ChoiceGroup
            label={t("mercariLeads.formatLabel")}
            options={MERCARI_LEAD_FORMATS}
            value={filters.format}
            labelFor={(format) => t(FORMAT_KEYS[format])}
            onChange={(format) => {
              // Slab plays are fixed price only, so an auction feed leaves them.
              const lane = format === "auction" && filters.lane === "slab_play" ? DEFAULT_MERCARI_LANE : filters.lane;
              change({ format, lane, sort: sortsFor(format, lane)[0] });
            }}
          />
          <ChoiceGroup
            label={t("mercariLeads.laneLabel")}
            options={MERCARI_FEED_LANES}
            value={filters.lane}
            labelFor={(lane) => t(LANE_KEYS[lane])}
            disabled={(lane) => lane === "slab_play" && filters.format === "auction"}
            onChange={(lane) => {
              const offered = sortsFor(filters.format, lane);
              change({ lane, sort: offered.includes(filters.sort) ? filters.sort : offered[0] });
            }}
          />
          <ChoiceGroup
            label={t("mercariLeads.sortLabel")}
            options={sortsFor(filters.format, filters.lane)}
            value={sort}
            labelFor={(option) => t(SORT_KEYS[option])}
            disabled={(option) => filters.format === "fixed_price" && filters.lane === "unpriced" && option === "multiple"}
            onChange={(option) => change({ sort: option })}
          />
        </div>
        <p className="text-xs text-muted-foreground" data-testid="mercari-lane-hint">
          {t(LANE_HINT_KEYS[filters.lane])}
          {filters.format === "fixed_price" && filters.lane === "unpriced" && sort === "newest" ? ` ${t("mercariLeads.sortUnpricedNote")}` : ""}
          {filters.lane === "unpriced"
            ? ` ${t("mercariLeads.screenHint", { multiplier: screenMultiplier })} ${t("mercariLeads.crack.screenHint", { multiplier: screenMultiplier })}`
            : ""}
        </p>
        <p className="text-xs text-muted-foreground" data-testid="mercari-defaults-hint">
          {t(filters.lane === "slab_play" ? "mercariLeads.defaultsHintSlab" : "mercariLeads.defaultsHint")}
        </p>
        {filters.format === "auction" && (
          <p className="text-xs text-muted-foreground" data-testid="mercari-format-hint">
            {t("mercariLeads.formatHint.auction")}
          </p>
        )}
        <ConditionFilter value={filters.conditions} onChange={(conditions) => change({ conditions })} />
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="min-w-0 space-y-1.5 sm:w-64">
            <Label htmlFor="mercari-lead-photo-filter">{t("mercariLeads.photoFilter")}</Label>
            <select
              id="mercari-lead-photo-filter"
              className="flex h-11 w-full rounded-md border border-input bg-background px-2 text-sm sm:h-8"
              value={filters.photo}
              onChange={(event) => change({ photo: event.target.value as MercariLeadFilters["photo"] })}
            >
              <option value="">{t("mercariLeads.photoAll")}</option>
              {PHOTO_STATES.map((state) => (
                <option key={state} value={state}>{t(PHOTO_KEYS[state])}</option>
              ))}
            </select>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
            <input
              type="checkbox"
              className="size-4"
              checked={filters.includeUnavailable}
              onChange={(event) => change({ includeUnavailable: event.target.checked })}
            />
            {t("mercariLeads.includeUnavailable")}
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
            <input
              type="checkbox"
              className="size-4"
              checked={filters.includeDismissed}
              onChange={(event) => change({ includeDismissed: event.target.checked })}
            />
            {t("mercariLeads.includeDismissed")}
          </label>
          {/* Each toggle shows only where it can change the page: evidence-only
              rows exist in the priced lanes, screened rows in the unpriced one. */}
          {filters.lane !== "unpriced" && filters.lane !== "slab_play" && (
            <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
              <input
                type="checkbox"
                className="size-4"
                checked={filters.includeEvidence}
                onChange={(event) => change({ includeEvidence: event.target.checked })}
              />
              {t("mercariLeads.includeEvidence")}
            </label>
          )}
          {filters.lane === "unpriced" && (
            <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
              <input
                type="checkbox"
                className="size-4"
                checked={filters.includeScreened}
                onChange={(event) => change({ includeScreened: event.target.checked })}
              />
              {t("mercariLeads.includeScreened")}
            </label>
          )}
          {filters.lane === "slab_play" && (
            <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
              <input
                type="checkbox"
                className="size-4"
                checked={filters.includeUnverified}
                onChange={(event) => change({ includeUnverified: event.target.checked })}
              />
              {t("mercariLeads.includeUnverified")}
            </label>
          )}
          <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
            <input
              type="checkbox"
              className="size-4"
              checked={filters.includeShops}
              onChange={(event) => change({ includeShops: event.target.checked })}
            />
            {t("mercariLeads.includeShops")}
          </label>
          <Button
            type="button"
            variant="outline"
            className="h-11 w-full sm:ml-auto sm:h-8 sm:w-auto"
            disabled={loading}
            onClick={() => void load(filters, null, false)}
          >
            <RefreshCw aria-hidden="true" />
            {t("mercariLeads.refresh")}
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex min-h-48 items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
          <LoaderCircle className="size-5 animate-spin" aria-hidden="true" />
          {t("mercariLeads.loading")}
        </div>
      ) : error ? (
        <LoadFailure
          error={error}
          title={t("mercariLeads.errorTitle")}
          onRetry={() => void load(filters, null, false)}
        />
      ) : leads.length === 0 ? (
        <div className="rounded-xl border border-dashed p-8 text-center">
          <p className="font-medium">{t("mercariLeads.emptyTitle")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("mercariLeads.emptyBody")}</p>
        </div>
      ) : (
        <div className="grid min-w-0 gap-4 md:grid-cols-2" data-testid="mercari-lead-list">
          {leads.map((lead) => (
            <LeadCard
              key={lead.external_item_id}
              lead={lead}
              feedLane={filters.lane}
              actor={actor}
              loadGroup={groupLoader}
              onActed={(action, reason) => markActed(lead.external_item_id, action, reason)}
            />
          ))}
        </div>
      )}
      {!loading && !error && leads.length > 0 && (
        <div className="space-y-3">
          {loadMoreError && (
            <LoadFailure
              error={loadMoreError}
              title={t("mercariLeads.moreErrorTitle")}
              onRetry={() => void load(filters, nextCursor, true)}
            />
          )}
          {nextCursor && !loadMoreError && (
            <Button
              className="h-11 w-full sm:w-auto"
              variant="outline"
              disabled={loadingMore}
              onClick={() => void load(filters, nextCursor, true)}
            >
              {loadingMore ? (
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="size-4" aria-hidden="true" />
              )}
              {loadingMore ? t("mercariLeads.loadingMore") : t("mercariLeads.loadMore")}
            </Button>
          )}
          {valuesComputedAt !== null && (
            <p className="text-xs text-muted-foreground" data-testid="mercari-values-computed">
              {t("mercariLeads.valuesComputed", { date: valuesComputedAt.date, age: valuesComputedAt.age })}
            </p>
          )}
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground" role="note">
            <Info className="mt-px size-4 shrink-0" aria-hidden="true" />
            {t("mercariLeads.evidenceNote")}
          </p>
        </div>
      )}
    </section>
  );
}
