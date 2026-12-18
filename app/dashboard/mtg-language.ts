// The MTG Card Browser's language control: every language, English only, or
// Japanese only.
//
// An MTG card row is one (language, finish) variant of a printing, so the
// English and the Japanese copies of one printing are separate rows with
// separate prices and separate deals. The control narrows the rows; it never
// changes what a row's prices mean.
//
// The values are the CATALOG's codes (mtg_card_definitions.language), "en" and
// "jp" - not the UI locale "ja". mtgLanguageLabel in MtgPrintingBadges.tsx is
// the one place that turns a code into a name.
//
// It is applied server-side on all three MTG read paths, so the count, the
// sort and the pages describe the filtered set (AGENTS.md, "Both read paths,
// or the label silently disappears", and docs/mtg_language_filter.md):
//
//   browse         mtg_price_summaries_browser_v, a top-level `language` column
//   source browse  mtg_price_summaries_by_source_v, through the
//                  mtg_card_definitions_v!inner embed
//   search         search_mtg_price_summaries, the p_language parameter
//                  (backend migration 000724)

export const MTG_CARD_LANGUAGES = ["en", "jp"] as const;
export type MtgCardLanguage = (typeof MTG_CARD_LANGUAGES)[number];

/** The control's value: "all" is no filter. */
export type MtgLanguageFilter = "all" | MtgCardLanguage;

/** The control's choices, in menu order. */
export const MTG_LANGUAGE_FILTERS: readonly MtgLanguageFilter[] = ["all", ...MTG_CARD_LANGUAGES];

export const DEFAULT_MTG_LANGUAGE_FILTER: MtgLanguageFilter = "all";

interface EqQueryBuilder {
  eq(column: string, value: unknown): unknown;
}

/**
 * Narrow a PostgREST summary read to one card language. cardDefinitionTable is
 * the embedded card table the column lives on (the source-filtered browse,
 * whose `!inner` embed drops a summary row whose card does not match), or null
 * when the read is the flat browse view, where `language` is top-level.
 */
export function applyMtgLanguageQuery<T>(
  query: T,
  cardDefinitionTable: string | null,
  language: MtgLanguageFilter,
): T {
  if (language === "all") return query;
  const column = cardDefinitionTable ? `${cardDefinitionTable}.language` : "language";
  return (query as T & EqQueryBuilder).eq(column, language) as T;
}

/**
 * The search RPC's language argument. "all" sends no key at all rather than
 * p_language: null: the function's DEFAULT is every language either way, and
 * leaving the key out keeps the default search request exactly what it was
 * before the parameter existed, so it is answered whether or not the backend
 * migration has been applied yet.
 */
export function mtgSearchLanguageArgs(language: MtgLanguageFilter): { p_language?: MtgCardLanguage } {
  return language === "all" ? {} : { p_language: language };
}
