# TCGplayer sales in the card view

The card detail popup lists a Pokemon card's TCGplayer sales from the last 90 days, in every condition, under the Raw tab's listing tables (`TcgplayerSales.tsx`, operator request 2026-12-15).

## Why

The listing tables show a TCGplayer sold price only when the backend sync wrote a Buy row.
A Buy row needs 3 sales in 60 days in that condition (`minBuySalesCount60d`), because TCGplayer's market price on a thin Japanese SKU is anchored to one old sale and reads as a phantom price.
That gate is right for a price, but it left the operator blind on a card that sells about a copy a month per condition.
Slowbro (Vending Series 3, card 816565) had 19 stored sales in three months across five conditions, and the popup showed one stale LP row.

## What it shows

- One row per condition with any sale in the last 90 days, NM first, showing the sales in 60 days, the last sale's price, and the 90-day range. The range column is hidden on phones.
- An amber "thin" badge on a condition with fewer than 3 sales in 60 days, and one line explaining that those conditions get no TCGplayer price in the tables above.
- The recent sale buckets, newest first, as condition and price: six of them, with "Show all".
- No date on any sale (operator, 2026-12-15: "dont give the timing of the sale"). The 60-day count and the newest-first order are all the panel says about when.
- Prices are in USD, or in yen when the display currency is JPY.

## Architecture

- Data: backend view `pokemon_tcgplayer_sales_v` (migration 000714), read in the popup's per-card load (`CardDetailModal.tsx`) with the same request-identity fencing as every other per-card read.
- One card's 90 days is a few dozen rows, well under the PostgREST row cap.
- The backend derives played conditions from the card's bound NM SKU, + 1..4 for LP, MP, HP and Damaged. Its `docs/tcgplayer_integration.md` records the evidence.
- `tcgplayer-sales.ts` is the pure summary (window, 60-day count, thin flag, ordering). It is tested on Slowbro's real rows.
- A failed read (or the view not yet applied) leaves the result `null`, and the panel renders nothing. It never claims that the card had no sales.

## Non-goals

- Pricing from these sales. The panel is for reading only, and no ROI, exit or valuation reads it.
- MTG, whose SKUs the backend view does not cover.
- PSA grades. TCGplayer sells raw cards only.
