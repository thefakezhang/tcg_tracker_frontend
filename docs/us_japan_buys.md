# US to Japan buys (MTG)

The **US to Japan buys** view (`UsJapanBuysView.tsx`, slug `us-jp-buys`, under Catalog, beside Japan shop deals) shows the MTG cards worth buying in the US and selling to a Japanese shop: cards whose posted bid at Hareruya or Cardrush clears the bar on the landed US cost.
It is where the operator reads the daily build of backend #2769 (`thefakezhang/tcg_tracker#2769`).

## Justification

A scheduled job can write a table but cannot publish a page, and only a page can show how old the build is and which shop's bids were read when.
The list also changes meaning when a crawl is missed, so the rows a stale bid or a guard kept off the list have to stay visible instead of silently disappearing.

## Architecture

- The backend job `build-mtg-us-jp-buys` (backend `docs/mtg_us_jp_buys.md`) writes one build a day to `mtg_us_jp_buy_builds` and `mtg_us_jp_buys` (backend migration 000717).
- The view reads the newest build row, then that build's rows from `mtg_us_jp_buys_v` filtered by `build_id`, paged with `selectAll` on `card_id`.
  Reading by id means a build that lands while the view pages cannot mix two lists.
- `mtg-us-jp-buys.ts` holds the pure parts: row and build types, the column lists, the filter and sorts, totals, the held-row grouping, the series parser, the held-row banners, the tax wording and the age tests.
  Every money figure shown is the backend's, and so is the tax rate; the browser filters, sorts, sums the rows a filter left, and labels.
- The page selects 49 of the view's 52 columns.
  It leaves `exit_location_id` and `other_location_id` unread because it reads the shop names, and `tcgplayer_sku` because the product id makes the link.
  `mtg-us-jp-buys.test.ts` pins the selection against the column list of migration 000717, because a selected column the view does not have answers 400 for the whole page.
- The tables are readable by `authenticated` only and the view is `security_invoker`.
  The page exists only as a dashboard view behind the `/dashboard` auth guard: there is no API route and nothing under a public route.

### Before the first build

Until migration 000717 is applied the tables do not exist, and PostgREST answers the first read with `PGRST205` (HTTP 404).
`isMissingRelation` reads that, and Postgres `42P01`, as "no build yet", so the page shows the same empty state as an applied migration with no build: "No build has been written yet."
Only the build read is treated this way.
A missing column, a permission error or a timeout stays an error with the usual retry.

### What the page expects from the backend

- `cushion_pct` is a percent of the bid to two places (6.11 means the bid can fall 6.11%), and is negative on a held row under the bar.
  `paid_share` and `us_tax_rate` are fractions (0.9 is 90%), and `us_tax_rate` is zero for a build that adds no tax.
- `bid_held_censored` is true only where the run reaches the start of the shop's bid archive, and the page then writes "N+ days".
  False with a `bid_held_since` is an exact start.
- `bid_changed_at` is set for every run the build could read: it is the earliest read at today's price.
  With a `bid_prev_jpy` it is the date of a cut or a raise.
  With none it is a posting date only when the run is not censored, and the page then writes "posted N days ago".
  On a censored run with no previous price it is the start of the archive, where the bid may already have stood at that price, so the page writes no change line at all (`bidChange`); "N+ days" carries what is known.
- `first_seen_at` is the card's earliest appearance in any recent build, as a listed or a held row.
- A row whose `entry_source` is `median_listing` always has a `median_listing_usd`.
- Timestamps are `timestamptz`, so an age never shifts with the viewer's time zone.
- `builds.series` is an array of `{shop, language, foil, bids, previous_bids, read_at, age_hours, stale, stale_bids, list_rows, held_stale_rows}`, with `shop` a location name, `language` the catalog code (`en`, `jp`) and `foil` a boolean.
  An entry missing its shop, language, finish, bid count or stale flag is counted and reported in a chip, never drawn.
- `builds.counts.candidates_read` is shown when present.
- The four-week retention is not stored, so the page reads it back from the rows (`impliedRetention`: the median of `(expected_trip_usd + landed_usd) / (bid_usd * paid_share)`).

### Private figures stay out of this repository

This repository is public and the backend is not.
A build's rows, its counts and its read times, the shops' paid shares, the four-week retention and the bar are the operator's own data: they live in the backend and reach the browser only inside a build, behind the dashboard sign-in.
The page holds none of them, and neither may a test, a fixture, a comment or this document.
Every name, id, link, price, count, time and share in `mtg-us-jp-buys.test-fixtures.ts` is invented, and the file says so; never copy a fixture from a real build or a dry run.

### US sales tax

A build stores the rate it applied in `us_tax_rate`, and a build that adds no tax stores zero, so its landed cost equals the entry price.
The page reads the rate from the build row and states no rate of its own (`taxPercent`).

- For a stored rate of zero it says that no sales tax is added and that landed cost is the US entry price.
  It never prints a zero rate.
- For a build that stores a rate, it prints that build's own percent: a stored 0.05 reads "the US entry plus 5% sales tax".

The wording appears in the note under the list and in the titles of the two landed-cost lines of each row.
A test fails if any `usJpBuys.*` string, in either language, carries a percent that is not a figure read from the build.

## What it shows

- A summary from the build row: rows, landed cost, posted bids, posted spread, the spread at the shops' paid share today and after a four-week hold, and how many rows clear bought alone.
  Under it are the build time (amber past 30 hours), the rules version and the number of cards read.
  A warning appears when the rows read do not match the build's own counts.
