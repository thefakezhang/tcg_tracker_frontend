"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { type Game, type PsaMode } from "./GameContext";
import { exitValue, latestSignals, signalForRow, type GradeSignal } from "./grade-signals";
import type { ExitPercentile } from "./ExitBasisContext";
import { selectAllByIds } from "@/lib/supabase/select-all";
import { createSessionCache } from "@/lib/session-cache";
import { externalIdMatches, smartSearchFilters, tokenizeSearchTerm, uidRange } from "@/lib/card-search";
import {
  bestOpportunity,
  parseExitCostProfile,
  type CalculatedDealEconomics,
  type ExitCostProfile,
} from "./deal-economics";
import {
  SOURCE_OPTIONS_VIEW,
  summaryTableForSource,
  type SourceSide,
} from "./source-availability";
import {
  LANE_BROWSER_RPC,
  LANE_SOURCE_OPTIONS_VIEW,
  laneSourceSetsKey,
  type LaneSourceOption,
  type LaneSourceOptions,
  type LaneSourceSets,
} from "./lane-sources";
import {
  japanExclusivitySelectionQueryFilter,
  type JapanExclusivityDimension,
} from "./japan-exclusivity";
import {
  mtgTagColumn,
  mtgTagSelectionQueryFilter,
  type MtgTagDimension,
} from "./mtg-tags";
import {
  applyMtgLanguageQuery,
  mtgSearchLanguageArgs,
  type MtgLanguageFilter,
} from "./mtg-language";
import {
  applyMtgPrintedOnlyInQuery,
  mtgSearchPrintedOnlyInArgs,
  type MtgPrintedOnlyIn,
  type MtgPrintedOnlyInFilter,
} from "./mtg-printed-only-in";
import type { PriceKind } from "@/lib/price-kind";
import { MEASURED_EXIT_EVIDENCE, type ExitEvidence } from "@/lib/exit-evidence";
import {
  pokemonVariantLabel,
  pokemonVariantSearchFilters,
  type PokemonEdition,
  type PokemonFoilTreatment,
  type PokemonVariantProjection,
} from "@/lib/pokemon-variant";

interface JapanExclusivityQueryBuilder {
  eq(column: string, value: boolean): unknown;
  or(filters: string, options?: { referencedTable: string }): unknown;
}

interface SoldEvidenceQueryBuilder {
  eq(column: string, value: string): unknown;
}

interface MeasuredExitQueryBuilder {
  in(column: string, values: readonly string[]): unknown;
}

// Restrict the browse to exits backed by a completed transaction.
//
// best_buy is the EXIT leg, so its kind is what decides whether an ROI is
// evidence or arithmetic over somebody's guess. Collectr and PriceCharting are
// both `valuation` and together are the exit on the great majority of Pokemon
// rows, which is why an unfiltered browse is mostly unactionable for arbitrage.
//
// Keyed on the KIND rather than a list of source names on purpose: a new
// valuation feed is excluded the day it lands, and a new sold feed is included,
// with no edit here. Every summary view the browser reads carries best_buy_kind
// (base, browser_v and the by-source views), so this composes with the
// required-source filter rather than fighting it.
export function applySoldEvidenceQuery<T>(query: T, soldEvidenceOnly: boolean): T {
  if (!soldEvidenceOnly) return query;
  return (query as SoldEvidenceQueryBuilder).eq("best_buy_kind", "sold") as T;
}

// Restrict the browse to exits we have grounds to believe.
//
// This is the stronger sibling of applySoldEvidenceQuery above, and the two
// ask different questions. That one keys on the KIND, so it excludes
// estimates - but it admits every completed sale, including the 78,279 where
// nothing shows the printing still trades. Its promise of "backed by a
// completed transaction" is true and insufficient: a sale from four months ago
// on a card with 189 copies sitting unsold passes it.
//
// This keys on best_buy_evidence (backend 000597) and admits a committed bid
// or a sale with recent volume behind it. Keyed on the evidence rather than a
// source list for the same reason: a new feed is judged the day it lands.
//
// The two compose, and usefully: both on means measured SALES only, excluding
// bids, which is the right screen when the question is "what does this
// actually sell for" rather than "what can I get for it today".
export function applyMeasuredExitQuery<T>(query: T, measuredExitsOnly: boolean): T {
  if (!measuredExitsOnly) return query;
  return (query as MeasuredExitQueryBuilder).in(
    "best_buy_evidence",
    MEASURED_EXIT_EVIDENCE as readonly string[] as string[],
  ) as T;
}

export function applyJapanExclusivityQuery<T>(
  query: T,
  cardDefinitionTable: string,
  selected: ReadonlySet<JapanExclusivityDimension>,
): T {
  let filtered = query as T & JapanExclusivityQueryBuilder;
  const filter = japanExclusivitySelectionQueryFilter(selected);
  for (const column of filter.equalsTrue) {
    filtered = filtered.eq(`${cardDefinitionTable}.${column}`, true) as T & JapanExclusivityQueryBuilder;
  }
  if (filter.anyOfTrue.length > 0) {
    filtered = filtered.or(
      filter.anyOfTrue.map((column) => `${column}.eq.true`).join(","),
      { referencedTable: cardDefinitionTable },
    ) as T & JapanExclusivityQueryBuilder;
  }
  return filtered as T;
}

// cardDefinitionTable is the embedded card table the label columns live on,
// or null when the query reads the flat browse view, where they are top-level.
export function applyMtgTagQuery<T>(
  query: T,
  cardDefinitionTable: string | null,
  selected: ReadonlySet<MtgTagDimension>,
): T {
  let filtered = query as T & JapanExclusivityQueryBuilder;
  const filter = mtgTagSelectionQueryFilter(selected);
  for (const column of filter.equalsTrue) {
    const target = cardDefinitionTable ? `${cardDefinitionTable}.${column}` : column;
    filtered = filtered.eq(target, true) as T & JapanExclusivityQueryBuilder;
  }
  if (filter.anyOfTrue.length > 0) {
    filtered = filtered.or(
      filter.anyOfTrue.map((column) => `${column}.eq.true`).join(","),
      cardDefinitionTable ? { referencedTable: cardDefinitionTable } : undefined,
    ) as T & JapanExclusivityQueryBuilder;
  }
  return filtered as T;
}

// Sealed entries point at the sealed tables/views for type-exhaustiveness; the
// sealed tab uses its own hook (use-sealed-data.ts), so the card path here never
// runs with "pokemon_sealed".
const CARD_TABLE_MAP: Record<Game, string> = {
  pokemon: "pokemon_card_definitions",
  mtg: "mtg_card_definitions_v",
  pokemon_sealed: "pokemon_sealed_products",
};

export const LISTINGS_TABLE_MAP: Record<Game, string> = {
  pokemon: "pokemon_market_listings",
  mtg: "mtg_market_listings",
  pokemon_sealed: "pokemon_sealed_market_listings",
};

