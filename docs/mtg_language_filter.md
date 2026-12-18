# MTG Card Browser language filter

## What it is

The MTG Card Browser has a language control with three values: All languages (the default), English only, and Japanese only.

An MTG card row is one (language, finish) variant of a printing, so the English and the Japanese copies of one printing are separate rows with separate prices and separate deals.
The control narrows which rows are listed.
It never changes what a row's prices mean.

## Architecture

`app/dashboard/mtg-language.ts` owns the values and the two query helpers.
The values are the catalog's codes, `en` and `jp`, never the UI locale `ja`; `mtgLanguageLabel` in `MtgPrintingBadges.tsx` stays the one place that turns a code into a name, and the control's labels use it.

`useCardData` takes `mtgLanguage` and applies it on the server on every MTG read path, so the count, the sort and the pages all describe the filtered set:

| path | read | predicate |
|---|---|---|
| browse | `mtg_price_summaries_browser_v` | `applyMtgLanguageQuery(query, null, ...)` adds `language=eq.<code>` on the flat view's own column |
| source-filtered browse, and a source-filtered search | `mtg_price_summaries_by_source_v` with the `mtg_card_definitions_v!inner` embed | `applyMtgLanguageQuery(query, "mtg_card_definitions_v", ...)` filters the embed; `!inner` drops summary rows whose card does not match |
| search (name, set code or card number typed, no shop selected) | RPC `search_mtg_price_summaries` | `mtgSearchLanguageArgs` adds `p_language` |

For "All" the helpers add nothing.
In particular the search request carries no `p_language` key at all, so the default search is the request the function answered before the parameter existed (backend migration 000724), and it keeps working whichever order the frontend and the migration are deployed in.

`CardBrowser` renders the control only for MTG, as a dropdown beside the shop menu, with the same 44px phone targets as the other filter menus (`h-11` trigger, `min-h-11` items).
Like every other Card Browser filter it is component state: it resets to All on a game change and resets the page when it changes.
No Card Browser filter is kept in the URL, so this one is not either.

## Why server-side on every path

The browser's MTG read paths share no SQL (AGENTS.md, "Both read paths, or the label silently disappears").
A predicate added to one and not the others does not fail; the page quietly lists every language under a control that says otherwise, and the pager counts rows the page will never show.
`use-card-data-mtg-language.test.tsx` pins the predicate on each path, on the read that is counted and paged.

## Dependency

The two browse paths need nothing new from the backend: both views already carry the card language.
A typed search with a language selected needs backend migration 000724, which adds `p_language` to `search_mtg_price_summaries`.
Until it is applied, that one combination answers with PostgREST's missing-function error, so this change should be deployed after the migration is applied.

## Goals

- One language control for MTG, applied server-side on all three read paths, so the count, sort and pagination agree with the rows shown.
- No change to any request when the control is on All.

## Non-goals

- A Pokemon language filter.
  The Pokemon browse is already Japanese apart from a small exception for English definitions with a positive Japanese bid, so a toggle there would only hide that exception.
- Keeping the choice in the URL, which no Card Browser filter does today.
- Changing which languages a printing has catalog definitions for.
