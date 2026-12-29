# Suruga-ya shops

The **Suruga-ya shops** view (`SurugayaShopsView.tsx`, slug `surugaya-shops`, under Catalog) fills an order at one Suruga-ya marketplace shop until the order absorbs that shop's shipping.
It is backend #3642; the backend half is `docs/surugaya_store_orders.md` in the backend repository.

## Why

Suruga-ya's marketplace is about 90 separate shops, and each charges its own shipping.
A one-card order from a shop that charges more to post the card than the card is worth is not worth placing.
The fix is to add the shop's other worth-buying copies to the order, which before this view meant opening the shop on Suruga-ya and sifting it by hand with no prices to compare against.

## Goals

- List the shops whose copies the nightly offer pass read, by how much is worth buying at each.
- Show one shop's copies with each copy's value, cost and net, so worth-buying copies can be ticked into a running order.
- Total the order the way it will be charged: card prices, the buying agent's fee on the card prices only, and the shop's shipping to the chosen prefecture, with a free-shipping campaign applied when the order reaches its threshold.
- From a card's detail dialog, list the shops holding a copy and how much else at each is worth buying (`SurugayaCardShops.tsx`).
- Let the operator ask for a shop to be read whole, since the offer pass reads only the products it picks.

## Non-goals

- No ordering, cart or login automation: the order is placed on Suruga-ya by hand.
- No change to the Card Browser's per-card figures; this view reads the same exits and adds nothing to them.
- No address is stored or sent anywhere: the destination prefecture is a setting kept in this browser's local storage only.

## Architecture

- Reads are backend RPCs (migration 000746), all granted to `authenticated`:
  - `surugaya_store_summaries(p_agent_fee_pct, p_min_net_usd, p_min_roi_pct)`: one row per shop with the count, prices and net of its worth-buying copies, its shipping table and campaigns as stored, and the state of any whole-shop read.
  - `surugaya_store_offers(p_store_code)`: every copy at one shop with its card, condition, price and value.
  - `surugaya_card_stores(p_card_id, ...)`: the shops holding a copy of one card.
  - `request_surugaya_store_read(p_store_code)`: the one write, idempotent while a request is open.
- Each copy's value is computed by the backend when the offer pass writes it: the card's net exit from the same lanes the Card Browser shows (near mint for ranks S, A, B and plain 中古; the lesser of the played exit and 80% of near mint for rank C; rank D and play-grade copies are not valued).
- `surugaya-shops.ts` holds the pure parts, each pinned by `surugaya-shops.test.ts`: the row parsers (fail closed), the per-copy net and return, the worth-buying test (the same one the summaries RPC applies), the shipping quote, the order totals and the remembered settings.
- Settings (agent fee, the worth-buying bar, the prefecture), each shop's ticked copies and any shipping the operator typed are kept in local storage, so an order survives a reload.
- The open shop is `?view=surugaya-shops&shop=<code>` (`SURUGAYA_SHOP_PARAM`); `online` is Suruga-ya's own stock.
- Below the `lg` width both lists are stacked cards rather than tables, so nothing scrolls sideways on a phone; a slim bar at the bottom keeps the order's count, total and net in view while scrolling the copies.

### Shipping

`quoteShipping` reads the stored table, whose shape the backend's evening stores job writes:

| `basis` | fee |
|---|---|
| `flat` | `fee_jpy` to anywhere |
| `prefecture` | `prefecture_fees[<prefecture>]`; with no prefecture chosen the view shows the range |
| `tiered` | the first tier whose `below_jpy` the card subtotal is under (Suruga-ya's own online shop) |
| `unset` | the shop has set no shipping |

`extra_fees` (such as the online shop's mail-order fee) are added by the same subtotal rule, and `postcode_overrides` marks the quote approximate (≈).
A campaign running today in Tokyo whose `free_from_jpy` the subtotal reaches makes the postage free; its other fees still apply.
A fee the operator typed for the shop wins over the read one.
Until the stores job has read a shop, its shipping shows as not read and the operator types what the shop's page says.

## Evidence

`npm run test:e2e:surugaya-shops` serves the RPCs from `app/e2e/surugaya-shops/fixture-data.json` (made-up shops, cards and fees) and walks the case the view exists for at 320, 390 and 1440 pixels, in English and Japanese: a ¥230 card alone at a shop charging ¥1,280 to post it nets a loss, and adding the shop's worth-buying copies turns the order positive; past the campaign threshold the postage is free; a typed fee wins; the order survives a reload; a whole-shop read request is sent.
It also checks the page before migration 000746, where every RPC is unknown (`PGRST202`) and the view says it is waiting for the backend instead of showing an error.
