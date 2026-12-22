# Business Health

Finances -> Business Health answers "how healthy is the business" from the backend's `business_*_v` views, so the page shows the same numbers as any analysis run against the database.
`app/dashboard/BusinessHealthSection.tsx` reads every view in one round and lays out the cards; `app/dashboard/MoneyTiedUpCards.tsx` renders the cards added for backend #3412.
The rules behind each figure live in the backend's `docs/business_health.md`.

## What is on the page

1. Headline cards: owner capital contributed (`get_trial_balance`, equity account 3000), cash deployed, inventory at cost, realized margin, sales net (`business_cash_position_v`). The realized margin counts sales made for dollars plus the margin sold in Japan that each trip has released as its Japanese stock sold, and says both that and what is still in Japanese stock; sales net says how much of it was sold in Japan (backend #3473, `docs/real_profit.md`).
2. **Money tied up per trip** (`business_trip_capital_v`, backend 000729).
3. **Stock turned into sales, weekly**, with weeks of stock on hand (`business_weekly_turnover_v`, `business_stock_turnover_v`).
4. **Old stock**: the share of on-hand cost held over 90 days, against the year-two target (`business_stock_turnover_v`).
5. **Sell-through by price band** for the latest trip (`business_price_band_sell_through_v`).
6. Monthly cashflow, economics by trip, leg and segment, sales velocity, inventory aging (backend 000352). In the segment table, real profit and ROC count dollar sales only; the copies sold in Japan have their own column, worked out from the lines of `inventory_economics_v` the sales made in Japan drew from. Their release is per trip and in the headline, not in this table.

## Why the 000729 cards exist

The business is capital-limited, so how fast money comes back out of stock matters as much as margin.
The velocity card measures days-to-sale over sold items only, so a trip with most of its stock unsold can still read fast; it is now titled and noted as sold items only, and the cards above it say how much is still out.

## Money tied up per trip

A trip's export leg is bought in the US and sold in Japan, and those proceeds pay for the import leg, so the legs are not added.
The backend computes, per trip:

- money in = export buys + the trip's costs + the import buys the export sales did not cover (the top-up, never below 0), where a buy counts what its lot cost in cash, with the lot's shipping, fees and refunds;
- back so far = import sales after fees, plus any export sales beyond the import buys;
- still tied up = money in - back so far, which equals the trip's net cash in the trip P&L.

"The trip's costs" are its `trip_expenses`, which hold travel and also proxy selling, shipping and other costs filed under the trip, so the card says "trip costs", not "travel".
The card shows the three, the money-in split (export, trip costs, top-up), the share of the trip's stock sold for money at purchase cost, the cost still unsold and any cost written off, and the days since the trip ended.
"Sold" means sold for money on every card: a $0 write-off or a count shortage leaves the stock without being sold, so it is shown apart as written off and never counted in the sold share, the same rule the weekly turnover follows.
Still tied up reads three ways (`tiedUpState` in `lib/business-health.ts`):

| state | when | shown as |
|---|---|---|
| tied up | money is still out | the amount |
| paid back | the trip has returned at least what was put in | "Paid back +$N", green |
| loss | money is still out but all of the trip's stock has gone | the amount in amber, "no stock left" |

A trip being planned, with a deposit paid and nothing bought, reads as tied up, not as a loss.
Trips are listed newest first, a trip with no start date yet ahead of all.
On a phone each trip is a block with still tied up first; from the `sm` width up it is a table row.

## Weekly turnover and weeks of stock

Twelve columns, oldest on the left, one per Monday-start week, stacked import (primary) over export (sky).
The current week is drawn at half opacity and named "this week so far", because it is partial.
The chart is plain HTML and CSS, like the other small charts in this app: the axis runs to a round value just above the tallest week (`niceAxis`) with gridlines at the baseline, middle and top, each column carries its figures as its title and accessible label, and the same weeks are a table behind "Show the weeks as a table".
The two series colours were checked for colour-vision separation on both the light and dark card surfaces.

Weeks of stock are shown twice: all stock at the last four weeks' cost-sold pace, and import stock at the import pace.
A trip's weeks include the export sell-off in Japan, which speeds up the all-stock pace for the four weeks after it, so the import figure is the steadier read of how long the stock that sells in the US lasts.

## Old stock

The share of on-hand cost held over 90 days, against the year-two target of under 15% (`OLD_STOCK_TARGET`).
The meter's scale runs to twice the target so the target marker sits mid-track; under the target is green with a check, at or over it amber with a warning icon.
The cost basis is purchase cost without the trip-cost share, the same as the aging table at the bottom of the page.

## Sell-through by price band

For the trip that started last, the import leg's share of cost sold for money in five bands of cost per copy: under $5, $5-20, $20-50, $50-200, $200+, with any written-off cost shown apart.
The cost per copy includes the copy's share of the trip's costs, so the bands match how the trip's stock was really paid for; the card says so.

## Before the backend migration is applied

The four 000729 reads fail until the migration is applied, and the cards they feed are not rendered; the rest of the section is unchanged.
The backend pull request merges first, and the migration is applied after it.

## Tests and browser evidence

- `lib/business-health.test.ts`: ordering, tied-up state, axis, band selection, number coercion.
- `app/dashboard/MoneyTiedUpCards.test.tsx`: each card with the real English strings, and the section with and without the 000729 views.
- `npm run test:e2e:business-health`: the section at 390 and 1440 pixels in English and Japanese against `app/e2e/business-health/fixture-data.json`, with and without the 000729 views; checks no horizontal page overflow, chart geometry and label overlap, that the realized margin adds only the released part of the copies sold in Japan and the export segment leaves them out, and saves full-page and per-card screenshots.
- `app/dashboard/profit-sold-for-dollars.test.tsx`: the realized margin headline and the segment table with a sale made in Japan.

Every figure, trip name and date in the fixtures is invented, because this repository is public.

## Non-goals

- No alerts.
- No arithmetic in the browser beyond ordering and display: the netting, bases and windows are the backend views', where integration tests pin them. The one exception is the sales made in Japan (#3473): the views add every sale, and which sales were made in Japan, and how much of their margin each trip has released, is decided in `app/dashboard/japan-stock.ts`.