// Columns read from the per-game market_listings tables.
//
// available_quantity exists ONLY on pokemon_market_listings. Migration 000408
// added it there for the purchase planner, to carry the stock counts JP shops
// publish (shinsoku "在庫数 3点", big_tcg, cardkingdom, hareruya2). Neither
// mtg_market_listings nor pokemon_sealed_market_listings has those sources, or
// the column.
//
// PostgREST rejects the WHOLE query when a selected column is missing
// ("column mtg_market_listings.available_quantity does not exist"), so asking
// for it unconditionally returned zero listings for every MTG card rather than
// just a null quantity.
// seller_text is on all three listings tables (000002; sealed since its own
// table). 130point writes what its figure is ("eBay sold median (n=10, 30d)")
// and Surugaya's sell side the store holding the cheapest offer.
const LISTING_COLS_COMMON =
  "card_id, price_type, price_kind, price, currency, psa_grade, condition, location_id, listing_url, last_updated, seller_text";

const LISTING_HAS_AVAILABLE_QUANTITY: Record<Game, boolean> = {
  pokemon: true,
  mtg: false,
  pokemon_sealed: false,
};

// price_p25 / price_p75 carry the interquartile spread of the comps a median
// was taken over, so a median can be shown with a sense of how much its comps
// agreed. Migration 000559 added them to the CARD listing tables for both
// games - kept uniform because aggregate-prices templates one statement over
// both - and deliberately NOT to pokemon_sealed_market_listings, which has no
// source publishing a distribution.
//
// Gated for the same reason available_quantity is, and it is the same failure:
// selecting a column the table lacks makes PostgREST refuse the whole query,
// so the sealed modal would show zero listings rather than a null spread.
const LISTING_HAS_PRICE_SPREAD: Record<Game, boolean> = {
  pokemon: true,
  mtg: true,
  pokemon_sealed: false,
};

export function listingCols(game: Game): string {
  const quantity = LISTING_HAS_AVAILABLE_QUANTITY[game]
    ? ", available_quantity"
    : "";
  const spread = LISTING_HAS_PRICE_SPREAD[game] ? ", price_p25, price_p75" : "";
  return `${LISTING_COLS_COMMON}${quantity}${spread}, currencies(symbol)`;
}

export interface CardDefinition {
  card_id: string;
  card_uid?: string | null; // durable identity (H3); sealed aliases product_uid here
  regional_name: string;
  english_name?: string | null;
  set_code: string;
  card_number: string | null;
  misc_info: string | null;
  edition?: PokemonEdition | null;
  foil_treatment?: PokemonFoilTreatment | null;
  image_url: string | null;
  rarity?: string | null; // Pokémon only (from TCGPlayer); undefined for MTG
  is_cute?: boolean | null; // Pokémon only; manual curator flag (293)
  japan_exclusive_artwork?: boolean | null;
  japan_exclusive_artwork_reason?: string | null;
  japan_exclusive_artwork_evidence_url?: string | null;
  japan_exclusive_stamps?: boolean | null;
  japan_exclusive_stamps_reason?: string | null;
  japan_exclusive_stamps_evidence_url?: string | null;
  // MTG-only (from mtg_card_definitions_v); undefined for Pokémon.
  is_foil?: boolean | null;
  foil_type?: string | null;
  language?: string | null;
  // "jp" / "en" when the printing exists only in that language, else null
  // (backend 000737, mtg-printed-only-in.ts). Describes the printing, so both
  // language rows of one printing carry the same value.
  printed_only_in?: MtgPrintedOnlyIn | null;
  // EDHREC-derived labels and their provenance (000564, 000566). MTG-only.
  // MtgTagFlags and MtgLabelProvenance in mtg-tags.ts own these names; the
  // shapes are structurally identical, so MtgLabelEvidence takes either.
  is_cedh_staple?: boolean | null;
  is_cedh_exclusive?: boolean | null;
  is_top_commander?: boolean | null;
  edhrec_tags_reason?: string | null;
  edhrec_tags_evidence_url?: string | null;
  edhrec_tags_as_of?: string | null;
  is_commander_stockable?: boolean | null;
  commander_demand_reason?: string | null;
  commander_demand_evidence_url?: string | null;
  commander_demand_as_of?: string | null;
}

export function getCardDisplayName(
  card: Pick<CardDefinition, "regional_name" | "english_name">,
  language: "en" | "ja"
): string {
  if (language === "en" && card.english_name) return card.english_name;
  return card.regional_name;
}

// The typed Pokemon variant projection, with a legacy misc-only fallback for
// MTG, sealed, and older API payloads.
export function cardVariant(card: PokemonVariantProjection | string | null | undefined): string | null {
  return pokemonVariantLabel(
    typeof card === "string" || card == null ? { misc_info: card } : card,
  );
}

// The variant label of a row read from inventory_holdings_v or sales_ledger_v.
// Those views carry variant_label, which the database composes from the typed
// Pokemon axes (backend migration 000484), so it reads the same before and
// after the backend's Phase 3 rewrites misc_info into the residue. It is NULL
// for MTG and sealed rows, whose misc_info is still the label, and for a
// Pokemon card with no variant, whose misc_info then says nothing either.
export function viewVariantLabel(row: { variant_label?: string | null; misc_info?: string | null }): string | null {
  return row.variant_label?.trim() || cardVariant(row.misc_info);
}

// Muted subtitle for a card: "SET 123/456 · <variant>" (variant omitted when base).
// variant is either a row carrying the typed Pokemon projection
// (POKEMON_VARIANT_COLS), which is what a Pokemon card-definition read passes,
// or an already-composed label such as viewVariantLabel's. An MTG row passes
// its misc_info, which is its label.
export function cardMeta(
  setCode?: string | null,
  cardNumber?: string | null,
  variant?: PokemonVariantProjection | string | null,
): string {
  const setNum = [setCode, cardNumber].filter(Boolean).join(" ");
  return [setNum, cardVariant(variant)].filter(Boolean).join(" · ");
}

// The Pokemon card-definition columns pokemonVariantLabel composes a label
// from. Select them wherever a definition's variant is shown, so the label
// reads the same before and after the backend's Phase 3 rewrites misc_info.
// variant_attrs was dropped from pokemon_card_definitions by the backend
// (#1009). It was a Phase 1 column the database derived from misc_info, and
// misc_info IS that residue now, so nothing is lost by not asking for it.
//
// This constant is shared by the Card Browser, Buy List and Scan Review. It
// was missed when PokemonCardIndex stopped selecting the column, and a
// PostgREST select naming a column that no longer exists is a 400, so every
// one of those surfaces showed "Couldn't load data" until the column was
// put back. Hence the test below pinning its absence.
export const POKEMON_VARIANT_COLS = "misc_info, edition, foil_treatment";

export const POKEMON_CARD_DEF_COLS =
  `card_id, card_uid, regional_name, english_name, set_code, card_number, ${POKEMON_VARIANT_COLS}, image_url, rarity, is_cute, japan_exclusive_artwork, japan_exclusive_artwork_reason, japan_exclusive_artwork_evidence_url, japan_exclusive_stamps, japan_exclusive_stamps_reason, japan_exclusive_stamps_evidence_url, language`;
