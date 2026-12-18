# Lot inventory and lifecycle economics

This document covers the operator workflow implemented by the trip lot manager, trip sales surface, quiet owned indicators, and Finances Economics drill-down.
The database contract is documented in `tcg_tracker/docs/inventory_subledger_contract.md`.

## Justification

Real buying trips and bulk sales often have one trustworthy total rather than a trustworthy price for every product.
The UI must preserve that source fact, make allocation choices explicit, and avoid presenting derived item values as observed prices.
Detailed accounting also belongs in the finance workflow rather than the opportunity browser.

## Lot total is optional

The lot total is not required when creating a lot.
It is left blank when every item will be priced individually, and finalize totals the item prices for the lot.
It is only needed to split a single lump sum across items that are not individually priced.
The create dialog no longer forces a total, a lot with no total displays "Total from items", and finalize is blocked with a per-count warning (with the unpriced price fields highlighted) until either every item is priced or a lot total is set.

## Goals

- Record raw cards, PSA slabs, and sealed products in the same acquisition workflow.
- Keep PSA grade and sealed identity visible through draft, reload, finalization, sale, and finance review.
- Record typed acquisition expenses separately from the purchase total.
- Record one sale total for several products without duplicate item entry.
- Record shared and item-specific selling expenses.
- Show a quiet `Owned N` indicator while browsing opportunities.
- Manage consigned quantities from the unified Inventory surface for Pokémon singles, MTG singles, and Pokémon sealed products.
- Show owned, consigned, and available quantities before editing a source lot.
- Show the full cost and profit bridge in Finances.
- Keep phone interactions at least 44px and avoid page-level horizontal overflow.
- Support English and Japanese labels for every new operator control.

## Non-goals

- Buying surfaces do not show landed cost or profit detail.
- The client does not invent item sale prices when the operator enters one bulk total.
- The client does not implement allocation math independently from the database.
- The workflow does not replace receipts, the general ledger, or exit-cost assumptions.
- An unsold consignment does not transfer ownership or remove inventory cost basis.
- The consignment surface records only a named consignee, total gross proceeds, total fee, and sale date.
- It does not model partial settlement, installment payouts, or per-copy proceeds inside one consignment event.

## Component architecture

`LotManager.tsx` owns draft acquisition lots.
A trip page's Import and Export tabs render it for that trip's lots on that leg; the Lots page renders it for one lot, on a trip or not (see [shipments.md](shipments.md)).
The lot header dialog (`LotDialog.tsx`) asks how the lot arrives: on a trip, via a partner, or already here.
It searches Pokémon cards, MTG cards, and Pokémon sealed products directly from their catalog tables.
Single-card searches keep a grade selector where `0` is raw and `1` through `10` is PSA.
The selected grade is written with the lot line and remains editable until finalization.
Sealed lines preserve `product_id`, sealed condition, and edition.

Draft edits save as they happen: quantity, price, grade and market value on blur, condition and sealed fields on change, and line and cost adds and removals on the tap.
Every one of those writes is tracked while in flight, and Finalize first blurs the focused field (so its save starts), then waits for all of them before calling `finalize_acquisition_lot`.
If any of them failed, Finalize stops and shows that error instead, because the lot in the database no longer matches the screen.
This exists because on 2026-12-08 a quantity typed just before tapping Finalize saved after finalize had read the old value, and landed on the finalized line (lot 367: 24 bought, 1 on hand, 23 shown as sold with no sale).
A stale second tab can still send such a write, so backend migration 000707 also refuses any change to a finalized line's `quantity` or `price_override_usd`.

Every search result and every lot line shows its catalog uid (`card_uid`, or `product_uid` for sealed) as the Card Index's 8-hex prefix, which is also what the search box accepts pasted.
An MTG result or line also shows the `MtgPrintingBadges` language and finish badges and its `misc_info` variant.
An MTG catalog row is one (language, finish) variant of a printing, so the English, Japanese and foil copies of one printing share a name, set and number: 269,127 of the catalog's MTG rows shared all three with another row on 2026-11-29.
Before these were shown the search listed such rows as identical lines, and an MTG lot line could not be told apart from its siblings after it was added.
The badges and the uid sit on their own line below the name, because beside the name they squeezed it to a letter in a 150-pixel phone grid tile.

