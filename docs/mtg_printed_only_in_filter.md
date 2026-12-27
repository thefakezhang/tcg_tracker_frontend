# MTG Card Browser "Printed in" filter and Japan-only badge

## What it is

The MTG Card Browser has a "Printed in" control with three values: Any printing (the default), Japan-only printings, and English-only printings.
A row whose printing exists only in Japanese also shows a "Japan only" badge next to its language badge.

The control asks a question about the printing, not about the row.
A printing is Japan-only when Scryfall knows it in Japanese and in no other language, and English-only when it is known only in English and the Japanese gate confirms that no Japanese copy exists (backend `docs/mtg_exclusive_printings.md`).
Both language rows of one printing carry the same value, so "Japan-only printings" can still list an English row when the catalog holds one; the language control picks between them, and the two controls combine.

It never changes what a row's prices mean.

## Architecture

The value is one stored column, `mtg_universal_cards.printed_only_in` (`'jp'`, `'en'` or NULL), added by backend migration 000737 and filled by the weekly `refresh-mtg-printing-languages` job.
It reaches the browser on the same three read paths as every other card field:

| path | read | predicate |
|---|---|---|
| browse | `mtg_price_summaries_browser_v` | `applyMtgPrintedOnlyInQuery(query, null, ...)` adds `printed_only_in=eq.<value>` on the flat view's own column |
| source-filtered browse, and a source-filtered search | `mtg_price_summaries_by_source_v` with the `mtg_card_definitions_v!inner` embed | `applyMtgPrintedOnlyInQuery(query, "mtg_card_definitions_v", ...)` filters the embed |
| search (name, set code or card number typed, no shop selected) | RPC `search_mtg_price_summaries` | `mtgSearchPrintedOnlyInArgs` adds `p_printed_only_in` |

`app/dashboard/mtg-printed-only-in.ts` owns the values and both helpers; it mirrors `mtg-language.ts`.
For "Any printing" the helpers add nothing, so the default search sends exactly the request the function answered before the parameter existed.
`useCardData` takes `mtgPrintedOnlyIn` as an optional option defaulting to "all", so a caller that predates it reads every printing.

`printed_only_in` is also in `MTG_CARD_DEF_COLS`, so every MTG card read (Card Browser, Buy List, Scan Review) carries it, and `MtgPrintingBadges` shows the badge wherever an MTG card is identified.
Only Japan-only gets a badge.
English-only printings are mostly English promos and special products, far more common than Japan-only ones, and a badge on every one of those rows would stop being read; the filter reaches them instead.

`CardBrowser` renders the control only for MTG, beside the language menu, with the same 44px phone targets (`h-11` trigger, `min-h-11` items).
Like every other Card Browser filter it is component state: it resets on a game change and resets the page when it changes.

## Why a stored column

The exclusivity view `mtg_printing_exclusivity_v` computes a printing's languages from Scryfall's snapshot at read time, through an unnest no index serves.
A filtered browse would recompute it on every page against the authenticated role's 8-second statement timeout.
The weekly job already owns that snapshot, so it writes the answer once and the browse reads an indexed column.

## Why English-only needs the Japanese gate

Scryfall misses Japanese printings in some sets (the backend's `keep_all` policy, mostly Universes Beyond and Commander products).
A printing Scryfall knows only in English is labelled English-only only when the gate says Japanese is not allowed for it; otherwise it stays NULL rather than being mislabelled.
So "English-only printings" is a conservative list: everything on it is English-only, and some English-only printings are missing from it.

## Dependency

Every MTG card read names `printed_only_in`, and PostgREST answers a select naming a missing column with a 400 for the whole page.
This change must therefore be deployed only after backend migration 000737 is applied.

## Tests

- `mtg-printed-only-in.test.ts`: the values and both helpers.
- `use-card-data-mtg-printed-only-in.test.tsx`: the predicate on each read path, on the read that is counted and paged, combined with the language control, and absent for "Any printing".
- `CardBrowser.test.tsx`: the control is MTG-only, sends its value to the hook and resets on a game change.
- `MtgPrintingBadges.test.tsx`: the badge appears for Japan-only printings only.

## Goals

- Find the printings that exist in only one language from the main MTG view, on every read path, with counts and pages that agree with the rows shown.
- Make a Japan-only printing recognisable wherever it is listed.

## Non-goals

- Exclusivity for other languages (Spanish-only, Italian-only and so on); the column holds Japanese and English only.
- Distribution channel or region (store championship, regional promos); those stay on the Japan Shop Deals page.
- A Pokemon equivalent; Pokemon's Japanese exclusivity is curated separately (`docs/japanese_exclusivity.md`).
- Keeping the choice in the URL, which no Card Browser filter does today.