// The EDHREC label columns are listed here AND in search_mtg_price_summaries'
// jsonb_build_object (migration 000566). The browse path reads the view, the
// search path bypasses it, so a column added to one and not the other renders
// on an unfiltered browse and then vanishes the moment a search term is typed.
//
// The mtgtop8 format labels (backend 000664) are the four is_*_played flags
// plus one format_play evidence object, on all three paths the same way.
export const MTG_LABEL_COLS =
  "is_cedh_staple, is_cedh_exclusive, is_top_commander, edhrec_tags_reason, edhrec_tags_evidence_url, edhrec_tags_as_of, is_commander_stockable, commander_demand_reason, commander_demand_evidence_url, commander_demand_as_of, is_standard_played, is_modern_played, is_legacy_played, is_cedh_played, format_play";
export const MTG_CARD_DEF_COLS =
  `card_id, card_uid, regional_name, set_code, card_number, misc_info, image_url, is_foil, foil_type, language, printed_only_in, ${MTG_LABEL_COLS}`;

// The MTG browse page reads this flat view (backend migration 000660) rather
// than embedding mtg_card_definitions_v. A view has no foreign key, so that
// embed went through a computed relationship that PostgREST renders as a
// LATERAL subquery with its own LIMIT, which stops Postgres applying the page's
// ORDER BY ... LIMIT before the join: every tier-1 summary row (261k) was
// joined and JSON-encoded to return 50, 7-8 s against the authenticated role's
// 8 s statement_timeout, so the default MTG browse failed with 500 whenever it
// ran a little long. The flat view lets the planner sort first and join only
// the page (11-158 ms; 757 ms worst case on a generic plan).
//
// The view names its card fields exactly as mtg_card_definitions_v does, and
// mtgBrowserRowToSummaryRow puts them back under that key, so every consumer of
// a browse row sees the same shape as before.
export const MTG_BROWSER_VIEW = "mtg_price_summaries_browser_v";
const MTG_CARD_DEF_COL_LIST = MTG_CARD_DEF_COLS.split(",").map((c) => c.trim());

export function mtgBrowserRowToSummaryRow(
  flat: Record<string, unknown>,
  cardTable: string,
): Record<string, unknown> {
  const summary: Record<string, unknown> = {};
  const card: Record<string, unknown> = { card_id: flat.card_id };
  for (const [key, value] of Object.entries(flat)) {
    if (key !== "card_id" && MTG_CARD_DEF_COL_LIST.includes(key)) card[key] = value;
    else summary[key] = value;
  }
  return { ...summary, [cardTable]: card };
}

export function cardDefCols(game: Game): string {
  return game === "pokemon" ? POKEMON_CARD_DEF_COLS : MTG_CARD_DEF_COLS;
}

// One embedded card-definition projection shared by the Browser, detail-row
// fetches, watchlists, and Buy Lists. Keeping this construction shared ensures
// every Pokemon path carries the typed variant fields through PostgREST.
export function cardSummarySelect(game: Game, cardTable: string): string {
  return `*, ${cardTable}!inner(${cardDefCols(game)})`;
}

// "Promotional cards" in the catalog (Pokémon): any set_code ending in -P (the
// Japanese promo convention — covers SM-P, S-P, XY-P, BW-P, DP-P, …), the
// non--P promo set codes, or a TCGPlayer rarity tag of "Promo". The set was
// derived authoritatively by mapping TCGPlayer's promo-named source sets to
// their catalog set_codes. PostgREST or-filter on the embedded card-def table.
const POKEMON_PROMO_OR =
  "set_code.ilike.%-P,set_code.in.(P,PLAY,PPP,OLD-CPC,OLD-UPC,OLD-JCDP),rarity.eq.Promo";

export interface MarketListing {
  card_id: number;
  price_type: "Buy" | "Sell";
  price: number;
  currency: string;
  currency_symbol: string;
  psa_grade: number;
  condition: number | null;
  location_id: number;
  listing_url: string | null;
  last_updated: string | null;
  // What the price IS (sold / bid / ask / valuation); see lib/price-kind.ts.
  // Optional because not every fetch selects it.
  price_kind?: PriceKind | null;
  // Copies the shop reported when observed. null means it publishes no count,
  // which is NOT none - the listing is purchasable at an unknown depth.
  // Optional because not every fetch selects it.
  available_quantity?: number | null;
  // Interquartile spread of the comps this price is the median of, or for
  // Surugaya's sell side of every store's offer in this condition. Both set or
  // both null. Absent on sealed, which does not carry the columns.
  price_p25?: number | null;
  price_p75?: number | null;
  // Who or what the figure is: the store holding a Surugaya offer, or 130point's
  // description of its median. Optional because not every fetch selects it.
  seller_text?: string | null;
}

export interface PriceEntry {
  price: number;
  symbol: string;
  currencyCode: string;
  normalizedPrice: number;
  locationName: string;
  marketRegion: string | null;
  // What this price is; drives the sold / offer / est. marker beside it.
  // Optional so callers that build entries by hand (tests, fixtures) need
  // not know; absent means "no marker".
  kind?: PriceKind | null;
  // WHY this number is what it is (backend 000597). Distinct from `kind`: the
  // kind says what a price IS, the evidence says whether we have grounds to
  // believe it still holds. Optional for the same reason `kind` is.
  evidence?: ExitEvidence | null;
  // Provenance for an unmeasured exit, which is the difference between "do
  // not trust this" and "last sold on this day, this many copies".
  lastSaleDate?: string | null;
  qty30d?: number | null;
  // The sales the exit price rests on and the window they fall in (backend
  // 000716, #3270): 130point's n and window, or a TCGplayer exit's copies sold
  // in 30 days. Shown beside the exit with lastSaleDate.
  saleCount?: number | null;
  saleWindowDays?: number | null;
  // The backend's verdict that the exit is a thin 130point median (n <= 3 or
  // a 180-day window; best_buy_thin, 000716). Flagged, never recomputed here.
  thin?: boolean | null;
  // The interquartile spread of the comps this price is the median of, in the
  // same currency as `price`. Both set or both null - one alone cannot draw a
  // bar, and the database CHECK enforces that pairing. Null for any source
  // that publishes a single number rather than a distribution.
  p25?: number | null;
  p75?: number | null;
}

export interface PriceSummary {
  highestBuy: PriceEntry | null;
  lowestSell: PriceEntry | null;
}

export interface CardRowData {
  key: string;
  card: CardDefinition;
  ownedQty?: number;
  incomingQty?: number;
  ownedAvgCostUsd?: number | null;
  ownedCostBasisUsd?: number | null;
  ownedConsigned?: number;
  observed?: import("./card-observations").CardObservation;
  psaGrade?: number;
  prices: PriceSummary;
  // Net ROI: the return after the exit's selling costs (fee, per-order fee,
  // postage; backend docs/net_exit_roi.md). Every sort and filter reads this.
  roi: number | null;
  // The gross figure, (exit - entry) / entry, shown beside the net one.
  grossRoi?: number | null;
  signal?: GradeSignal | null;
  deal?: CalculatedDealEconomics | null;
  rawToGradeEvUsd?: number | null;
  rawToGradeNetUsd?: number | null;
  dealRelativeValuePct?: number | null;
  exitCostProfile?: ExitCostProfile | null;
  jpyUsd?: number | null;
  fxAsOf?: string | null;
  changepoint?: {
    detectedOn: string;
    direction: string;
    magnitude: number;
    eventTitle: string | null;
    unexplained: boolean;
  } | null;
}