Each selected-lot visit owns its line, catalog-definition, overhead, ROI, realized-economics, and acquisition-cost reads, including a second visit after A -> B -> A.
Switching lots or closing the view aborts those obsolete requests and clears their displayed snapshot before the next paint.
The independent lot-list, condition, receipt, and search readers keep their existing lifecycles.
The read helpers check cancellation before every page, so a transport that delivers a late response cannot start more obsolete pages or dependent reads.
Lines, theoretical ROI, and realized economics publish together only for the latest detail request.
Costs have a separate guarded request so editing one acquisition expense still refreshes only the expense query.
Loading state and inline read errors follow the same request ownership, with Retry for the current selection.
Mutation payloads and persistence are unchanged; a mutation may finish after navigation, but its old callback cannot change the new selection's data, errors, or form inputs.

The acquisition-cost editor supports shipping, handling, travel, food, tax or duty, insurance, discount or refund, and custom types.
It freezes original currency, FX, USD value, and note for each cost.
Draft cost edits and deletes operate on the cost row, not the lot purchase total.
The finalized lot summary labels its analytical trip-overhead figure as "Fully loaded cost" and explains that it adds the lot's allocated share of every expense attached to the trip, including airfare, lodging, and food.

`SalesTab.tsx` reads the unified on-hand holdings view.

### One entry per card, conditions inside it

`inventory_holdings_v` returns one row per card, condition or grade, and leg.
The Sales tab used to render those rows directly, so a card held in two conditions showed as two identical tiles, and neither the tiles nor the sale dialogs named the condition.
The operator could not tell which copy a sale would take, which is the kind of mismatch behind the 2026-11-29 Psyduck and Hydrapple ex swap.
`sale-holdings.ts` now folds the rows into one `SaleCard` per card, holding one `SaleVariant` per condition (raw), grade (PSA) or sealed condition and edition.

- Variants are ordered best first: raw by the condition's tier, slabs by grade (high first), sealed shrink before no-shrink and first edition before unlimited.
- Each tile and list row shows one badge per condition, with the count when there is more than one ("NM ×2", "LP ×1"), and the card's average cost over every copy.
- The single-sale dialog opens on the best condition, because the operator sells the near-mint copy first.
A card held in one condition names it in the dialog header with its count and average cost, so most cards get no picker at all.
A card held in several conditions lists one row per condition with its count and average cost, and the row picked sets what `record_sale` is told.
On 2026-12-11, 817 of 902 raw cards held were in a single condition, 64 in two, 20 in three and 1 in four.
- Legs are merged into the variant, because since backend 000501 a leg is a sourcing label and not a FIFO boundary, so splitting a card by leg only duplicated it (5 card-and-condition pairs were held on both legs on 2026-12-11).
The leg still labels the sale and picks the default currency, so a variant held on both legs shows a "File the sale under" choice, defaulting to the leg holding more of its copies.
- A raw copy and a slab of one card stay separate cards: a slab is a different product, and one average cost across a raw copy and a slab means nothing.
- The lot sale's selection is a set of variant keys, so one lot may carry two conditions of one card.
Ticking a card adds its best condition; each lot line of a multi-condition card shows the same condition rows, and a condition already on another line of the lot is greyed out.
Switching a line's condition moves its quantity, explicit price and item expense to the new condition and caps the quantity at what that condition holds.
- Sell-lot drafts saved before this change keyed lines by holding and leg; `variantKeyFromStored` reads them so a restored draft still resolves.

Non-goals: this does not change which copy FIFO consumes within a condition (still oldest first across both legs), and it does not show per-copy costs or lots.

### Lot sales

Several products can be selected and submitted to `record_lot_sale` with one total.
The operator chooses market value, landed cost, equal per unit, or explicit item proceeds.
The request contains one shared expense plus optional item expenses.
Mixed card and sealed source-fact rows share one global event key so the history renders one sale.
The single-holding dialog leaves quantity blank and requires an explicit whole-copy count within current on-hand stock.
This prevents its former default of one from silently under-recording a multi-copy physical sale.

### Bulk sale (revenue-only)

The **Bulk sale** button beside the TCGplayer CSV import opens `BulkSaleDialog.tsx`, which books money for bulk cards that are not tracked as inventory through `record_bulk_sale` (backend migration 000708, backend `docs/bulk_sales.md`).
The bulk's cost was booked as an acquisition cost on its lot and spread over the lot's named cards, so the sale selects no holding, moves no stock and carries zero cost of goods.
The form takes the buyer (required, as on every sale), the sold date, the leg, the currency with proceeds in that currency and the rate to USD, fees in USD, and an optional card count, platform and note.
A non-USD sale shows the USD it will book, computed in integer cents exactly as the database freezes it (`bulk-sale-model.ts`), and a missing buyer or rate is refused inline before anything is sent.
Opened from a trip, the sale counts toward that trip's P&L unless its box is unticked.

