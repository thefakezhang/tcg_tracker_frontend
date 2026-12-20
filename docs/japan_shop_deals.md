# Japan shop deals (MTG)

The **Japan shop deals** view (`JapanShopDealsView.tsx`, slug `jp-shop-deals`, under Catalog) shows the MTG cards worth buying at the Japanese shops we read: Near Mint asks that clear a US exit, rebuilt twice a day.
It is the year-round form of a buy list once built by hand, backend #3200.
Rules `trip6-v3` (backend #3272, migration 000720) add the copies already held, days of supply, Card Kingdom as a second exit, and the asks a check held back.
Rules `trip6-v4` (backend #3394, migration 000726) cap what a copy realizes on TCGplayer at the price it would be listed at, and the page shows that price beside the exit.
Rules `trip6-v5` (backend #3395, migration 000730) work that price from the competing TCGplayer listings themselves, and add two reasons for it: the playset price and the sales estimate.
The other direction, cards bought in the US for a Japanese shop's bid, is the US to Japan buys view (`docs/us_japan_buys.md`).

## Architecture

- The backend job `build-mtg-jp-deals` (backend `docs/mtg_jp_shop_deals.md`) writes one build at 11:00 and 16:30 JST to `mtg_jp_shop_deal_builds`, `mtg_jp_shop_deals` and, from `trip6-v3`, `mtg_jp_shop_deal_holds`.
- The view reads the newest build row, then that build's lines from `mtg_jp_shop_deals_v` filtered by `build_id`, paged with `selectAll` on the line key.
  Reading by id means a build that lands while the view pages cannot mix two lists.
- `mtg-jp-deals.ts` holds the pure parts: row types and column lists, the filter and sorts, the per-shop summary, the new and stale tests, and `ckNote`, which decides what a line says about Card Kingdom.
  Every number shown is the backend's; the browser only filters, sorts and labels.

### One page for the database before and after migrations 000720 and 000726

The page and the backend ship in either order, so the page must read the database before and after each migration.

- The build's `rules_version` picks the column lists (`hasV3Columns`, `hasV4Columns`).
  A `trip6-v1` or `trip6-v2` build is read with `JP_DEAL_COLS_V2` and `JP_DEAL_BUILD_COLS_V2`, the lists as they were before 000720, and the holds view is not read at all.
  A `trip6-v3` build is read with `JP_DEAL_COLS_V3` and `JP_DEAL_BUILD_COLS`.
  Any later version is read with `JP_DEAL_COLS`, which adds the 000726 columns, so the backend must not write a new rules version before its migration is applied.
  `trip6-v5` adds no column, only two values of `tcgplayer_list_basis`, so it is read as a `trip6-v4` build; `usesListingDepth` picks its rules note.
- A build of a rules version can only exist after its migration, because its INSERT names the new columns.
  So on the forward rollout the page never names a column or a view the database lacks.
- The newest build row is first read with the old list, because its rules version is not known until then; a `trip6-v3` build's row is read once more by id for the Card Kingdom part of its totals.
  That second read only adds the exit split to the summary, so any other failure of it keeps the first row and the list; the summary then shows the total alone.
- A build can outlive its columns if a migration is rolled back under it.
  When the database refuses the newer columns (`isMissingSchema`: 42703, 42P01, PGRST204, PGRST205), the page reads the lines again with the next older list (`JP_DEAL_COLS`, then `JP_DEAL_COLS_V3`, then `JP_DEAL_COLS_V2`), renders the build as that older build and says so in an amber note above the list, instead of blanking with a schema error.
  Any other failure of the lines read is a real error and shows the page's error with Retry.
- An older build renders as it did: five columns, one exit, the old rules note, no days-of-supply sort and no new toggles.
- The holds are a side list.
  A failed holds read is tried once more (`HOLDS_READ_ATTEMPTS`), except when the view is missing, which fails the same way every time.
  If it still fails, a note under the table says so with a Retry that reads the build again; the deals are never blanked.
- Never add a column to the `_V2` or `_V3` lists; `mtg-jp-deals.test.ts` pins them.

### Times

`ask_observed_at`, `cardkingdom_bid_at` and `us_listing_read_at` are `timestamp without time zone` columns holding UTC, so PostgREST sends them with no zone.
`Date.parse` reads such a string as local time, which moved every read time by the viewer's UTC offset until `utcIso` was added.
Read those columns through `utcIso`, never directly.

## What it shows

- A summary: lines, copies, cost in yen and profit, and when the build was made, amber when the build is more than 30 hours old.
  From `trip6-v3` it shows the two exits apart, from the build row: "TCGplayer {lines} lines, +{profit}" and "Card Kingdom {lines} lines, +{profit} (not proven: no Card Kingdom sale yet)".
  The parts are whole dollars that add up to the total beside them: the TCGplayer part is the rounded total less the rounded Card Kingdom part (`splitExitProfit`).
  It also counts the asks skipped because enough copies are held (`counts.held_no_room`) and the Suruga-ya marketplace offers left out (`counts.marketplace_offer`), and says in amber when the build read no fresh Card Kingdom bid (`counts.cardkingdom_bid_cards` is 0).
- One chip per shop with its line count, which filters the list.
  A shop whose oldest line was read more than 36 hours before the build gets an amber dot; Suruga-ya and Hareruya cross it routinely because of how their crawls run (backend #3201 re-checks them).
- Per line, at every width:
  - the card with its language and foil badges, set and number, full art and the catalog's misc word;
  - badges: New (first appeared in the last 24 hours), Japan only, "Card Kingdom, second exit" (the line's exit, with "not proven" in its tooltip), US-wide gap, Card Kingdom bid conflict, title not checked, and "you hold {n}";
  - the shop, linked to the listing (https only), its condition code and read time;
  - the ask in yen and dollars, and under it Card Kingdom's cash bid and quantity ("CK $30.00 x4", whole dollars from $100 so the label stays short), linked to Card Kingdom's page, struck through when the bid is a conflict;
  - profit per copy, the copies worth buying, the exit in words ("sell on TCGplayer" or "sell to Card Kingdom") and one sentence about Card Kingdom.
- Per line, when the view is wide: the US value and where it came from, or the reason TCGplayer is not an exit, with Card Kingdom's bid and net; and the days of supply.
  Where the US value column is hidden, the profit cell's tooltip carries the US value and its source, and on an older build the 60-day sales.
- From `trip6-v4` a copy is expected to realize the share of the sold price the rules take (`TCGPLAYER_REALIZATION`), or the price the copies would be listed at when that is lower, never both discounts; see "What every figure includes" below.
- Filters: shop, a card, set or number search, New only, "90 days or less" and "Card Kingdom exit".
- Sorts: profit per copy, total profit, newest, cheapest and fastest (days of supply, a line with no figure last).
- A line whose ask was re-checked on the shop's product page (Suruga-ya, daily; backend #3201) says "re-checked" with that time instead of "read", and the summary counts the lines a re-check dropped because the shop no longer had its own copy (`counts.rechecked_out`).
- "Check before buying", collapsed under the table: the asks of `mtg_jp_shop_deal_holds_v`.

### What every figure includes

Whether the 85% realization had already come off a figure was not clear from the page, so every money figure says what it includes, and each TCGplayer line shows its chain.
The page works out no rule: every figure is a stored column (`chainOf`, `stageOf`), and the page only picks which label goes with it.

The chain of a `trip6-v4` line, in the US value column (headed "TCGplayer: sold, used, net"):

| figure | column | label |
|---|---|---|
| the price used, first and largest | `tcgplayer_exit_usd` | "used: the list price, lower than 85% of sold", or "used: 85% of sold, lower than the list price" |
| the sold price | `anchor_usd` | "sold {price}, before 85%", with where it came from |
| 85% of it | `tcgplayer_realized_usd` | "85% of sold {price}" |
| the list price | `tcgplayer_list_usd`, `tcgplayer_list_basis` | "list {price}: " and why, by basis (below) |
| the net per copy | `tcgplayer_net_usd` | "after 85% and fees", or "after fees (list price, no 85%)" when the list price was used |

The reason beside the list price, by `tcgplayer_list_basis` (`listReason`):

| basis | from | reason |
|---|---|---|
| `cheapest` | `trip6-v4` | "a cent under the cheapest TCGplayer copy" |
| `estimate_floor` | `trip6-v4` | "90% of the {estimate} sales estimate, above the cheapest TCGplayer copy" |
| `playset`, at or over the estimate's floor | `trip6-v5` | "a cent under the 4th competing TCGplayer copy, counted from the cheapest (the playset rule, with 4 or more of your copies)" |
| `playset`, under the floor | `trip6-v5` | "a cent under the 4th competing TCGplayer copy, counted from the cheapest: 4 competing copies are listed under 90% of the {estimate} sales estimate" |
| `estimate` | `trip6-v5` | "the {estimate} sales estimate: competitors list fewer than 4 copies" |

The backend gives a `playset` list price two ways: the playset rule for 4 or more of your copies, and the floor giving way to 4 competing copies listed under it, whatever your copies.
Only the second sits under the floor (90% of the estimate, rounded up to the cent), so `playsetUnderFloor` tells them apart from the stored list price and estimate; it computes no price.
A basis the page does not know reads as the cheapest copy.
The reason only says which rule set the list price; whether the 85% came off is said by the price used and the net, as for every basis.
The rules note of a `trip6-v5` build (`jpDeals.rulesNoteV5`) words the list price the same way: a cent under the cheapest competing copy, or under the 4th for 4 or more copies, never under the floor unless 4 competing copies are listed under it.

- The profit per copy carries its label under it: "after 85%, fees and cost", "after fees and cost (list price, no 85%)" when the list price was used, or "after Card Kingdom's allowances and cost, not the 85%" on a Card Kingdom line.
  The profit for the line, the profit a copy times the copies, is shown when a line has more than one copy.
- The column headers say the stage: "Ask (your cost)", "Profit a copy, after costs", and "Sold price, before 85%" on a build before `trip6-v4`.
- Where the US value column is hidden, the chain is one line: the profit cell's tooltip; the row under a line on a phone; and, between the phone layout and the width that shows the US value column, a line in the profit cell.
- A line of a build before `trip6-v4` shows the sold price, labelled before 85%, and the net, labelled after 85% and fees: those builds store no 85% figure, and the page does not compute one.
- The build's totals say they are after all costs; the TCGplayer part says "after 85%, fees and cost", or "after 85% or the list price, fees and cost" from `trip6-v4`; the Card Kingdom part says it is after its own allowances and cost, not the 85%.
  The page shows no per-shop totals: a shop's chip counts its lines.
- Card Kingdom's figures name its own allowances and say they are not the 85%: its net in the US value column, its profit, and the "covers the ask" sentence.
- A hold's would-be profit says which costs it is after, by its exit.
- The reason TCGplayer is not an exit under the $5 floor names the sold price as before the 85%, or the list price as used in full, beside the net.

### Days of supply

The column is labelled "Days of supply (60-day sales)": copies listed on TCGplayer divided by the copies sold in 60 days, times 60, computed by the backend with the same sales figure as the copy cap.
The cell shows the days, then "{supply} listed, {sales} sold in 60 days".
A card with supply and no sale in 60 days has no days figure and says "no sale in 60 days".
When TCGplayer's listing figures were read more than 36 hours before the build (`STALE_US_LISTING_HOURS`), the cell adds an amber "read {date}".
When the view is narrow the profit cell carries "{n} d supply" instead, amber when stale, with the listed and sold figures in its tooltip.
The "90 days or less" filter (`FAST_SUPPLY_DAYS`) keeps 90, drops 91 and drops a line with no figure.
No line is removed for being slow; this is a filter and a sort.

### Card Kingdom

Card Kingdom is a second exit, and it is not proven: no Card Kingdom sale is on the books, so its net rests on allowances.
The sentence on a line comes from `ckNote`, and the figure in it is always the backend's:

| kind | when | sentence |
|---|---|---|
| `exit_beats` | a Card Kingdom line on a card TCGplayer could also sell | "Card Kingdom beats TCGplayer by {x} a copy" |
| `exit_under_floor` | a Card Kingdom line on a card that sells on TCGplayer under the $5 floor | "TCGplayer nets {net} at about {anchor}: under the $5 floor. Card Kingdom nets {ck}" |
| `exit_only` | a Card Kingdom line on a card with no TCGplayer exit, including one with no recent TCGplayer listing | "Card Kingdom only: {reason}" |
| `beats_fewer_copies` | a TCGplayer line although Card Kingdom nets more a copy | "Card Kingdom pays {x} more a copy but is buying {qty}; TCGplayer takes {copies}" |
| `covers_ask` | a TCGplayer line; Card Kingdom also clears the ask | "Card Kingdom covers the ask: +{x} a copy" |
| `under_ask` | a TCGplayer line; Card Kingdom's net is under the ask | "{x} under the ask at Card Kingdom" |
| `conflict` | the bid is more than 1.5 times the card's own US price | "Card Kingdom bid conflict: not counted" |
| `unchecked` | there is no US price to compare the bid with | "Card Kingdom bid not counted: no US price to check it against" |
| `none` | no fresh bid, or a build before `trip6-v3` | nothing |

- "Beats" is the difference of the two per-copy nets (`cardkingdom_over_tcgplayer_usd`), whichever exit the card's plan chose.
- A conflicting or unchecked bid is never read as money: the view returns no Card Kingdom profit for it, and `ckNote` checks the bid's check before anything else.
- The reason TCGplayer is not an exit is the stored `tcgplayer_gap`, in words: under the $5 marketplace floor (with what it sells for and nets), no sale since a date, too few sales to price, no sale in 30 days, no price, or no TCGplayer listing read recently, so no price to list the copies at.
  The price quoted beside the net under the floor is the list price where it binds, else the sold value (`tcgplayerSellsAt`).
- `beats_fewer_copies` has two more wordings, so that the sentence is true on every line.
  A line whose title was never checked says so, because the Card Kingdom plan could not take that ask.
  A line where Card Kingdom is buying as many copies as the list holds says that TCGplayer earns more over the card's copies.
  The copies compared with Card Kingdom's quantity are the card's across its shops (`copiesByCard`), because the copy cap and the quantity are per card.
- "US-wide gap" marks a checked bid above TCGplayer's cheapest delivered listing: the card can be bought in the US for less than Card Kingdom pays, so the spread is Card Kingdom paying up, not Japan being cheap.

The figures the wording quotes (the Card Kingdom allowances and postage, the 1.5 times guard, the $5 floor, the 36 hour bid age, the share of the sold value a copy realizes, the list price's floor share of the sales estimate) are named constants in `mtg-jp-deals.ts` that mirror the backend's `internal/mtgjpdeals/rules.go` and `listprice.go`.
They are wording only: nothing on a line is computed from them.
A change to those backend constants must change them here in the same release.

### Check before buying

A `trip6-v3` build keeps the asks that clear the bar but that a check stopped, in `mtg_jp_shop_deal_holds`.
The view lists them in a collapsed section under the table, one row per hold: the card, the reason in words, the shop link and ask, "would be +{profit} a copy via {exit}", and Card Kingdom's bid and page.
They are outside every total, and the section's header says so while it is closed; most of the profit shown there is false, which is why they are held.
The section follows the shop filter and the search, and puts the largest would-be profit first.

| reason | words |
|---|---|
| `other_finish` | listed as the other finish |
| `foreign_marker` | the title names a stamped or reprint version |
| `numberless_ambiguous` | the shop gives no collector number and more than one printing matches |
| `title_unread` | the shop's listing has not been re-read since the check was added |
| `cardkingdom_conflict` | Card Kingdom lists {bid}, more than 1.5 times the card's US price of {ref}; one of the two is probably another printing |
| `cardkingdom_unchecked` | no US price to check Card Kingdom's bid against |

## Layout

The view lays itself out by its own width (Tailwind container queries on the view's root), not the window's.
In the dashboard the view gets the window, less the 16rem sidebar from the `md` width up, less the main pane's padding (0.75rem a side, 1.5rem from `sm`), less its own 1rem a side.
That is 304 pixels on a 360 pixel phone, 334 on a 390 pixel one, 432 in a 768 pixel window, 688 at 1024 and 944 at 1280.
A desktop browser's scrollbar takes up to 17 pixels more, and the breakpoints leave room for it.
At 768 pixels the window's `md` breakpoint would have shown five columns in a phone's width, and before this the table scrolled sideways inside its box on a phone with the profit off the screen.

| view width | layout |
|---|---|
| under 36rem (a phone, or a window from 768 to 911 pixels, where the sidebar is docked) | Card, Ask, Profit; under each line a second row with the shop, the exit and the Card Kingdom sentence at full width |
| from 36rem | the Shop column; the exit and the sentence under the profit |
| from 40rem (a 1024 pixel window with the sidebar open) | the US value column |
| from 56rem (a 1280 pixel window with the sidebar open) | the days-of-supply column |

In the phone layout only figures and capped badges are kept from wrapping: the foil badge is capped, a card name may break inside a word, and the bid label is compact.
Under 18.5rem (a phone narrower than 360 pixels) the three cells give up more padding and the bid's quantity may drop under it, so the table fits a 320 pixel phone.
The page never scrolls sideways, and the table fits its box at every width checked, from 320 to 1,920 pixels.
Every control is 44 pixels tall on a phone.

## Checks

- `mtg-jp-deals.test.ts`: the column lists for each rules version, every threshold, the sorts and filters, `ckNote` for each kind, `listPriceOf` with every basis and an unknown one, `playsetUnderFloor`, `usesListingDepth`, `tcgplayerSellsAt`, `stageOf`, `chainOf`, the missing-schema codes and the exit split.
- `JapanShopDealsView.test.tsx`: the reads made on a `trip6-v2`, a `trip6-v3` and a `trip6-v4` build, a `trip6-v3` build on a database without its columns, a `trip6-v4` build on a database without the 000726 columns, a failed second build read, a line with no sold anchor, the labelled chain of a line where the list price is used, where it is over the sold value and where it is between that share of the sold value and the sold value, the labels of every figure on older builds, a card with no recent TCGplayer listing, a `trip6-v5` build's playset price over and under the floor and its sales estimate list price in English and Japanese with its rules note, the bid in the ask cell, the conflict wording, the exit split, the holds, a holds read that fails once, and one that fails until Retry.
- `npm run test:e2e:jp-shop-deals` renders the real view at `app/e2e/jp-shop-deals`, beside the real sidebar and inside the dashboard's main pane, in a browser at 320, 360, 390, 768, 1024, 1280 and 1440 pixels, in English and Japanese.
  It plays the database before the migration (every newer column refused with 42703, no holds view), a `trip6-v3` build, a `trip6-v3` build whose holds read fails once or until Retry, and a `trip6-v3` build on a database without its columns.
  It checks the view's width against the dashboard's geometry, no horizontal page scroll, a table that fits its box, the columns shown at each width and 44 pixel controls on a phone.
  It needs no database and no Docker: the reads are answered from `fixture-data.json`, whose cards, prices and counts are made up, with the widest content a phone row can hold.
  Its builds are `trip6-v2` and `trip6-v3`; a `trip6-v4` build, whose US value cell can hold two more short lines, is not in it yet.

## Goals

- The trip list, permanent, in the app the operator already uses, readable on a phone in a shop.
- Staleness visible per shop, per line and per figure, never hidden.
- Every Card Kingdom figure marked for what it is: a bid, an allowance, a conflict, never a proven sale.
- Nothing a check stopped disappears: it is listed with its reason, outside the totals.

## Non-goals

- Buying, ordering or acting on a hold.
- Editing a line or the rules: the rules are the backend's (`internal/mtgjpdeals`).
- Computing any figure in the browser.
- Removing or demoting slow lines.
- Pokemon.
- The shop's own listing title, which the backend does not store; the link opens the listing.