// Session metadata shares in-flight work and caches only successful reads.
// Supabase errors retain the existing empty fallback, but do not poison later
// callers. These reads belong to the session, never to one card's controller.
const readRates = createSessionCache<Map<string, number>>();
const readConditions = createSessionCache<{ map: Map<number, number>; tiers: number[] }>();
const readLocations = createSessionCache<Map<number, LocationInfo>>();

export async function fetchConditionsCache(
  supabase: ReturnType<typeof createClient>
): Promise<{ map: Map<number, number>; tiers: number[] }> {
  return readConditions(async () => {
    const { data: conditions, error } = await supabase
      .from("conditions")
      .select("condition_id, tier");

    const map = new Map<number, number>();
    const tierSet = new Set<number>();
    for (const c of conditions ?? []) {
      map.set(c.condition_id, c.tier);
      tierSet.add(c.tier);
    }
    return { value: { map, tiers: [...tierSet].sort((a, b) => a - b) }, cache: !error };
  });
}

export async function fetchRateMap(
  supabase: ReturnType<typeof createClient>
): Promise<Map<string, number>> {
  return readRates(async () => {
    const { data: rates, error } = await supabase
      .from("exchange_rates")
      .select("from_currency, to_currency, rate")
      .eq("to_currency", "USD");

    const map = new Map<string, number>();
    for (const r of rates ?? []) {
      map.set(r.from_currency, r.rate);
    }
    return { value: map, cache: !error };
  });
}

export interface LocationInfo {
  name: string;
  marketRegion: string | null;
}

// A location added during this session needs a fresh map. Supersede an ordinary
// pending load; simultaneous refresh callers join the same replacement read.
export async function refreshLocationMap(
  supabase: ReturnType<typeof createClient>
): Promise<Map<number, LocationInfo>> {
  return loadLocationMap(supabase, true);
}

export async function fetchLocationMap(
  supabase: ReturnType<typeof createClient>
): Promise<Map<number, LocationInfo>> {
  return loadLocationMap(supabase);
}

function loadLocationMap(supabase: ReturnType<typeof createClient>, refresh = false) {
  return readLocations(async () => {
    const { data: locations, error } = await supabase
      .from("locations")
      .select("location_id, name, market_region");

    const map = new Map<number, LocationInfo>();
    for (const loc of locations ?? []) {
      map.set(loc.location_id, {
        name: loc.name,
        marketRegion: loc.market_region ?? null,
      });
    }
    return { value: map, cache: !error };
  }, refresh);
}

// Map sort column IDs from the table to summary table columns
// Sort columns that live on the embedded card definition rather than on the
// summary row. Module scope because the MTG search RPC needs them before the
// query is built.
const cardDefSortColumns = ["regional_name", "card_number", "set_code", "foil_type", "language"];

// What search_mtg_price_summaries returns: the summary columns, the card as a
// jsonb object, and the exact total as a window count so the page needs no
// second round trip for it.
type RpcSummaryRow = Omit<SummaryRow, string> & {
  card: CardDefinition;
  total_count: number | string;
  [key: string]: unknown;
};

const SORT_COLUMN_MAP: Record<string, string> = {
  roi: "net_roi",
  grossRoi: "roi",
  lowestSell: "best_sell_normalized",
  highestBuy: "best_buy_normalized",
  psa_grade: "psa_grade",
  dealNet: "deal_net_usd",
  rawToGrade: "raw_to_grade_ev_usd",
  relativeValue: "deal_relative_value_pct",
};

export interface SummaryRow {
  card_id: number;
  tier: number;
  psa_grade: number;
  best_buy_price: number | null;
  best_buy_currency: string | null;
  best_buy_symbol: string | null;
  best_buy_location: string | null;
  best_buy_region: string | null;
  best_buy_normalized: number | null;
  best_buy_kind: PriceKind | null;
  best_buy_evidence: ExitEvidence | null;
  best_buy_last_sale_date: string | null;
  best_buy_qty_30d: number | null;
  best_buy_sale_count?: number | null;
  best_buy_sale_window_days?: number | null;
  best_buy_thin?: boolean | null;
  best_buy_p25: number | null;
  best_buy_p75: number | null;
  best_sell_price: number | null;
  best_sell_currency: string | null;
  best_sell_symbol: string | null;
  best_sell_location: string | null;
  best_sell_region: string | null;
  best_sell_normalized: number | null;
  best_sell_kind: PriceKind | null;
  roi: number | null;
  net_roi: number | null;
  best_opportunity_grade: number | null;
  deal_net_usd: number | null;
  deal_annualized: number | null;
  raw_to_grade_ev_usd: number | null;
  deal_relative_value_pct: number | null;
  deal_updated_at: string | null;
  // Joined card definition (keyed by the actual table name at runtime)
  [key: string]: unknown;
}

export function summaryRowToCardRow(row: SummaryRow, cardDefKey: string): CardRowData {
  const cardDef = row[cardDefKey] as CardDefinition;

  const highestBuy: PriceEntry | null =
    row.best_buy_price != null
      ? {
          price: row.best_buy_price,
          symbol: row.best_buy_symbol ?? "",
          currencyCode: row.best_buy_currency ?? "",
          normalizedPrice: row.best_buy_normalized ?? 0,
          locationName: row.best_buy_location ?? "",
          marketRegion: row.best_buy_region ?? null,
          kind: row.best_buy_kind ?? null,
          evidence: row.best_buy_evidence ?? null,
          lastSaleDate: row.best_buy_last_sale_date ?? null,
          qty30d: row.best_buy_qty_30d ?? null,
          saleCount: row.best_buy_sale_count ?? null,
          saleWindowDays: row.best_buy_sale_window_days ?? null,
          thin: row.best_buy_thin ?? null,
          p25: row.best_buy_p25 ?? null,
          p75: row.best_buy_p75 ?? null,
        }
      : null;

  const lowestSell: PriceEntry | null =
    row.best_sell_price != null
      ? {
          price: row.best_sell_price,
          symbol: row.best_sell_symbol ?? "",
          currencyCode: row.best_sell_currency ?? "",
          normalizedPrice: row.best_sell_normalized ?? 0,
          locationName: row.best_sell_location ?? "",
          marketRegion: row.best_sell_region ?? null,
          kind: row.best_sell_kind ?? null,
        }
      : null;

  const prices: PriceSummary = { highestBuy, lowestSell };

  return {
    key: row.psa_grade > 0 ? `${row.card_id}:${row.psa_grade}` : String(row.card_id),
    card: cardDef,
    psaGrade: row.psa_grade > 0 ? row.psa_grade : undefined,
    prices,
    roi: row.net_roi == null ? null : Number(row.net_roi),
    grossRoi: row.roi ?? null,
    rawToGradeEvUsd: row.raw_to_grade_ev_usd == null ? null : Number(row.raw_to_grade_ev_usd),
    dealRelativeValuePct: row.deal_relative_value_pct == null ? null : Number(row.deal_relative_value_pct),
  };
}