In the sale history a bulk row reads "Bulk · 251 cards · <platform>" from a batched `bulk_sales` read, shows a package placeholder instead of a card image, and offers no edit and no buyer picker.
It is corrected only by **Reverse bulk sale**, which calls `reverse_bulk_sale` and books the exact negation; nothing returns to inventory.
The global Sales ledger lists it the same way, without actions, and a customer's purchase history shows it as "Bulk" with its card count.
Bulk sales carry no receipts until the backend's operational snapshot can restore them (backend #3171).

### Fully loaded cost in the sale history

A sale's COGS is its copies' landed basis: purchase plus the lot's own costs, without the trip's flights, lodging and food, which the books keep as a period expense.
The trip Sales tab and the global Sales ledger show the **Fully loaded cost** instead, COGS plus the sale's share of its trip's travel, and a **Margin** after it, in every layout and in the ledger total (operator, 2026-12-14: "show the full landing cost instead of just the purchase cost").
The pre-travel COGS and margin are no longer shown there; the first version (December 2026) put the loaded pair beside them, and the operator still read COGS as the cost.
The label is the app's existing "Fully loaded cost", because "Landed cost" on the lot screens means the basis without travel.
The share comes from the backend view `sales_ledger_trip_overhead_v` (backend migration 000710, backend `docs/trip_overhead_allocation.md`), keyed like `sales_ledger_v` on `(game, sale_id)`.
It is read beside the ledger, not from it: the ledger feeds every GL read, and a column there would make each one compute the allocation.
`sale-trip-overhead.ts` reads it (the whole view, paged, for the Sales tab; only the loaded sales, per game, for the ledger) and computes the figures in cents; the margin percentage stays on gross, the same basis as the plain margin %.
A sale with no row drew nothing from a trip's Japanese lots (a US buy, an export flip, a bulk sale) and carries no travel.
A failed read shows the figures before travel with a `*` and a title saying the share could not be loaded (`shownFigures`), so the cost never goes blank and a pre-travel figure is never presented as fully loaded.
The figure is live: it moves as trip expenses are entered and more of the trip's lots are finalized.

Goals: the fully loaded cost and the margin after it per sale, per lot sale and in the ledger total, without the operator working it out by hand.
Non-goals: it does not change the booked COGS, margin, the GL or any statement, and it is not frozen at sale time; the holdings list's average cost above the history is still the basis without travel.

`owned-inventory.ts` performs one batched read from `owned_inventory_counts_v`.
`CardBrowser`, `SealedBrowser`, and list columns render only `Owned N`.
No per-row inventory query is allowed.

`InventoryView.tsx` is the sole consignment mutation surface.
It extends the existing paged `inventory_theoretical_roi_v` read so every finalized source lot includes its exact game, leg, condition or grade, sealed variant, shop, date, on-hand quantity, and consigned quantity.
The view groups those source rows with `roiHoldingKey`, which has the same identity grain as `inventory_holdings_v`.
It must not use `owned_inventory_counts_v` for Inventory rows because that read model deliberately collapses condition, grade, and leg for singles.
Owned quantity includes consigned copies, while available quantity is owned minus the effective consigned quantity.
Effective consignment is clamped to current on-hand quantity because a later sale can reduce the line without changing its stored consignment mark.

Selecting an Inventory list row or grid card opens `InventoryConsignmentSheet.tsx`.
The sheet shows owned, consigned, and available totals plus every source lot, then saves one integer quantity through `set_line_consignment(game, lot_line_id, quantity)`.
A named consignment can record the full consigned quantity as one sale through `record_line_consignment_sale`.
The confirmation names the copy count and explains that the operation removes those copies from owned inventory while booking proceeds, fees, COGS, and profit.
A booked consignment sale stays visible even after its active consigned quantity becomes zero.
Undo is a confirmed accounting reversal that restores the exact source-line quantity before clearing the workflow record.
A successful mutation revalidates Inventory and refreshes shared owned counts.
Mutation failures remain visible in the sheet and never masquerade as a successful refresh.
The regular single-card and sealed detail modals show consignment status as read-only context so editing has one predictable home.

`InventoryEconomics.tsx` reads `inventory_economics_v` under Finances.
Desktop uses a table and phones use stacked item cards.
Selecting an item opens a full-width phone sheet or a bounded desktop sheet.
The sheet renders these bridges:

```text
direct purchase + acquisition costs = landed basis
gross proceeds - sale expenses = net proceeds
net proceeds - landed basis sold = realized profit
```

Bulk-sale proceeds and shared selling expenses are explicitly labeled as allocated estimates from the recorded lot totals.

## Responsive behavior

