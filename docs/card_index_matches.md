# Card Index: the Matches tabs

Card Index > Pokemon > **Matches** and Card Index > MTG > **Matches** list the match memory: what a source calls a card, and which card that is.
`PokemonMatchesTab.tsx` reads `pokemon_card_matches_operator_v`; `MtgMatchesTab.tsx` reads `mtg_card_matches`.
The memory itself, its keys and how the matcher reads it are in the backend's `docs/match_memory.md`.

## Why

Confirming a listing in Match Review writes a memory row, and the next populate reads that row before its own inference.
So a wrong confirm keeps sending that listing to the wrong card on every run until the row is removed.
Pokemon has had this tab since match memory shipped.
MTG memory arrived with backend #2113, 4,944 rows backfilled on 2026-11-29, and until this tab the only way to remove a wrong one was SQL.

## Goals

- See every remembered match: the source, the listing as the source wrote it, and the card it routes to.
- Find a row by the reported name, set or number, or by the target card's uid (full, or the 8-hex prefix the Card Index shows), so pasting a card's uid lists every row that routes to it.
- Filter by source, from a source list that is complete however many rows there are.
- Remove (forget) a wrong row, with the failure shown beside the list if the RPC refuses.

## Non-goals

- Adding an MTG row by hand.
A row is only read when it spells the parser's tuple exactly (source, name, set, number, art type, foil type, misc, language, finish), so the place to make one is Match Review, where the tuple comes from the listing itself.
The Pokemon tab keeps its add form, which binds through a platform id (`card_index_bind_pokemon_match`).
- Editing a row in place.
Forget it, and confirm the listing again in Match Review.

## Architecture

### MTG

- The rows come from `mtg_card_matches` in `(name, match_id)` order, a total order, read in pages of 200 (`MTG_MATCH_PAGE`) up to the number asked for, advancing by the rows actually returned so a page larger than the PostgREST row cap still comes back whole.
"Load more" asks for 200 more.
The count is the table's (`count: "exact"` on the first page), so the header says "Showing 200 of 4,944", not "200 matches".
- Each row's target card is read from `mtg_card_definitions_v` by `card_uid` through `selectAllByIds`; one definition per uid, so the read is bounded by the page, not the data (14 ms for 200 rows on cloud).
- The reported side shows the source's name and the parts of its tuple worth reading (`reportedCrumbs`): the parser's defaults (`NON_FULL_ART`, `STANDARD`, `UNKNOWN`) are left out, language and finish are `MtgPrintingBadges`, and a treatment word on a non-foil listing stays, because it is what the source wrote.
The target side shows the card's name, set, number and misc, its badges, and its `UidChip`.
- Forget is two taps: the bin turns into a "Forget" button, and only that calls `card_index_remove_mtg_match(p_match_id)`.
A single tap on a phone list is too easy to land by accident for a write that changes what the next run matches.
- Every row's note is the backfill's, so a note is the row's tooltip rather than a line of text.
- On a phone each row stacks (source and the forget button, then the reported listing, then an arrow to the card), with a 44-pixel forget target; from `md` up it is four columns under a header.

### The source chips (both games)

The chips list the distinct sources through `selectDistinct` (`lib/supabase/select-distinct.ts`), which asks for the smallest source, then the smallest one after it, until none is left: one row per request, so the row cap never applies.
Before this the Pokemon tab read the source column with `.limit(5000)` and de-duplicated it in the browser.
PostgREST clamps that read to 1,000 of the view's 36,204 rows, and on 2026-11-29 the first 1,000 held 14 of the 15 sources: `snkrdunk` could not be filtered to.

## Tests

- `app/dashboard/MtgMatchesTab.test.tsx`: the page read past the row cap with targets attached, the search filter (text and uid prefix, and a name's comma and parentheses kept out of the `or()` syntax), the crumbs, the rendered rows and source chips, the two-tap forget calling the RPC, and an RPC failure shown as an alert.
- `lib/supabase/select-distinct.test.ts`: a source whose rows all sort past the cap is still found, and a column with too many values is refused.
- `app/dashboard/PokemonMatchesTab.test.ts`: both reads go through the operator-safe view.