// Fetch one card's row for opening CardDetailModal from a lighter surface (e.g.
// the trip watchlist), where only (card_id, psa_grade) is known. Mirrors the
// list pipeline: the joined price-summary row when present, else a card-def-only
// fallback so the modal (which re-fetches listings/evidence by card_id) still
// opens. Returns null only if the card definition itself can't be found.
export async function fetchCardRowById(
  supabase: ReturnType<typeof createClient>,
  game: Game,
  cardId: number | string,
  psaGrade: number,
): Promise<CardRowData | null> {
  const summaryTable = summaryTableForSource(game, "");
  const cardTable = game === "pokemon" ? "pokemon_card_definitions" : "mtg_card_definitions_v";

  const { data: sumRows } = await supabase
    .from(summaryTable)
    .select(cardSummarySelect(game, cardTable))
    .eq("card_id", cardId);
  const rows = (sumRows as SummaryRow[] | null) ?? [];

  // Graded -> the exact psa row; raw -> tier 1, else any raw tier.
  const summary =
    psaGrade > 0
      ? rows.find((r) => r.psa_grade === psaGrade)
      : rows.find((r) => r.psa_grade === 0 && r.tier === 1) ?? rows.find((r) => r.psa_grade === 0);

  if (summary) return summaryRowToCardRow(summary, cardTable);

  const { data: directCard } = await supabase
    .from(cardTable)
    .select(cardDefCols(game))
    .eq("card_id", cardId)
    .single();
  if (!directCard) return null;
  return {
    key: psaGrade > 0 ? `${cardId}:${psaGrade}` : String(cardId),
    card: directCard as unknown as CardDefinition,
    psaGrade: psaGrade > 0 ? psaGrade : undefined,
    prices: { highestBuy: null, lowestSell: null },
    roi: null,
  };
}

// Batch sibling of fetchCardRowById for list surfaces (watchlists) that need the
// market ROI + a row to open CardDetailModal from a set of card_ids. Keyed by
// String(card_id); the representative summary is the raw (psa 0, tier 1) row,
// matching the browser's default market roi. Cards without a summary get a
// card-def-only fallback so they still render + open.
export async function fetchCardRowsByIds(
  supabase: ReturnType<typeof createClient>,
  game: Game,
  ids: Array<number | string>,
): Promise<Map<string, CardRowData>> {
  const out = new Map<string, CardRowData>();
  const uniq = [...new Set(ids.map(String))];
  if (uniq.length === 0) return out;
  const summaryTable = summaryTableForSource(game, "");
  const cardTable = game === "pokemon" ? "pokemon_card_definitions" : "mtg_card_definitions_v";

  const sumRows = await selectAllByIds<SummaryRow>(
    uniq,
    ["card_id", "tier", "psa_grade"],
    (chunk) => supabase.from(summaryTable).select(cardSummarySelect(game, cardTable)).in("card_id", chunk),
  );
  const byCard = new Map<string, SummaryRow[]>();
  for (const r of sumRows) {
    const k = String(r.card_id);
    const list = byCard.get(k);
    if (list) list.push(r); else byCard.set(k, [r]);
  }
  for (const [cardId, rows] of byCard) {
    const pick = rows.find((r) => r.psa_grade === 0 && r.tier === 1)
      ?? rows.find((r) => r.psa_grade === 0)
      ?? rows[0];
    out.set(cardId, summaryRowToCardRow(pick, cardTable));
  }

  const missing = uniq.filter((id) => !out.has(id));
  if (missing.length > 0) {
    const defs = await selectAllByIds<Record<string, unknown>>(
      missing,
      ["card_id"],
      (chunk) => supabase.from(cardTable).select(cardDefCols(game)).in("card_id", chunk),
    );
    for (const d of defs) {
      out.set(String(d.card_id), {
        key: String(d.card_id),
        card: d as unknown as CardDefinition,
        prices: { highestBuy: null, lowestSell: null },
        roi: null,
      });
    }
  }
  return out;
}

export type RegionFilter = "all" | "NA" | "JP";

// The shops with a current offer, per side, for MTG's shop filter: "sell" is a
// shop selling copies (we buy there), "buy" a shop's buylist (we sell there).
// Pokemon singles use useLaneSourceOptions instead. One read for both sides.
export interface CardSourceOptions {
  sell: string[];
  buy: string[];
}

const NO_CARD_SOURCES: CardSourceOptions = { sell: [], buy: [] };

export function useAvailableCardSources(activeGame: Game): CardSourceOptions {
  const [sources, setSources] = useState<CardSourceOptions>(NO_CARD_SOURCES);

  useEffect(() => {
    if (activeGame === "pokemon_sealed") {
      setSources(NO_CARD_SOURCES);
      return;
    }

    let current = true;
    const supabase = createClient();
    void supabase
      .from(SOURCE_OPTIONS_VIEW)
      .select("source, source_side")
      .eq("game", activeGame)
      .gt("entry_count", 0)
      .order("source", { ascending: true })
      .then(({ data, error }) => {
        if (!current) return;
        if (error) {
          console.error("Failed to load source filter options:", error);
          setSources(NO_CARD_SOURCES);
          return;
        }
        const rows = (data ?? []) as { source: string; source_side: string }[];
        const pick = (side: SourceSide): string[] =>
          [...new Set(rows.filter((row) => row.source_side === side).map((row) => String(row.source)))];
        setSources({ sell: pick("sell"), buy: pick("buy") });
      });

    return () => {
      current = false;
    };
  }, [activeGame]);

  return sources;
}

// The sources a Pokemon lane can use, per side, for the "Buy at" and "Sell to"
// selectors (pokemon_lane_source_options_v). Empty for other games.
export function useLaneSourceOptions(activeGame: Game): LaneSourceOptions {
  const [options, setOptions] = useState<LaneSourceOptions>({ entry: [], exit: [] });

  useEffect(() => {
    if (activeGame !== "pokemon") {
      setOptions({ entry: [], exit: [] });
      return;
    }

    let current = true;
    const supabase = createClient();
    void supabase
      .from(LANE_SOURCE_OPTIONS_VIEW)
      .select("side, source, region")
      .order("source", { ascending: true })
      .then(({ data, error }) => {
        if (!current) return;
        if (error) {
          console.error("Failed to load lane source options:", error);
          setOptions({ entry: [], exit: [] });
          return;
        }
        const rows = (data ?? []) as { side: string; source: string; region: string | null }[];
        const pick = (side: string): LaneSourceOption[] =>
          rows.filter((row) => row.side === side).map(({ source, region }) => ({ source, region }));
        setOptions({ entry: pick("entry"), exit: pick("exit") });
      });

    return () => {
      current = false;
    };
  }, [activeGame]);

  return options;
}

