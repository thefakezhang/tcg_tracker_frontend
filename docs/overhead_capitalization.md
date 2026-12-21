# Travel and shipping in the cost of the cards

A trip's travel and a shipment's costs are part of what the cards they brought home cost.
The backend books them into inventory and cost of goods sold once their pool freezes (backend migration 000731, #3353; backend `docs/trip_overhead_allocation.md` is the reference for the model and the ledger postings).
This page describes what the frontend shows and does.

## The model, in short

- A **pool** is a trip's expenses (spread over the cards it bought in Japan, plus partner stock it hand-carried) or a shipment's costs (spread over the cards it carried).
- **Provisional**: the pool has not frozen. The books still count its costs as expenses, and the share shown on each card is a live estimate that moves as costs are entered or lots are finalized.
- **Frozen**: closing the trip, or marking a shipment's costs complete, freezes the pool into the cards' cost. The share of cards still in stock is inventory; the share of cards already sold is cost of goods sold; later sales carry their share into cost of goods sold. A cost added after the freeze waits until it is allocated.
- **Expensed**: the pool froze with nothing to carry its cost (a trip that bought nothing in Japan), so the costs stay expenses.

## Where it shows

| surface | what changes |
|---|---|
| `OverheadPoolPanel` on the trip's P&L tab and in each shipment's detail | the pool's status, cost, what is in the cards' cost, sold, written off and still in stock, what waits to be allocated, the increments, and the one action that applies |
| trip edit dialog and the Finish trip buttons | closing goes through `close_trip` alone, which freezes the travel and refuses while a Japan lot is a draft; the confirmation says so, and a refusal leaves the trip open (`trip-edit-writes.ts`) |
| shipment detail | **Costs complete** (`freeze_overhead_pool(p_shipment_id)`), offered once the shipment is received or lost |
| a frozen pool with late costs | **Allocate late costs** (`freeze_overhead_pool` again) |
| Sales tab, All sales | the loaded cost and margin read `overhead_alloc_usd` (travel and shipping) and `overhead_status` from `sales_ledger_trip_overhead_v`; a provisional share carries "~" (a share that could not be read still carries "*") |
| lot lines (`LotManager`) | the loaded cost reads `landed_overhead_alloc_v` and carries a "provisional" tag until its pools freeze |
| Inventory economics | the cost bridge shows the travel and shipping share inside landed cost, tagged provisional while it is |
| Trips overview | a Travel column (in stock once frozen, else the status), and the headline Net takes out what frozen pools still hold in stock |

A trip has no freeze button on its panel: closing the trip is the freeze, so there is one way to do it.

## Before the migration

`overhead_pool_status_v`, `overhead_freezes` and `freeze_overhead_pool` do not exist until backend 000731 is applied.
`overhead-pool.ts` treats PostgREST's missing-relation and missing-function codes (`PGRST205`, `42P01`, `PGRST202`, `42883`) as "no pool": the panels render nothing, the Trips overview has no Travel column and its Net is the old figure.
The sales and lot reads use columns that exist since backend 000723, and before 000731 every pool is provisional, which is also true.

## Goals

- Show where each trip's travel and each shipment's costs sit in the books, and give the operator the one action that moves them.
- Never present a live estimate as a booked cost.

## Non-goals

- No editing of a freeze: increments are immutable in the backend, and a changed cost goes out in the next increment.
- No backdating from the UI: a freeze from the page is dated today. Only the reviewed restatement script dates freezes in the past.