- One banner per shop and language the list is missing rows from, each with a control that opens the held rows it counts.
  A banner counts every held row at its shop and language, and its control opens exactly those rows, whatever the list's filters are (`heldRowsOf`).
  A shop and language whose bids were stale at the build gets an amber banner with the hours since they were read and the number of rows held back.
  A series that was read in time while some of its bids were not, after a pass that wrote only part of it, gets an amber banner worded apart: some bids were read more than 36 hours before the build, with the oldest of them, and never that age as the series' read time.
  A shop and language where a guard held rows back, or a big card was left for the operator's call, gets a quiet banner with the count, because held rows are outside the table and nothing else above the list would say they exist.
  One shop and language with both gets one banner.
- Chips: one per shop and language with its read time and, per finish, the number of bids read with the change against the previous build as a plain number, and the count of bids past the stale line when a pass wrote only part of the series; the oldest US price read and the exchange rate with its read time (each amber past 48 hours before the build); and "Bid history unavailable" when the build could not read it.
  The alert threshold on bid movement lives only in the backend notice.
- The list: every row that clears, by default.
  Filters are the exit shop, the finish, "Clears bought alone" (off by default) and a card, set or number search.
  Sorts are posted spread, multiple, the four-week expectation, newest and bid held longest.
  When a filter narrows the list, the totals of the rows shown appear under the controls.
- Per row:
  - the card with its language and foil badges, set and number, a New badge for a listed row first stored in this build, "Clears alone", and the backend's labels (needs a basket, Cardrush foil, loses if cut, thin or wide cushion, new or raised bid, bid cut, no recent sale);
  - the exit shop linked to its bid page (https only), the bid in yen and dollars, how many days it has stood ("N+ days" when the run reaches the start of the shop's bid archive), its last change ("cut from ¥900 2 days ago") when one is known, when it was read and how many hours before the build that was, and the other shop's bid in yen, amber with its hours when it was read more than 36 hours before the build;
  - the US entry with its source ("sold median, 7 days", "lowest listing", "median listing, no recent sale"), the sold median when it is not the entry, the latest sold price, the last sale date, the lowest listing, the lowest shipped price and the median listing, sales in 60 days, copies listed, when the entry was read and how many hours before the build that was (amber past 48), and a TCGplayer link;
  - the posted spread, the multiple, the cushion, landed cost in a basket and bought alone, and the spread at the paid share and after a four-week hold, each with a title naming the share, the retention and that they rest on a few visits.
- "Held back (N)": rows stored with a reason, outside the list and its totals, grouped as stale bids, bid over 3x the US price, bid over the shop's own near-mint ask, and big cards.
  Big cards also show each expectation as a percent of landed cost.
  Opened from the "Held back" control, the held rows follow the list's filters, and a line says how many of them the filters leave.
  Opened from a banner, they are that banner's rows with no filter applied, and one control returns to all held rows.
  The shop filter also names a shop whose rows are all held, at zero listed rows.
- The New badge follows `first_seen_at`, which the backend stamps on held rows too.
  A held row is therefore never badged, and a row that an earlier build held back is not new on the day it lists: the backend keeps no date of first listing.
- The bid's read time is set against the build time on every row, held rows included, and is amber with a title when the bid was read more than 36 hours before the build.
  A row held as a big card can rest on such a bid, and neither its `held_reason` nor its labels say so.

Days held and days since a change are counted to the build time, not to now, so the page reads the same until the next build.

### Layout

Below `lg` each row is a block: the card across the top, then the exit bid beside the cost and spread.
The US entry detail sits between them from `md` and is hidden below it, where the cost block carries the entry price and its source in one line.
From `lg` the same markup is a four-column table.
It is one DOM, so nothing is drawn twice, and no width scrolls the page sideways.
Every control is 44 pixels tall on a phone.

## Thresholds

Each is a named constant in `mtg-us-jp-buys.ts` with a test.

| constant | value | meaning |
|---|---|---|
| `STALE_BUILD_HOURS` | 30 | the build is a day old plus slack: a run was missed |
| `STALE_BID_HOURS` | 36 | a bid read this long before the build is marked on its row; the operator's stale line |
| `STALE_INPUT_HOURS` | 48 | a US price or the exchange rate read this long before the build |
| `NEW_WINDOW_HOURS` | 12 | a listed row first stored this close to the build is new; builds are a day apart |

The bar, the tax rate, the paid shares and every guard are the backend's, and so is the decision to hold a row.
The page does not repeat them: it shows `held_reason`, `labels` and the stored figures.
`STALE_BID_HOURS` is the one line the page also holds, and it decides nothing: it only colours a read time (the exit bid's and the other shop's bid's) and words the banner of a partly written series, so a held row resting on an old bid cannot pass for a fresh one.

Signed dollar figures (spreads and expectations) render through `formatUsdSigned` in `lib/money.ts`.

## Goals

- Every clearing row visible by default, on a phone, with the evidence to weigh it.
- Staleness and held rows shown, never hidden: a missed crawl shows as a banner and held rows, not as a shorter list.
- The page loads before the backend migration exists.

## Non-goals

- No entry-price floor, in the default view or anywhere else (operator decision).
- No default filter beyond the backend's own held rows.
- No tax rate of its own: the page shows what the build stored.
- No copy counts: one copy per card, because no bid stores a quantity.
- No buying, holds or edits, and no rule lives here.
- Nothing public, and no committed browser fixture route for this page.
- Pokemon.