// Debounce free-text inputs so we fire one query after typing settles, not one
// per keystroke (each query is an ilike over a joined table — expensive).
export function useDebouncedValue<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return debounced;
}

export function useCardData(options: {
  activeGame: Game;
  psaMode: PsaMode;
  search: string;
  searchCardNumber: string;
  searchSetCode: string;
  selectedTier: number;
  sellRegion: RegionFilter;
  requiredSource: string;
  sourceSide: SourceSide;
  // Pokemon only: the entry and exit sources the lane is chosen from, or null
  // for the stored summaries (lane-sources.ts).
  laneSources: LaneSourceSets | null;
  rarity: string | null;
  promosOnly: boolean;
  soldEvidenceOnly: boolean;
  measuredExitsOnly: boolean;
  japanExclusivity: ReadonlySet<JapanExclusivityDimension>;
  mtgTags: ReadonlySet<MtgTagDimension>;
  // MTG only: one card language, or "all" (mtg-language.ts).
  mtgLanguage: MtgLanguageFilter;
  // MTG only: printings that exist only in Japanese or only in English, or
  // "all" (mtg-printed-only-in.ts). Optional so a caller that predates it
  // reads every printing.
  mtgPrintedOnlyIn?: MtgPrintedOnlyInFilter;
  cuteOnly: boolean;
  minBuyPrice: number | null;
  minSellPrice: number | null;
  roiFloor: number | null;
  roiCeiling: number | null;
  sortColumn: string;
  sortAsc: boolean;
  exitPercentile: ExitPercentile;
  page: number;
  pageSize: number;
}): {
  data: CardRowData[];
  loading: boolean;
  error: Error | null;
  availableTiers: number[];
  totalCount: number;
  refetch: () => void;
  refresh: () => void;
} {
  const {
    activeGame,
    psaMode,
    search,
    searchCardNumber,
    searchSetCode,
    selectedTier,
    sellRegion,
    requiredSource,
    sourceSide,
    laneSources,
    rarity,
    promosOnly,
    soldEvidenceOnly,
    measuredExitsOnly,
    japanExclusivity,
    mtgTags,
    mtgLanguage,
    mtgPrintedOnlyIn = "all",
    cuteOnly,
    minBuyPrice,
    minSellPrice,
    roiFloor,
    roiCeiling,
    sortColumn,
    sortAsc,
    exitPercentile,
    page,
    pageSize,
  } = options;
  // Arrays are new on every render; the key changes only with the selection.
  const laneKey = laneSourceSetsKey(laneSources);
  const [data, setData] = useState<CardRowData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [availableTiers, setAvailableTiers] = useState<number[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  const dSearch = useDebouncedValue(search, 300);
  const dCardNumber = useDebouncedValue(searchCardNumber, 300);
  const dSetCode = useDebouncedValue(searchSetCode, 300);

  useEffect(() => {
    const supabase = createClient();
    fetchConditionsCache(supabase).then((c) => setAvailableTiers(c.tiers));
  }, []);

  useEffect(() => {
    fetchPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeGame, psaMode, dSearch, dCardNumber, dSetCode, selectedTier, sellRegion, requiredSource, sourceSide, laneKey, rarity, promosOnly, soldEvidenceOnly, measuredExitsOnly, japanExclusivity, mtgTags, mtgLanguage, mtgPrintedOnlyIn, cuteOnly, minBuyPrice, minSellPrice, roiFloor, roiCeiling, sortColumn, sortAsc, exitPercentile, page, pageSize]);

  async function fetchPage() {
    if (abortRef.current) abortRef.current.abort();
    const abort = new AbortController();
    abortRef.current = abort;

    setLoading(true);
    setError(null);

    const supabase = createClient();
    // MTG without a source filter browses the flat view; see MTG_BROWSER_VIEW.
    // The per-source summaries keep the embed: a source filter narrows them.
    const flatMtg = activeGame === "mtg" && !requiredSource;
    const summariesTable = flatMtg
      ? MTG_BROWSER_VIEW
      : summaryTableForSource(activeGame, requiredSource);
    const cardDefTable = CARD_TABLE_MAP[activeGame];
    // Where a card column lives: on the embedded table, or top-level on the
    // flat view.
    const cardCol = (column: string) => (flatMtg ? column : `${cardDefTable}.${column}`);
    const cardRef = flatMtg ? undefined : { referencedTable: cardDefTable };

    // Set filter by NAME or code. Codes are identifiers (TMP-VM1-B, OLD-IPB)
    // nobody should have to memorise; pokemon_set_search_v carries every name
    // a code goes by (ours + artofpkm's JP/EN), so "vending" or "拡張パック"
    // resolves to the codes to filter on. Falls back to the raw code ilike
    // when nothing matches by name (or for MTG, which has no such view yet).
    const scTyped = dSetCode.trim();
    let setCodesByName: string[] | null = null;
    if (scTyped && activeGame === "pokemon") {
      const { data: hits } = await supabase
        .from("pokemon_set_search_v")
        .select("set_code")
        .ilike("search_text", `%${scTyped.toLowerCase()}%`)
        .limit(200);
      if (abort.signal.aborted) return;
      const codes = [...new Set(((hits ?? []) as { set_code: string }[]).map((h) => h.set_code))];
      if (codes.length) setCodesByName = codes;
    }

    // Build query with joined card definitions
    const selectStr = flatMtg ? "*" : cardSummarySelect(activeGame, cardDefTable);

    let query = supabase
      .from(summariesTable)
      .select(selectStr, { count: "estimated" });
    // A source-restricted Pokemon lane is chosen per request by the backend
    // (pokemon_price_lanes_browser), which returns rows shaped as the browser
    // view, so every filter, sort and page below applies unchanged. Its count
    // is exact: an estimate over a function scan is the planner's guess.
    const laneMode = activeGame === "pokemon" && laneSources !== null;
    if (laneMode) {
      query = supabase
        .rpc(
          LANE_BROWSER_RPC,
          {
            p_tier: psaMode === "non-psa" ? selectedTier : null,
            p_psa: psaMode !== "non-psa",
            p_entry_sources: laneSources.entry,
            p_exit_sources: laneSources.exit,
          },
          { count: "exact" },
        )
        // The same builder class with different type parameters: the rows
        // are the browser view's.
        .select(selectStr) as unknown as typeof query;
    }

    // Filter by tier/psa
    if (psaMode === "non-psa") {
      query = query.eq("tier", selectedTier).eq("psa_grade", 0);
    } else {
      query = query.eq("tier", -1).gt("psa_grade", 0);
    }

    // In lane mode the source is part of the lane, not a filter on it.
    if (requiredSource && activeGame !== "pokemon_sealed" && !laneMode) {
      query = query.eq("source", requiredSource).eq("source_side", sourceSide);
    }

    // Search filters on joined card_definitions (debounced values)
    const s = dSearch.trim();
    const cn = dCardNumber.trim();
    const sc = dSetCode.trim();
    let extIds: number[] = [];
    if (s) {
      // Shared smart semantics (lib/card-search): a pasted uid (full or the
      // displayed 8-hex prefix) or exact platform external id lands the card;
      // otherwise whitespace tokens AND together via one chained or() per
      // token, each token free to hit any identity column. The uid and the
      // external-id gate both compose into referenced or()s because card_uid
      // AND card_id live on the embedded definition table.
      const extTable = activeGame === "pokemon"
        ? "pokemon_external_identifiers"
        : "mtg_external_identifiers";
      try {
        extIds = await externalIdMatches(supabase, extTable, "card_id", s);
      } catch (lookupError) {
        if (abort.signal.aborted) return;
        setError(lookupError instanceof Error ? lookupError : new Error(String(lookupError)));
        setLoading(false);
        return;
      }
      if (abort.signal.aborted) return;
      const textCols = activeGame === "pokemon"
        ? ["regional_name", "english_name", "misc_info", "card_number", "set_code"]
        : ["regional_name", "misc_info", "foil_type", "language", "card_number", "set_code"];
      const variantFilters = activeGame === "pokemon" ? pokemonVariantSearchFilters : undefined;
      for (const f of smartSearchFilters(s, textCols, "card_uid", "card_id", extIds, variantFilters)) {
        query = query.or(f, cardRef);
      }
    }
    if (cn) query = query.ilike(cardCol("card_number"), `%${cn}%`);
    if (sc) {
      if (setCodesByName) query = query.in(cardCol("set_code"), setCodesByName);
      else query = query.ilike(cardCol("set_code"), `%${sc}%`);
    }
    if (rarity) query = query.eq(`${cardDefTable}.rarity`, rarity);
    if (promosOnly && activeGame === "pokemon") {
      query = query.or(POKEMON_PROMO_OR, { referencedTable: cardDefTable });
    }
    if (activeGame === "pokemon") {
      query = applyJapanExclusivityQuery(query, cardDefTable, japanExclusivity);
    }
    if (activeGame === "mtg") {
      query = applyMtgTagQuery(query, flatMtg ? null : cardDefTable, mtgTags);
      // The search RPC below takes the language as p_language instead; this
      // builder is what both browse paths read, so each counts, sorts and pages
      // only the chosen language's rows.
      query = applyMtgLanguageQuery(query, flatMtg ? null : cardDefTable, mtgLanguage);
      // Likewise p_printed_only_in on the search RPC (backend 000737).
      query = applyMtgPrintedOnlyInQuery(query, flatMtg ? null : cardDefTable, mtgPrintedOnlyIn);
    }
    query = applySoldEvidenceQuery(query, soldEvidenceOnly);
    query = applyMeasuredExitQuery(query, measuredExitsOnly);
    if (cuteOnly && activeGame === "pokemon") {
      query = query.eq(`${cardDefTable}.is_cute`, true);
    }

    // Region filter on sell side (displayed as "Lowest Buy")
    if (sellRegion !== "all") {
      query = query.eq("best_sell_region", sellRegion);
    }

    // Min buy price filter (on normalized price for cross-currency comparison)
    if (minBuyPrice != null) query = query.gte("best_sell_normalized", minBuyPrice);
    if (minSellPrice != null) query = query.gte("best_buy_normalized", minSellPrice);

    // ROI range filters
    if (roiFloor != null) query = query.gte("net_roi", roiFloor);
    if (roiCeiling != null) query = query.lte("net_roi", roiCeiling);

    // Sorting
    const cardDefSortCols = cardDefSortColumns;
    if (sortColumn === "conservativeExit") {
      // The signal lives in a separate versioned table, so PostgREST cannot
      // order this summary query by it. Keep pagination stable, then sort the
      // loaded page after the matching latest-model signals are attached.
      query = query.order("card_id", { ascending: true });
    } else if (cardDefSortCols.includes(sortColumn)) {
      query = query.order(sortColumn, {
        ascending: sortAsc,
        nullsFirst: false,
        referencedTable: flatMtg ? undefined : cardDefTable,
      });
    } else {
      const dbCol = SORT_COLUMN_MAP[sortColumn] || sortColumn;
      query = query.order(dbCol, { ascending: sortAsc, nullsFirst: false });
    }

    // Pagination
    const from = page * pageSize;
    const to = from + pageSize - 1;
    query = query.range(from, to).abortSignal(abort.signal);

    let rows: unknown[] | null = null;
    let queryError: { message: string } | null = null;
    let count: number | null = null;

    // An MTG search goes through search_mtg_price_summaries instead of the
    // PostgREST embed.
    //
    // PostgREST renders `mtg_price_summaries?select=*,mtg_card_definitions_v!inner(...)`
    // as an INNER JOIN LATERAL, so a predicate inside the embed re-evaluates
    // the card view once per row of mtg_price_summaries - 641k rows - and the
    // trigram indexes that would answer the search cannot be used from there.
    // Measured mean 7,780ms against the authenticated role's 8s
    // statement_timeout, so most searches returned 57014 "canceling statement
    // due to statement timeout" (#1462). The RPC resolves the matching cards
    // once and joins the summaries to them: ~1.45s on the same terms.
    //
    // Browsing keeps the embed: with no predicate inside the lateral it runs in
    // 1.7-2.9s and the RPC would buy nothing. The shapes the RPC does not model
    // - a per-source summaries table, conservativeExit ordering - fall back to
    // the embed rather than being approximated.
    const mtgSearch =
      activeGame === "mtg" &&
      (s !== "" || cn !== "" || sc !== "") &&
      !requiredSource &&
      sortColumn !== "conservativeExit";

    if (mtgSearch) {
      // Identifier paste wins and applies alone, exactly as smartSearchFilters does.
      const uid = s ? uidRange(s) : null;
      const identifierPaste = uid !== null || extIds.length > 0;
      const tokens = s && !identifierPaste ? tokenizeSearchTerm(s) : [];
      const sortCol = cardDefSortColumns.includes(sortColumn)
        ? sortColumn
        : SORT_COLUMN_MAP[sortColumn] || sortColumn;
      try {
        const res = await supabase
          .rpc("search_mtg_price_summaries", {
            p_tokens: tokens,
            p_card_ids: extIds,
            p_uid_lo: uid?.lo ?? null,
            p_uid_hi: uid?.hi ?? null,
            p_card_number: cn,
            p_set_code: sc,
            p_tier: selectedTier,
            p_psa: psaMode !== "non-psa",
            p_sell_region: sellRegion,
            p_min_buy: minBuyPrice,
            p_min_sell: minSellPrice,
            p_roi_floor: roiFloor,
            p_roi_ceiling: roiCeiling,
            p_sold_only: soldEvidenceOnly,
            // The search path bypasses the embed, so the tags travel as a
            // whitelisted array the function turns into the same OR predicate
            // the browse path builds.
            p_tags: [...mtgTags].map(mtgTagColumn),
            // Absent for "all", so the default search is the request the
            // function answered before p_language existed (backend 000724).
            ...mtgSearchLanguageArgs(mtgLanguage),
            // Absent for "all", like p_language.
            ...mtgSearchPrintedOnlyInArgs(mtgPrintedOnlyIn),
            p_sort: sortCol,
            p_ascending: sortAsc,
            p_limit: pageSize,
            p_offset: page * pageSize,
          })
          .abortSignal(abort.signal);
        const hits = (res.data ?? []) as RpcSummaryRow[];
        // The RPC returns the card object under `card`; the row mapper reads it
        // under the embed's table key, so translate rather than teach the
        // mapper a second shape.
        rows = hits.map(({ card, total_count: _total, ...summary }) => ({
          ...summary,
          [cardDefTable]: card,
        }));
        queryError = res.error;
        count = hits.length ? Number(hits[0].total_count) : 0;
      } catch (e) {
        if (abort.signal.aborted) return;
        queryError = { message: String(e) };
      }
    } else {
    try {
      const res = await query;
      rows = flatMtg && res.data
        ? (res.data as unknown as Record<string, unknown>[]).map((row) =>
            mtgBrowserRowToSummaryRow(row, cardDefTable))
        : res.data;
      queryError = res.error;
      count = res.count;
    } catch (e) {
      // Superseded by a newer query (abort) — drop silently.
      if (abort.signal.aborted) return;
      queryError = { message: String(e) };
    }
    }

    if (abort.signal.aborted) return;

    if (queryError) {
      setError(new Error(queryError.message));
      setLoading(false);
      return;
    }

    let cardRows = ((rows ?? []) as unknown as SummaryRow[]).map((row) =>
      summaryRowToCardRow(row, cardDefTable)
    );

    if (activeGame === "pokemon" && cardRows.length > 0) {
      const cardIds = [...new Set(cardRows.map((row) => Number(row.card.card_id)))];
      try {
        const changepointCutoff = new Date();
        changepointCutoff.setDate(changepointCutoff.getDate() - 180);
        const [signalRows, profileResult, fxResult, changepointResult] = await Promise.all([
          selectAllByIds<Record<string, unknown>>(
            cardIds,
            ["card_id", "psa_grade", "model_version"],
            (chunk) => supabase
              .from("pokemon_grade_signals")
              .select("card_id, psa_grade, model_version, computed_at, tier, best_jp_bid_jpy, best_jp_bid_location, best_jp_bid_age_days, band_p10, band_p25, band_p50, band_p75, last_sale_jpy, last_sale_at, trend_slope, trend_direction, comp_count_recent, comp_count_lifetime, listing_count, sell_through, clearing_vs_ask, days_to_exit_est, cohort, pop, pop_velocity, entry_at_default, net_at_default, annualized_at_default, exit_platform, raw_to_grade_ev_usd, relative_value_pct, recent_volatility, slab_confidence, flags")
              .in("card_id", chunk),
          ),
          supabase.from("exit_cost_profiles").select("platform, fee_pct, fixed_fee, shipping_jpy, grading_cost_jpy, grading_days, margin_pct, floor_usd, updated_at").eq("platform", "ebay").maybeSingle(),
          supabase.from("exchange_rates").select("rate, last_updated").eq("from_currency", "JPY").eq("to_currency", "USD").maybeSingle(),
          supabase.from("cohort_changepoint_annotations_v").select("cohort, detected_on, direction, magnitude, event_title, unexplained").gte("detected_on", changepointCutoff.toISOString().slice(0, 10)).order("detected_on", { ascending: false }),
        ]);
        if (abort.signal.aborted) return;
        const signals = latestSignals(signalRows);
        const profile = profileResult.data ? parseExitCostProfile(profileResult.data as Record<string, unknown>) : null;
        const jpyUsd = fxResult.data?.rate == null ? null : Number(fxResult.data.rate);
        const fxAsOf = fxResult.data?.last_updated == null ? null : String(fxResult.data.last_updated);
        const byCard = new Map<number, GradeSignal[]>();
        const changepoints = new Map<string, { detectedOn: string; direction: string; magnitude: number; eventTitle: string | null; unexplained: boolean }>();
        for (const row of (changepointResult.data ?? []) as Record<string, unknown>[]) {
          const cohort = String(row.cohort);
          if (!changepoints.has(cohort)) changepoints.set(cohort, {
            detectedOn: String(row.detected_on), direction: String(row.direction), magnitude: Number(row.magnitude),
            eventTitle: row.event_title == null ? null : String(row.event_title), unexplained: Boolean(row.unexplained),
          });
        }
        for (const signal of signals) {
          const list = byCard.get(signal.cardId) ?? [];
          list.push(signal);
          byCard.set(signal.cardId, list);
        }
        cardRows = cardRows.map((row) => {
          const cardSignals = byCard.get(Number(row.card.card_id)) ?? [];
          const deal = profile && jpyUsd ? bestOpportunity(cardSignals, exitPercentile, profile, jpyUsd) : null;
          const rawEV = cardSignals.find((signal) => signal.rawToGradeEvUsd != null)?.rawToGradeEvUsd ?? row.rawToGradeEvUsd ?? null;
          const rawEntry = row.psaGrade == null ? row.prices.lowestSell?.normalizedPrice ?? null : null;
          return {
            ...row,
            signal: signalForRow(row, cardSignals),
            deal,
            rawToGradeEvUsd: rawEV,
            rawToGradeNetUsd: rawEV != null && rawEntry != null ? rawEV - rawEntry : null,
            dealRelativeValuePct: deal?.signal.relativeValuePct ?? row.dealRelativeValuePct ?? null,
            exitCostProfile: profile,
            jpyUsd,
            fxAsOf,
            changepoint: deal?.signal.cohort ? changepoints.get(deal.signal.cohort) ?? null : null,
          };
        });
        if (sortColumn === "conservativeExit" || (exitPercentile !== 25 && sortColumn === "dealNet")) {
          cardRows.sort((a, b) => {
            const av = sortColumn === "conservativeExit"
              ? exitValue(a.signal, exitPercentile)
              : a.deal?.netPnlUsd ?? null;
            const bv = sortColumn === "conservativeExit"
              ? exitValue(b.signal, exitPercentile)
              : b.deal?.netPnlUsd ?? null;
            if (av == null && bv == null) return 0;
            if (av == null) return 1;
            if (bv == null) return -1;
            return sortAsc ? av - bv : bv - av;
          });
        }
      } catch (signalError) {
        console.error("Failed to load grade signals:", signalError);
      }
    }

    setData(cardRows);
    setTotalCount(count ?? 0);
    setLoading(false);
  }

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      // Only the game on screen: each game is rebuilt on its own, and the
      // others would only add minutes to the wait.
      const res = await fetch("/api/aggregate-prices", {
        method: "POST",
        body: JSON.stringify({ games: [activeGame] }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(new Error(body?.error ?? `Refresh failed (${res.status})`));
        setLoading(false);
        return;
      }
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)));
      setLoading(false);
      return;
    }
    await fetchPage();
  }

  return {
    data,
    loading,
    error,
    availableTiers,
    totalCount,
    refetch: () => fetchPage(),
    refresh,
  };
}