Global buttons and sidebar menu buttons have a 44px minimum phone target.
Tab triggers themselves, not only their container, have a 44px phone target.
Trip tab strips scroll internally and cannot widen the page.
Lot, sale, and master inventory default to card grids on phones.
Acquisition-cost labels and notes span the phone row above the numeric fields, so fixed currency and amount columns cannot collapse the label to zero width.
The phone cost-delete button also keeps a 44px target; the desktop cost grid is unchanged.
The finance sheet uses the full 390px phone width.
The consignment sheet also uses the full phone width, and its quantity inputs and save buttons keep a 44px minimum phone target.
The Inventory toolbar wraps on narrow screens instead of widening the page.

## Local browser acceptance

Run the acceptance only against a local Supabase stack:

```bash
TCG_BACKEND_ROOT=/path/to/backend-worktree \
SUPABASE_BIN=/path/to/supabase \
npm run test:e2e:lot-economics
```

The runner acquires the shared Docker and browser lock.
It creates an isolated local GoTrue user and starts a loopback-only Next.js server.
The `/auth/e2e` seam returns 404 unless every local-only guard passes.
The guard requires development mode, an explicit enable flag, a strong matching secret, and a literal loopback HTTP Supabase URL.

The acceptance creates a fresh trip and validates the complete purchase-to-sale journey on desktop and phone.
Before selling, it manages one Pokémon single and one sealed product from Inventory, verifies exact source-lot saves, and checks the full-width phone sheet, 44px controls, and page overflow.
Screenshots and the Next.js log are written to a task-specific directory under `/tmp`.
The runner leaves production data untouched.

## Automated coverage

- `LotManager.test.tsx` drives the real component through delayed Supabase transport, including selection roundtrips, unmount, obsolete errors, latest-request cost refresh, mutation completion, preserved inputs, and ROI pagination cancellation.
- `lot-load-fixture.mjs` drives the guarded `/e2e/lot-load` page at 1440x900 and 390x844 with intercepted loopback transport and no database writes.
It covers A -> B, A -> B -> A, closing during a delayed read, keyboard selection, 44px lot selectors, and horizontal overflow.
The fixture is unavailable in production or without `E2E_FIXTURES_ENABLED=1`.
Start a loopback-only development server under the shared `/tmp/tcg-tracker-docker-browser.lock` with that flag and the local fixture Supabase URL, then run `APP_URL=http://127.0.0.1:<port> E2E_ARTIFACT_ROOT=/tmp/<owned-directory> node scripts/e2e/lot-load-fixture.mjs`.
Stop the owned server and release the lock afterward.
- `lot-line-model.test.ts` covers PSA and sealed line mapping.
- `sale-lot-model.test.ts` covers source-fact request shape, exact explicit totals, signed expenses, and mixed-lot grouping.
- `owned-inventory.test.ts` covers batch count keys and mapping.
- `inventory-economics.test.ts` covers finance totals.
- `inventory-consignment.test.ts` covers exact holding identity, source-lot ordering, and stale quantity clamping.
- `sale-input.test.ts` covers mandatory, bounded whole-copy sale quantities.
- `sale-holdings.test.ts` covers folding holdings into one card per card, the best-first condition order for raw, PSA and sealed, merged legs with their counts, raw and slabs kept apart, the default leg, and reading pre-merge draft keys.
- `bulk-sale-model.test.ts` covers the bulk sale request, database-exact USD rounding, every refusal, and the row label.
- `sale-trip-overhead.test.ts` covers the loaded figures in cents, a missing row as no travel, a failed read as unknown, paging past the row cap, and per-game reads that skip bulk.
- `SalesView-loaded-cost.test.tsx` drives the real All sales ledger: one fully loaded cost column with no COGS, the margin after it, the total line, and the marked pre-travel fallback.
- `SalesTab-loaded-cost.test.tsx` drives the real Sales tab: the fully loaded cost and the margin after it by sale and in the by-card table with no COGS left, a sale with no travel row, and the marked pre-travel fallback when the share cannot be read.
- `SalesTab-bulk-sale.test.tsx` drives the real Sales tab: recording a JPY bulk sale with its buyer, count and trip, refusing one with no buyer, leaving the trip out, and listing then reversing a bulk row with no image, edit or buyer picker.
- `InventoryConsignmentSheet.test.tsx` covers summaries, integer range validation, exact source-line saves, booked-sale and reversal confirmations, structured mutation failures, and phone target sizing.
- `ConsignmentControl.test.tsx` covers visibility and reversal of a sold event after active consigned quantity reaches zero.
- `InventoryView.test.tsx` covers Inventory totals, exact RPC identity, shared-count refresh, and the phone card workflow.
- `e2e-auth-guard.test.ts` covers the local-only authentication boundary.
- `lot-economics-browser.mjs` covers the complete authenticated desktop and phone journey.
