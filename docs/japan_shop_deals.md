# Japan shop deals (MTG)

The **Japan shop deals** view (`JapanShopDealsView.tsx`, slug `jp-shop-deals`, under Catalog) shows the MTG cards worth buying at the Japanese shops we read: Near Mint asks that clear a US exit, rebuilt twice a day.
It is the year-round form of the buy list the operator used on Trip 6 (2026-11-30 to 12-10), backend #3200.
The other direction, cards bought in the US for a Japanese shop's bid, is the US to Japan buys view (`docs/us_japan_buys.md`).

## Architecture

- The backend job `build-mtg-jp-deals` (backend `docs/mtg_jp_shop_deals.md`) writes one build at 11:00 and 16:30 JST to `mtg_jp_shop_deal_builds` and `mtg_jp_shop_deals`.
- The view reads the newest build row, then that build's lines from `mtg_jp_shop_deals_v` filtered by `build_id`, paged with `selectAll` on the line key.
  Reading by id means a build that lands while the view pages cannot mix two lists.
- `mtg-jp-deals.ts` holds the pure parts: row types and column lists, the filter and sorts, the per-shop summary, and the new and stale tests.
  Every number shown is the backend's; the browser only filters, sorts and labels.

## What it shows

- A summary: lines, copies, cost in yen and profit, and when the build was made, amber when the build is more than 30 hours old.
- One chip per shop with its line count, which filters the list. A shop whose oldest line was read more than 36 hours before the build gets an amber dot; Suruga-ya and Hareruya cross it routinely because of how their crawls run (backend #3201 re-checks them).
- Per line: the card with its language and foil badges, set and number, full art and the catalog's misc word; a New badge for a line that first appeared in the last 24 hours; Japan only for an exclusive printing; the shop, linked to the listing (https only), its condition code and read time; the ask in yen and dollars; profit per copy and the copies worth buying; and, from the `md` width up, the US value, where it came from and the card's 60-day sales.
- Filters: shop, a card, set or number search, New only; sorts by profit per copy, total profit, newest and cheapest.
- A line whose ask was re-checked on the shop's product page (Suruga-ya, daily; backend #3201) says "re-checked" with that time instead of "read", and the summary counts the lines a re-check dropped because the shop no longer had its own copy (`counts.rechecked_out`).

The table hides the US value column below `md`; the profit cell carries it in its tooltip.
Every control is 44 pixels tall on a phone.

## Goals

- The trip list, permanent, in the app the operator already uses, readable on a phone in a shop.
- Staleness visible per shop and per line, never hidden.

## Non-goals

- Buying, holds or ordering.
- Editing a line or the rules: the rules are the backend's (`internal/mtgjpdeals`).
- Pokemon.
- The shop's own listing title, which the backend does not store; the link opens the listing.
