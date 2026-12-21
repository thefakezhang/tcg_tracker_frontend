# Lots, shipments and where stock is

The frontend half of dual-mode sourcing, phase 1 (backend #3341, epic #3339).
The backend reference is `docs/shipments.md` in the backend repository (migration 000723); its design and audit are `docs/dual_mode_sourcing.md` there.

## Justification

Until 000723 every purchase lot belonged to a trip, and a trip was the only way stock got home.
A partner in Japan now buys, holds and mails stock, and stock can go the other way, so the app needs:
- lots that belong to no trip;
- a record of each parcel between two places, with its contents and its costs;
- where each lot's cards are: at home, at a partner, in transit or lost.

The backend models this with stock places, shipments and a read-time location overlay.
This page describes the screens that read and write it.

## Goals

- A **Lots** page that lists every lot, including the ones no trip carries, filtered by trip, by where the cards are and by status.
- **How does this arrive** on lot creation and edit: carried home on a trip, via a partner, or already here.
- A **Shipments** page for both directions: create a shipment, add or remove lots and single cards, move it through its states, and enter its costs by hand.
- Shipment costs stay off the trip Expenses tab and the general Expenses view.
- A draft lot is never sent to a shipment RPC: the page offers to finalize it first.
- A lot or card that a shipment holds cannot be deleted, and the page says which shipment and what to do.
- Lines whose location records disagree with the books are listed in words on both pages.

## Non-goals

- No estimated costs. A cost is what the receipt says; a cost in another currency needs the rate it was paid at, and the form never fills that rate in (today's market rate is shown beside it for reference only).
- No tracking-number lookups.
- No partner money (backend #3342) and no channel reporting (#3343).
  Shipment costs are capitalized since backend 000731 (#3353): **Costs complete** in the shipment detail freezes them into the carried cards' cost; see [overhead_capitalization.md](overhead_capitalization.md).
- The loaded cost the lot and sales views show includes the shipment share since #3353: the lot workspace reads `landed_overhead_alloc_v` (one row per line, summed over every pool it is in) and the sales views read `sales_ledger_trip_overhead_v.overhead_alloc_usd`, each with its `overhead_status`.
- No inventory location filter or home-only listing quantity on the Inventory page yet; the Lots page carries the location filter.
- No new routes: both pages are views in the existing registry (`views.tsx`), like every other top-level view.

## Architecture

### Reads and writes

Every write goes through the backend's RPCs; the four new tables grant the browser `SELECT` only.

| surface | reads | writes |
|---|---|---|
| Lots page | `acquisition_lots`, `lot_line_location_summary_v` (both paged) | through the lot workspace |
| lot dialog | `trips`, `stock_places` | one `acquisition_lots` insert or update, both arrival columns in it |
| lot workspace | as before, plus `lot_line_location_summary_v` and `shipment_summary_v` for one lot | as before |
| Shipments list | `shipment_summary_v` (paged) | `create_shipment`, `update_shipment` |
| shipment detail | `shipment_items`, the three line tables and their catalogs, `acquisition_lots` | `mark_shipment_sent`, `receive_shipment`, `set_shipment_status`, `set_shipment_item`, `remove_lot_from_shipment` |
| add lots | `lot_line_location_v`, planned `shipments` and their `shipment_items` | `add_lot_to_shipment`, `set_shipment_item` |
| costs | `trip_expenses` where `shipment_id` is the shipment | `add_shipment_cost`, `update_shipment_cost`, `delete_shipment_cost` |
| places | `stock_places`, `partners` | `create_partner`, `update_partner`, `create_shop_place` |
| conflicts | `lot_line_location_conflicts_v` | none |

### Files

- `app/dashboard/LotsView.tsx` is the Lots page (slug `lots`); `lots-view-model.ts` holds its filter and its `?lot=` param.
- `app/dashboard/trip/LotManager.tsx` is the lot workspace. A trip tab renders it with `tripId` and `leg` and it lists that trip's lots on that leg, as before. The Lots page renders it with `lotId`, and it shows that one lot and reports selection changes and edits back.
- `app/dashboard/trip/LotDialog.tsx` is the lot header dialog, shared by both. `lot-arrival.ts` turns the three arrival choices into `trip_id` and `origin_place_id`.
- `app/dashboard/trip/LotLocationStrip.tsx` shows, under a lot's header, where its cards are and which shipments carry them.
- `app/dashboard/shipments/` holds the Shipments page (slug `shipments`): `ShipmentsView`, `ShipmentDetail`, `ShipmentDetailsDialog`, `AddLotsDialog`, `ShipmentCosts`, `PlacesDialog`, `LocationConflicts`, and the pure models `shipment-model.ts` and `lot-location.ts`.
- `app/dashboard/SourcingNavigationContext.tsx` carries a one-shot "open this lot" or "open this shipment" across the view change, the way `ReviewQueueNavigationContext` carries a review filter. Each page consumes it once and writes its own leaf param (`?lot=`, `?shipment=`).

### How a lot arrives

| choice | `trip_id` | `origin_place_id` |
|---|---|---|
| On a trip | the trip | NULL (home) |
| Via a partner | NULL | the partner's place |
| Already here | NULL | NULL |

Choosing a partner clears the trip: partner stock that later rides home on a trip does so as a hand-carried shipment, not by putting the lot on the trip.
The backend also allows a lot with both (bought on a trip and left with the partner to ship).
Such a lot reads "Via the partner, bought on the trip", stays on its trip page, and keeps its trip when only its partner changes.
`chooseArrival` (`lot-arrival.ts`) decides what each press gives. It prefers what is already chosen, then the lot's own stored trip or partner, and only then a default (the trip page's trip, the newest open trip, the only partner).
So toggling away and back never moves a lot to another trip.
A new lot from a trip page starts on that trip; on the Lots page nothing is preselected, so the operator always chooses.
A new lot's currency follows the choice: a trip follows the leg (import in yen, export in dollars), a partner follows the partner's region, and stock already here is in dollars.

**One write.**
Both columns go into the same insert or update as the rest of the lot, so a refused write changes nothing.
They used to be two writes, `set_lot_origin` and then the update, and a refused update (a POS draft's trigger refuses any trip change) left the new origin with the old trip.
The direct write is safe here:
- `authenticated` holds INSERT and UPDATE on the column.
- The origin guard trigger runs on it as on the RPC: an explicit home id is stored as NULL, and a lot whose lines a shipment carries cannot change origin.
- `set_lot_origin`'s own checks are for finalized buyer-float and POS lots, whose triggers refuse any column change anyway, and the dialog only creates lots and edits drafts.

An edit that leaves the arrival unchanged writes neither column, so changing a shop label never rewrites how a lot arrived.

**The rate.**
A rate is never assumed. A dollar lot's rate is 1; another currency takes the lot's own rate when an edit returns to it, else the live market rate, else it is left blank to be entered.
A blank rate (which used to fall back to 1) and a non-dollar lot at rate 1 are refused.
Only a change of currency resets the rate: choosing another trip or partner in the same currency keeps a rate already entered.

**A save, then a refresh.**
The save is done when its write returns: a create switches the dialog to that lot at once, so a second Save edits it instead of inserting another.
Refreshing the page after the save is a separate step.
If it fails, the dialog says the lot is saved and the page could not refresh, and Save then sends the lot again as an update and refreshes, never a second insert.
Saving a lot from a trip page whose trip is now another, or none, takes it off that trip's list, and the page says so and links to it on the Lots page.

**Deleting a trip.**
A shipment hand-carried on a trip holds it (`shipments.trip_id` is `ON DELETE RESTRICT`).
The trip page says so instead of navigating away as if the trip were gone, which is what it did when `deleteTrip` swallowed the refusal.

### Location

`lot-location.ts` sums `lot_line_location_summary_v` per lot: cards at home, at a partner's or shop's place (`qty_at_places`), in transit and lost.
A lot matches a location filter when any of its cards are there.
A draft has no cards at home until it is finalized (`qty_home` is 0 for a draft line), so a draft bought at home matches no location; a partner's draft is at the partner from the start.

### Shipments

Each status offers exactly the moves the backend allows (`shipmentActions`, pinned against the backend's table by `shipment-model.test.ts`):

| status | primary | others |
|---|---|---|
| planned | Mark sent, with the date | Cancel |
| sent | Mark received, with the date | Mark lost, Change sent date, Undo sending, Cancel |
| received | | Change received date, Undo receipt |
| lost | Found: back in transit | |
| cancelled | Reopen as planned | |

Cancel, Mark lost, Undo sending and Undo receipt ask first.
Contents can change only while the shipment is planned, sent or cancelled; a received or lost shipment's cards have moved.

Add lots lists what the from place can still send: its cards of each line (`lot_line_location_v`, state `home` for home and `at_place` otherwise) less what planned shipments from that place reserve, the rule `lot_line_place_availability` applies.
The RPC re-checks it under a row lock.
A whole lot goes through `add_lot_to_shipment`; a single card through `set_shipment_item` with the quantity already in the shipment plus the one added.
Drafts held at the place are listed apart with **Finalize first**, which opens the lot on the Lots page; the backend refuses to ship a draft, and if it does refuse one (a lot unfinalized in another tab), the refusal is shown as "finalize it first" with a link to the lot.

### Readable refusals

The backend's wording is matched exactly and translated; anything else is shown verbatim.
- Deleting a lot or a card a shipment holds fails with SQLSTATE 23503 and a message naming the shipment. The lot workspace says which shipment holds it and whether removing it from the shipment would allow the delete, and links to the shipment.
- Adding a draft fails with "lot N is not finalized"; the page offers to open that lot.

### Conflicts

`LocationConflicts` lists `lot_line_location_conflicts_v` at the top of both pages, one card per line, with the reason in words and its lot one tap away:
- sold while away: a sale used a copy the shipments still place elsewhere;
- shipped more than held: shipments take more copies out of a place than it held;
- draft in a shipment: the lot was unfinalized after it was shipped.

The backend lists these rather than blocking the sale or shipment that caused them, so the page explains what to check instead of offering a fix.

### Expenses

A `trip_expenses` row with a `shipment_id` is a shipment cost.
The trip Expenses tab and the general Expenses view both read `shipment_id IS NULL`, so those rows appear only on their shipment.

## Checks

- `shipment-model.test.ts`, `lot-location.test.ts`, `lot-arrival.test.ts` and `lots-view-model.test.ts` pin the pure rules: the status moves against the backend's table, cost checks, location sums and filters, availability, and the backend's refusal wording.
- `ShipmentsView.test.tsx` drives the page through the real Supabase client with a mocked transport: opening a shipment, marking it sent, editing contents, entering a cost without and then with its rate, finalize first, and a conflict.
- `LotDialog.test.tsx` covers one insert when the refresh after a create fails, the origin and trip in one write, toggling back to the lot's own trip, a lot with both a trip and a partner, a rate that is cleared rather than carried over, and a typed rate kept across a same-currency choice.
- `LotManager.test.tsx` covers creating a partner's lot, a lot with both columns staying on its trip page, both delete refusals, a stale single-lot read, and a line in two trips' overhead pools.
- `ExpensesTab.test.tsx` pins the `shipment_id IS NULL` filter, and `TripContext.test.tsx` that a refused trip delete reaches the caller.
- `npm run test:e2e:sourcing` renders both pages at `app/e2e/sourcing`, beside the real sidebar and inside the dashboard's main pane, at 360, 390, 768 and 1280 pixels, in English and (at 390) Japanese, from made-up data, and checks that no page or dialog scrolls sideways.
