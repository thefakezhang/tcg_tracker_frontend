# Purchase cost, overhead share and real profit

Every card and sale view shows three figures side by side (backend issue #3464):

| figure | what it is | source |
|---|---|---|
| **Purchase cost** | what the copies cost to buy, with their lot's shipping, tax and fees | a sale: `sales_ledger_v.cogs_usd`; a line: `allocated_cost_usd`, or `inventory_economics_v.landed_cost_usd` less the overhead share |
| **Overhead share** | the copies' part of their trip's travel (airfare, lodging, food and other trip expenses) and of the costs of the partner shipments that carried them, spread over a pool's lines by cost | a sale: `sales_ledger_trip_overhead_v.overhead_alloc_usd`; a line: `trip_overhead_alloc_usd + shipment_overhead_alloc_usd`, or `landed_overhead_alloc_v` |
| **Real profit** | net sale (gross less selling fees) minus the purchase cost and the overhead share | a sale: `margin_usd - overhead_alloc_usd`; a line: `inventory_economics_v.profit_usd` |

A card that has not sold shows the cost it **carries** instead of a profit: its purchase cost plus its overhead share (`inventory_economics_v.on_hand_cost_usd`, `inventory_holdings_v.total_cost_usd`).

The operator asked for it on 2026-12-21: "i want to know how much the purchase cost of cards are, but when im calculating profit from a card I also need to know what portion of travel expenses it is shouldering so I can actually calculate my real profit".

## The books do not change

The overhead share is a management figure.
The books still expense trip travel and shipment costs when they are paid, so COGS, the general ledger and every statement leave it out.
It moves when trip costs are entered or more of a trip's lots are finalized.
Every figure here was already in the backend views (migrations 000710 and 000723); there is no migration.

## Where it shows

| screen | purchase cost | overhead share | real profit or carries |
|---|---|---|---|
| trip Sales tab | per sale and per lot sale, in every layout; sortable | the same | per sale, with its share of gross; sortable |
| All sales | per sale, per lot sale and in the table total, beside the sale's fees and postage | the same | the same, coloured by whether it covers the period's running costs; the period summary above the table walks the period's sales down to the books' profit ([sales_period_profit.md](sales_period_profit.md)) |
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

- `sale-trip-overhead.test.ts`, `inventory-economics.test.ts`, `sales-period.test.ts`, `SalesView-real-profit.test.tsx`, `SalesTab-real-profit.test.tsx`, the lot line overhead test in `LotManager.test.tsx` and the card detail sale feedback in `CardDetailModal-loading.test.tsx`.
- `trip-travel.test.ts` books a hand-carried line's travel to the carrying trip, and a partner lot with no trip to the trip that carried it.
- `npm run test:e2e:real-profit` renders the trips overview, All sales, Inventory economics, Inventory, the trip Sales tab, the lot lines and the card detail on `/e2e/real-profit` from invented fixture data and checks the three figures at phone and desktop width, in English and Japanese, with no page or console errors, no unserved reads, no horizontal page overflow and full-page screenshots. It also opens the trip Sales tab's List view and the card detail dialog, and fails if any section's content, the dialog's content or its stock rows run wider than their box.

## Goals

- See each card's purchase cost and the overhead it shoulders separately, and the real profit after both.

## Non-goals

- No change to COGS, the general ledger, any statement, or any past figure.
- No capitalization of travel or shipment costs (that was #3353, closed).
