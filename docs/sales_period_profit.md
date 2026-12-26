# All sales: the period summary and whether each sale profits

All sales (`SalesView.tsx`) shows the sales of a chosen period, and above them a summary that walks those sales down, cost by cost, to the profit the books record for the period.
Each sale's real profit is coloured by whether it also covers its part of the period's running costs.

## Why

The view's only total was the sum of the last 300 sale rows it had loaded, after purchase cost and overhead share, so it described whichever stretch of sales happened to be newest and never subtracted the costs no sale carries.
It also showed no fees column, so a sale's real profit could not be traced from the numbers beside it.
That total read well above the profit the books recorded for the same months, and nothing on the page said which costs it left out, so the operator could not tell from it whether the business, or a given sale, was making money.

## What it shows

**Period.** Last 30 days (the default), This month, Last month, This year, All time, or Custom with two dates; the choice is remembered in local storage (`salesPeriod`).
Every sale in the period is loaded (paged past the PostgREST row cap) and summed; the table draws 300 sale rows at a time behind "Load more".

**The summary**, for every sale in the period whatever the search box or leg filter says:

| line | source |
|---|---|
| Sold | the sales' `gross_usd` |
| Purchase cost of the cards sold | the sales' `cogs_usd` |
| Fees and postage | the sales' `fees_usd` (platform fees, eBay ads, labels) |
| Trip and shipment costs paid in this period | ledger expense lines in the period whose `trip_expenses` row has a `trip_id` or a `shipment_id` |
| Running costs paid in this period | every other non-sale ledger expense line in the period (general overhead, shrinkage) |
| Other income | non-sale ledger income lines, shown only when nonzero (none today) |
| Profit for the period, as the books count it | the result |

Each line shows its amount, what is left after it, and that as a share of sales, so every "Left" figure is also what the books show at that step.
The profit is repeated as the summary's headline.

Two notes follow the chain:
- The real profit column charges each sale its own share of its trip's costs (`sales_ledger_trip_overhead_v`) instead of the trip costs paid in the period, and the note gives the sales' total share and the real profit it leaves. Trip costs are paid before the cards sell, so the two differ until a trip's cards have sold.
- Running costs as a share of sales: the real profit a sale needs to add to the bottom line.

**Each sale** shows Sold, Fees and postage, Purchase cost, Overhead share and Real profit (amount and share of the sale), and the real profit is coloured:
- red: a loss, below zero;
- amber: positive, but under the running-cost share;
- green: at or above it.

The standing is also written out in the cell's title and in screen-reader text, so it does not rest on colour alone.
When the overhead share cannot be read, the profit is the one after purchase cost only, marked `*`, and gets no colour.

**The table total** under the table sums the rows on screen after the search and leg filter, with the same five figures.

## Architecture

- `sales-period.ts` is the pure part: `presetRange` (inclusive ISO dates from the operator's local date), `classifyCosts` and `fetchPeriodCosts` (the ledger read), `periodSummary` (the chain) and `profitStanding` (the colour).
- `fetchPeriodCosts` reads `gl_all_lines_v` for `type` income or expense, `source <> 'sale'`, `entry_date` in the period, then the `trip_expenses` rows behind them (`source_ref = 'expense:<id>'`) to split trip and shipment costs from running costs, the same split `trip_overhead_alloc_v` pools by.
- The sales part of the chain is summed from the period's `sales_ledger_v` rows rather than read from the ledger: the non-reverted ledger rows tie to the general ledger's 4000, 5000 and 5010 lines to the cent over any range (checked on cloud on 2026-12-26 for all time, July to date, the last 30 days, and September, November and December), and the rows are on screen anyway.
- No backend change and no migration: every figure was already readable by `authenticated`.

## Verification

- `sales-period.test.ts`: the presets (month and year boundaries, a leap February), the cost split, the chain, the standing.
- `SalesView-real-profit.test.tsx`: the five figures per sale, the table total, the summary chain against a hand-worked example, the period filters on both reads, the colours, and the summary when the overhead share or the costs cannot be read.
- `npm run test:e2e:real-profit` renders All sales from invented fixture data at phone and desktop width, in English and Japanese, and checks the period profit, the summary's cost lines and the fees column (docs/real_profit.md).

## Goals

- One number for a period that matches the books, with every cost that gets there named.
- For each sale, whether it made money, and whether it made enough to cover its part of the running costs.

## Non-goals

- No change to the books, COGS or the overhead allocation.
- No share of running costs allocated to individual sales: they are a period cost, so a sale is compared with the period's rate instead.
- The trip Sales tab, Inventory and the card detail keep their own figures (docs/real_profit.md).
