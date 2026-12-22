# Purchase cost, overhead share and real profit

Every card and sale view shows three figures side by side (backend issue #3464):

| figure | what it is | source |
|---|---|---|
| **Purchase cost** | what the copies cost to buy, with their lot's shipping, tax and fees | a sale: `sales_ledger_v.cogs_usd`; a line: `allocated_cost_usd`, or `inventory_economics_v.landed_cost_usd` less the overhead share |
| **Overhead share** | the copies' part of their trip's travel (airfare, lodging, food and other trip expenses) and of the costs of the partner shipments that carried them, spread over a pool's lines by cost | a sale: `sales_ledger_trip_overhead_v.overhead_alloc_usd`; a line: `trip_overhead_alloc_usd + shipment_overhead_alloc_usd`, or `landed_overhead_alloc_v` |
| **Real profit** | net sale (gross less selling fees) minus the purchase cost and the overhead share | a sale: `margin_usd - overhead_alloc_usd`; a line: `inventory_economics_v.profit_usd` |

A card that has not sold shows the cost it **carries** instead of a profit: its purchase cost plus its overhead share (`inventory_economics_v.on_hand_cost_usd`, `inventory_holdings_v.total_cost_usd`).

The operator asked for it on 2026-12-21: "i want to know how much the purchase cost of cards are, but when im calculating profit from a card I also need to know what portion of travel expenses it is shouldering so I can actually calculate my real profit".

## Sold for dollars (backend #3473)

The business buys cards in Japan and sells them in the US (the import leg), and buys cards in the US to sell in Japan (the export leg).
The yen from a sale made in Japan is spent there at once on Japanese cards, so its margin does not come back as cash: it sits in the cost of the Japanese stock until those cards sell in the US.
The operator asked for it on 2026-12-21: "US to JP profits feels a little bit like lying... those are not real profits and they have been rolled into the inventory".

So a profit figure counts the sales made for dollars, and a trip's margin sold in Japan is added to its real profit only as the Japanese stock it bought sells for dollars.
What has not been released yet is shown on its own line as still in Japanese stock and is never added in.

### The rule

`app/dashboard/japan-stock.ts` is the one place that decides, per sale in `sales_ledger_v`:

| the sale | where its margin goes |
|---|---|
| something came back (`gross_usd > 0`) and it was paid in yen (`orig_currency = 'JPY'`) | in Japanese stock |
| something came back and the buyer is in Japan (the customer's `location` names Japan or a Japanese city, in English or Japanese) | in Japanese stock |
| anything else, including a $0 write-off | sold for dollars |

- The buyer test catches a sale to a buyer in Japan that was booked in dollars, which the currency alone would count as a dollar sale. A buyer in Japan needs a location for that test to see them.
- A write-off stays with the dollars: nothing came back to buy stock with, so its cost is a dollar loss.
- The leg is not part of the rule. An import-leg card sold back to a shop in Japan for yen sits in Japanese stock too, and an export-leg card sold on eBay or to a US buyer is sold for dollars.
- A reverted sale is out of both, as it is everywhere else.

### Releasing it as the Japanese stock sells

Per trip (`tripRelease`):

- **sold share** (`soldShareOf`) = purchase cost of the trip's import copies sold for dollars ÷ (purchase cost of all the import copies it bought − those written off − those sold in Japan), capped at 1. The copies that left without dollars are out of both sides, so a trip whose Japanese stock is all gone reaches 100%. Purchase cost is the line's cost without its overhead share; a sold or written-off copy's is its sale layer's `cogs_usd` (`inventory_economics_v.sale_activity`), so a reverted sale and its reversal cancel.
- **released** = the trip's margin sold in Japan (both legs) × the sold share. A loss sold in Japan is released at once, in full: a profit figure never holds a loss out.
- **real profit** = the margin on sales made for dollars + released − all of the trip's costs, which is `get_trip_pnl.realized_net_usd` − the margin sold in Japan + released.
- **still in Japanese stock** = the margin sold in Japan − released, shown on its own line and never in a profit.

A trip that bought no Japanese stock releases no gain.
Margin sold in Japan on no trip has no trip's stock to sell: a gain stays in stock, a loss is released at once.
The all-time figure still in Japanese stock is the sum of each trip's and the no-trip gain, so it agrees with the trips overview's column.
Beside real profit the screen says what it includes ("Includes $X of margin sold in Japan, after purchase cost, released as the Japanese stock sold (Y% sold)", or for a loss "Includes a loss of $X sold in Japan, after purchase cost, counted at once").
The figure moves as the trip's import stock sells, and also when a later sale in Japan is booked to the trip.

Where a total is over all time it adds every trip's release, which is exact.
A total over a set of sales or lines (All sales, the trip Sales tab, Inventory economics, the Business Health segment table) counts dollar sales only and says so, and the margin of its sales in Japan is shown apart as "Sold in Japan".
Those screens load a slice (the newest 300 sales, the first 1,000 lines, or a search), not the whole of each trip's import stock that a release rate needs, and the rate itself is only final once every sale in Japan on the trip is booked, so a release attributed to a period could still move afterwards.
The release is therefore given per trip and all-time only.

### Where it shows

| screen | in the profit | apart |
|---|---|---|
| trip P&L | import margin and export margin sold in the US, after purchase cost; real profit with the released part, and what it includes | a dashed box, "Sold in Japan, after purchase cost: still in Japanese stock · Not in real profit": the unreleased part, of how much sold in Japan, and the share sold |
| trips overview | each trip's import margin, export margin sold in the US, real profit with the released part named under it, and ROI on it (over the trip's lots, as `trips_overview_v` counts them, plus its costs); the position strip's margin and real profit (`trip_position` less every sale made in Japan, plus every release). The headers are short and wrap, with the full wording in their titles, so every column fits a desktop screen; a failed position read leaves the trips listed and the position as dashes | a column per trip ("Still in JP stock") and a line under the position strip: what is still in Japanese stock |
| Business Health | the all-time realized margin (`business_cash_position_v.realized_margin_usd` less the sales made in Japan, plus every release) | under the headline, what it includes and what is still in Japanese stock; "of which sold in Japan, after fees" under sales net; the segment table counts dollar sales only, with a "Sold in Japan, after purchase cost and overhead share" column |
| Finances overview | net income stays the general ledger's, with every sale in it | a note under it: how much margin sold in Japan it includes, how much of that the trips have released, and how much is still in Japanese stock, with the same release as the trips overview |
| All sales, trip Sales tab | the total line, "Sold for dollars: ...", dollar sales only | a second line, "Sold in Japan, not in the total (released per trip as its Japanese stock sells)"; each sale made in Japan names its last figure "Sold in Japan, after purchase cost and overhead share" or carries a "Sold in JP" mark whose title names the stage |
| Inventory economics | the net proceeds and real profit tiles (dollar sales only), each line's real profit, the detail's bridge | a "Sold in Japan, after purchase cost and overhead share" tile, a line under the line's real profit, the bridge's step before real profit, a mark on each sale in Japan |
| lot lines | each line's real profit | each line's margin sold in Japan |
| card detail | the message after a sale | a sale recorded in yen says it becomes real profit only as the Japanese stock it bought sells |

A trip's margin sold in Japan is the margin of the cost layers of those sales, filed under the trip of the lot each layer drew from, which is how `get_trip_pnl` and `trips_overview_v` file it; the leg is the sale's (`sales_ledger_v.leg`).
So a sale made on one trip of cards bought on another counts under the trip that bought them, and a sale drawing from two trips' lots is split between them.
A line's copies sold in Japan take their part of the line's overhead share by quantity (`splitLine`).
Every "Sold in Japan" figure names its stage: after purchase cost at trip and all-time level (the sale layers' margin), after purchase cost and overhead share on a sale or a line.
Where the sales made in Japan could not be read, a profit shows a dash and says so; it never falls back to a figure that adds both, and a line's real profit is never its `profit_usd`.

`business_trip_capital_v` and `business_weekly_turnover_v` add no margin, so they stay as they are.
Money tied up per trip already nets the export sales against the import buys, which is the same reading of the yen; the weekly net proceeds include the yen of sales in Japan, and its note says so.

Legacy free-text export goods (`export_goods_performance_v`, retired, none recorded) are folded into the export margin by the backend and are not split out here.

## The books do not change

The overhead share is a management figure.
The books still expense trip travel and shipment costs when they are paid, so COGS, the general ledger and every statement leave it out.
It moves when trip costs are entered or more of a trip's lots are finalized.
Every figure here was already in the backend views (migrations 000710 and 000723); there is no migration.

## Where it shows

| screen | purchase cost | overhead share | real profit or carries |
|---|---|---|---|
| trip Sales tab | per sale and per lot sale, in every layout; sortable | the same | per sale, with its share of gross; sortable |
| All sales | per sale, per lot sale and in the total line | the same | the same, and in the total line |
| lot lines (`LotManager`) | the line, per unit, and the lot total, in the table and on the phone cards | the same | sold copies: real profit; unsold copies: what they carry |
| Inventory | each holding's copies on hand, and the total | the same | what the copies carry, and per copy |
| Inventory economics | per line and in the summary; the cost bridge | per line and in the summary | per line, and in the realized bridge as net proceeds less the sold copies' purchase cost and overhead share |
| card detail | per source lot and as an average | per source lot and as an average | what the copies on hand carry; after a sale from the card, its real profit, with the sale's share read back from `sales_ledger_trip_overhead_v` by its `sale_id` |
| trips overview | | each trip's travel still on its unsold cards, from `trip_overhead_alloc_v` by the trip whose pool it is in (a line hand-carried on another trip's shipment counts on that trip) | |

Labels always name the stage, and never say a bare "profit"; compact layouts use short labels ("Purchase", "Overhead").
Wherever an overhead share could not be read, the share shows `*` with a title saying so, and a profit beside it is the profit after purchase cost only, marked `*` and worded that way; it is never passed off as the real profit.
That holds in the sale history and in the card detail, including the message after a sale from the card.
On Inventory, a holding with no ROI lines to split it shows only what it carries.
In Inventory economics a line with nothing sold and nothing on hand (written off) shows its real profit.

## Notes on the arithmetic

- `inventory_economics_v.landed_cost_usd` already includes the overhead share, so a line's purchase cost is landed cost less the share; on cloud on 2026-12-21 that equals `direct_purchase_cost_usd + acquisition_cost_alloc_usd` on every line.
- A line's share spreads over all its copies. A sale's share is `round(share * copies sold / quantity, 2)`, which is what `sales_ledger_trip_overhead_v` and the card detail's post-sale message use.
- Inventory takes a holding's purchase cost from its ROI lines (`inventory_theoretical_roi_v`, which costs copies at purchase cost alone) and its overhead share as what it carries less that, so the two add up to what it carries exactly.

## Verification

- `sale-trip-overhead.test.ts`, `inventory-economics.test.ts`, `SalesView-real-profit.test.tsx`, `SalesTab-real-profit.test.tsx`, the lot line overhead test in `LotManager.test.tsx` and the card detail sale feedback in `CardDetailModal-loading.test.tsx`.
- `trip-travel.test.ts` books a hand-carried line's travel to the carrying trip, and a partner lot with no trip to the trip that carried it.
- `japan-stock.test.ts` pins the rule, the sums per leg and trip, the split of a line, the import sell-through (write-offs, sales in Japan and a reverted sale) and the release; `profit-sold-for-dollars.test.tsx` renders the trip P&L, the trips overview, Business Health and Inventory economics with sales made in Japan and a quarter of the Japanese stock sold, and checks each figure.
- `npm run test:e2e:real-profit` renders the trips overview, All sales, Inventory economics, Inventory, the trip Sales tab, the trip P&L, the lot lines and the card detail on `/e2e/real-profit` from invented fixture data and checks the three figures at phone and desktop width, in English and Japanese, with no page or console errors, no unserved reads, no horizontal page overflow and full-page screenshots. Its trip has an export lot with one copy sold for yen, one booked in dollars to a shop in Tokyo and one sold to a US buyer, and part of its Japanese stock sold, and the check fails unless the trip's real profit adds only the released part of the two sold in Japan. It also opens the trip Sales tab's List view, the card detail dialog and the Inventory economics detail sheet, and fails if any section's content, a dialog's content or the stock rows run wider than their box.

## Goals

- See each card's purchase cost and the overhead it shoulders separately, and the real profit after both.
- Count sales made for dollars in every profit figure, add a trip's margin sold in Japan only as the Japanese stock it bought sells, and show the rest apart (#3473).

## Non-goals

- No change to COGS, the general ledger, any statement, or any past figure.
- No change to how sales are booked.
- No release attributed to a period shorter than all time (see "Releasing it as the Japanese stock sells").
- No capitalization of travel or shipment costs (that was #3353, closed).
