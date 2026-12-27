// The MTG Card Browser's "Printed in" control: every printing, Japan only, or
// English only.
//
// It filters on the PRINTING, not the card row. An MTG card row is one
// (language, finish) variant of a printing; printed_only_in describes the
// printing, so both language rows of a Japan-only printing carry "jp". It is
// therefore a different question from the language control (mtg-language.ts),
// which picks which copies of a printing to list, and the two combine.
//
// The values are the catalog's codes, "jp" and "en", as in mtg-language.ts.
// The backend writes them (mtg_universal_cards.printed_only_in, backend
// migration 000737, docs/mtg_exclusive_printings.md):
//
//   jp  Scryfall lists the printing in Japanese and no other language, the
//       rule the Japan Shop Deals page's badge uses
//   en  Scryfall lists it in English only AND the backend's Japanese gate
//       agrees no Japanese printing exists; where Japanese shops trade copies
//       Scryfall does not list, the printing is left unmarked rather than
//       called English only
//
// Applied server-side on all three MTG read paths, so the count, the sort and
// the pages describe the filtered set (docs/mtg_printed_only_in_filter.md):
//
//   browse         mtg_price_summaries_browser_v, a top-level column
//   source browse  mtg_price_summaries_by_source_v, through the
//                  mtg_card_definitions_v!inner embed
//   search         search_mtg_price_summaries, the p_printed_only_in parameter

export const MTG_PRINTED_ONLY_IN = ["jp", "en"] as const;
export type MtgPrintedOnlyIn = (typeof MTG_PRINTED_ONLY_IN)[number];

/** The control's value: "all" is no filter. */
export type MtgPrintedOnlyInFilter = "all" | MtgPrintedOnlyIn;

/** The control's choices, in menu order: Japan only first, the buying question. */
export const MTG_PRINTED_ONLY_IN_FILTERS: readonly MtgPrintedOnlyInFilter[] = ["all", ...MTG_PRINTED_ONLY_IN];

export const DEFAULT_MTG_PRINTED_ONLY_IN_FILTER: MtgPrintedOnlyInFilter = "all";

interface EqQueryBuilder {
  eq(column: string, value: unknown): unknown;
}

/**
 * Narrow a PostgREST summary read to printings that exist only in one
 * language. cardDefinitionTable is the embedded card table the column lives on
 * (the source-filtered browse, whose `!inner` embed drops a summary row whose
 * card does not match), or null on the flat browse view, where the column is
 * top-level.
 */
export function applyMtgPrintedOnlyInQuery<T>(
  query: T,
  cardDefinitionTable: string | null,
  printedOnlyIn: MtgPrintedOnlyInFilter,
): T {
  if (printedOnlyIn === "all") return query;
  const column = cardDefinitionTable ? `${cardDefinitionTable}.printed_only_in` : "printed_only_in";
  return (query as T & EqQueryBuilder).eq(column, printedOnlyIn) as T;
}

/**
 * The search RPC's argument. "all" sends no key at all, so the default search
 * request stays exactly what it was before the parameter existed.
 */
export function mtgSearchPrintedOnlyInArgs(
  printedOnlyIn: MtgPrintedOnlyInFilter,
): { p_printed_only_in?: MtgPrintedOnlyIn } {
  return printedOnlyIn === "all" ? {} : { p_printed_only_in: printedOnlyIn };
}
