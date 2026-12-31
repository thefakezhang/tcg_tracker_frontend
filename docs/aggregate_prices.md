# aggregate-prices: rebuilding the price summaries

## What it is

The Card Browser does not price cards from `market_listings` on every read.
It reads precomputed summary tables, and the `aggregate-prices` edge function rebuilds them from `market_listings`.
The function rebuilds four **parts**, and a part is the unit everything below is about:

| part | rows it rebuilds |
|---|---|
| `pokemon` | all of `pokemon_price_summaries` and `pokemon_summary_by_source` |
| `mtg_nm` | the Near Mint rows (`tier = 1`) of `mtg_price_summaries` and `mtg_summary_by_source` |
| `mtg_other` | every other row of those two tables: the played tiers and the graded slice (`tier <> 1`) |
| `pokemon_sealed` | all of `pokemon_sealed_price_summaries` and `pokemon_sealed_summary_by_source` |

A card part is its condition tiers and then, if it owns it, the graded (PSA) slice, written at tier -1; each is written to the summaries (the lane chosen by the backend's `compute_price_lanes`) and to the per-source snapshot.
`CARD_SLICES` in `aggregate.ts` says which rows each card part owns.
The sealed part prices its lanes with its own SQL (`computeAndInsertSealed`).
It reads no row from a retired source (`SEALED_RETIRED_SOURCES`, today only PriceCharting, retired 2026-12-28 because 130point covers eBay better), neither in the lanes nor in the per-source snapshot, so a product whose only listings are PriceCharting's has no summary row; the card lanes have left it out since backend 000678.
What a lane is, and why each rule exists, is described in AGENTS.md under Data Fetching.

### Why Magic is two parts

Rebuilt whole, Magic was the one part that ran close to the function's wall-clock limit, and a run stopped there rolls back and keeps the previous rows, so the Card Browser showed prices one rebuild older than they should have been.
Its Near Mint tier is the largest slice, and the played tiers and the graded slice together are about as large, so splitting there gives two parts of similar size, each on a worker of its own with the whole limit to itself.
A lane is computed per tier and per graded slice, so no lane reads across the split and the rows are the same as a whole rebuild writes.
Each Magic part deletes exactly the rows it then writes (`tier = 1`, and `tier <> 1`; `tier` is in both tables' primary keys, so it is never NULL), so between them they cover every row and neither touches the other's.
A failure in one leaves the other's rows published.

## Architecture

| file | role |
|---|---|
| `supabase/functions/aggregate-prices/index.ts` | Deno glue only: serves HTTP, opens the database pool, hands the work to `EdgeRuntime.waitUntil`, logs the runtime's shutdown reason |
| `supabase/functions/aggregate-prices/aggregate.ts` | the lane SQL, the plan of each part, the transaction around it, and the streamed response (`handleRequest`) |
| `supabase/functions/aggregate-prices/protocol.ts` | the contract with callers: the part names, `parseRequestBody`, and `readRebuildOutcome` for the response |
| `app/api/aggregate-prices/route.ts` | the Card Browser's refresh: an authenticated proxy that asks for the game on screen |

`aggregate.ts` and `protocol.ts` import nothing from a URL and use no Deno global, so vitest runs them directly and `lib/edge-functions-names.test.ts` type-checks them in full.
`protocol.ts` has no imports at all, so the Next.js route imports the same copy the function does.

### The request

The body names the parts to rebuild:

```json
{"games": ["mtg_nm"]}
```

An empty body and `{}` mean every part, which is what a caller written before the parts existed sends.
`"mtg"` names both Magic parts (`PART_GROUPS` in `protocol.ts`), so a caller written before Magic was split keeps rebuilding all of it; both parts then run in that one request, one after the other.
Parts always run in the order `pokemon`, `mtg_nm`, `mtg_other`, `pokemon_sealed`, whatever order the body names them in, and each runs once.
Anything else is refused with 400 before any work starts: a misspelt key, an unknown part, an empty list.
A typo is never read as "everything", because a request meant for one part that silently rebuilt them all would run for minutes.

### One part, one transaction

```
BEGIN
SET LOCAL statement_timeout = '5min'
SET LOCAL client_connection_check_interval = '10s'
SELECT pg_try_advisory_xact_lock(...)        -- busy: ROLLBACK, report "busy"
DELETE FROM <summaries> [WHERE <its tiers>]; DELETE FROM <by-source> [WHERE <its tiers>]
INSERT ... tier 1, by-source tier 1, ..., PSA, by-source PSA   -- the part's own tiers only
COMMIT                                       -- any error: ROLLBACK, report "failed"
```

A part's delete and refill commit together or not at all.
A run that is cut off (the runtime stops the worker, the connection drops) or fails (a statement errors) leaves that part's previous rows exactly as they were, and the parts after it still run.
Each table used to be `TRUNCATE`d and refilled by autocommitted statements, so a run that stopped between the two left the Card Browser empty.

**`DELETE`, not `TRUNCATE`.**
`TRUNCATE` is transactional in PostgreSQL, but it takes an `ACCESS EXCLUSIVE` lock, which inside a transaction is held until `COMMIT`.
Every Card Browser read would wait behind it for the whole rebuild, and the authenticated role's `statement_timeout` and `lock_timeout` give up after 8 s.
`DELETE` takes `ROW EXCLUSIVE`, which does not conflict with the `ACCESS SHARE` a read takes, so readers keep seeing the previous rows until `COMMIT` and the new ones after it.
The cost is that every row of the part becomes a dead row at each rebuild.
That is far past autovacuum's threshold, so autovacuum reclaims it shortly after the commit, and between rebuilds the tables hold about twice their live size.

**Why not build a side table and swap it in.**
Building into a staging table and renaming it over the live one would avoid the dead rows, but the browse views (`mtg_price_summaries_browser_v`, `pokemon_price_summaries_browser_v`, the by-source views, `inventory_theoretical_roi_v` and others) are bound to the table they were created on, not to its name.
After a rename they would keep reading the old table.
Swapping safely would mean recreating every dependent view, with its grants, in the swap transaction on each run, which is DDL the function should not own, and the rename itself takes `ACCESS EXCLUSIVE` and queues behind in-flight reads.

**What does wait.**
Rows the `DELETE` removed stay locked until the part commits, so a write to one of them waits for the rebuild.
The only such writers are the Card Index merge and delete functions, which move or remove a card's summary rows; run from the browser under the 8 s `lock_timeout`, a merge that touches a part being rebuilt fails, and succeeds when retried after the rebuild.
The Pokemon summaries' statement trigger (the English-counterpart cohort) fires once per insert, inside the same transaction, so its rows commit or roll back with the part.

**Two runs never rebuild one part at once.**
A transaction-scoped advisory lock per part makes the second request skip that part and report `busy` rather than wait.
The run holding the lock publishes rows at least as fresh, and waiting would spend the second request's time on nothing.
The lock is released by `COMMIT`, by `ROLLBACK`, and by the server's own rollback when a connection drops.
The two Magic parts take different locks and may run at the same time, because they delete and write disjoint rows.

**Two settings.**
`statement_timeout` is raised for the part because Supabase's platform default for this role is two minutes, and the largest Magic statements can run past it; a statement cancelled there used to fail the whole run.
`client_connection_check_interval` makes the server notice within seconds that a stopped worker's connection is gone, instead of running the current statement to its end while holding the part's lock.

### The response

The function answers at once with `Content-Type: application/x-ndjson` and writes one JSON line per event as the work happens:

```
{"event":"start","parts":["mtg_nm"]}
{"event":"step","part":"mtg_nm","step":"delete summaries","rows":...,"seconds":...}
{"event":"step","part":"mtg_nm","step":"summaries tier 1","rows":...,"seconds":...}
...
{"event":"part","part":"mtg_nm","status":"ok","seconds":...,"rows":{"summaries":...,"by_source":...}}
{"event":"done","success":true,"seconds":...,"parts":[...]}
```

A part ends as `ok` (committed, with the rows it wrote to each table), `failed` (rolled back, with the error) or `busy` (skipped).
Blank lines are keep-alives, written while a long statement runs.
The HTTP status is 200 for any request that was accepted, because the status is sent before the work; whether the work succeeded is the `done` line.
`readRebuildOutcome` in `protocol.ts` finds it, and returns null for a stream that ended before it.
Every line is also written to the function's logs, so a part's outcome is recorded even when nobody read the response, along with the runtime's reason if it stopped the worker.

**Why streamed, and why the work does not depend on the response.**
Supabase answers 504 to a request that sends no byte before its request idle timeout, and stops a worker at its wall-clock limit (see Supabase's Edge Functions limits).
A large part can take longer than the idle timeout and longer than its caller is willing to wait (pg_net's `timeout_milliseconds`, for the cron jobs).
So the handler answers immediately, and the work is handed to `EdgeRuntime.waitUntil`, which keeps the worker running until the work ends or the wall-clock limit stops it.
A caller that reads to the end gets every part's rows and seconds; a caller that stops early loses only the report.
If the wall-clock limit stops the worker mid-part, that part rolls back and keeps its previous rows; the log's `shutdown` line says so.

### Scheduling

pg_cron calls the function through `net.http_post`.
The jobs live in the backend repository (`internal/db/seed/0044_aggregate_prices_per_part.sql`): one job per part at each rebuild time, each part starting after the previous one's worker has certainly ended, each with a guard that re-sends its part if that part's rows did not land.
The jobs ask for one part each because the wall-clock limit is per worker: parts in one request share one limit.
A Magic part's guard reads only its own rows (`tier = 1`, or `tier <> 1`), since the two parts land at different times.

### The Card Browser's refresh

The refresh button in the card and sealed browsers posts `{"games": [<the game on screen>]}` to `/api/aggregate-prices`.
The route checks the session, refuses a body the function would refuse, invokes the function with the names the body gave, reads the stream to its end, and answers 200 with the `done` line when every part rebuilt, 409 when a part was already being rebuilt by another run, 500 when one failed, and 502 when the stream ended without a `done` line.
A part that outlasts the route keeps running in the function and publishes when it commits.

It forwards the names, not the parts they expand to, and `{}` for a body that named none.
The route deploys when it merges and the function only when someone deploys it, so for a while the function can be older than the route's `protocol.ts`; a name such as `"mtg"` is read the same by both.
On the Magic browser the button sends `"mtg"`, so both Magic parts run in its one request and share one worker's limit, as all of Magic did before the split.
The split protects the scheduled rebuilds, which keep the Card Browser current; the button is the rarer path.

### Columns the card insert names

`computeAndInsert` names every column it writes, in the `INSERT`, the `SELECT` from `compute_price_lanes` and the `ON CONFLICT` update.
It never selects `*`, so a backend migration that adds a column to the function's output does not break a function already deployed; the new column stays NULL until a build that names it is deployed.
The reverse is not true: a build naming a column the database does not have yet fails every card part.
So a build that writes a new column is deployed only after the backend migration that adds it is applied.

The columns added that way so far:

| columns | backend migration | what they hold |
|---|---|---|
| `best_buy_sale_count`, `best_buy_sale_window_days`, `best_buy_thin` | 000716 (#3270) | the sales behind the exit; Pokemon only |
| `us_exit_normalized`, `us_exit_location`, `us_exit_kind`, `us_exit_evidence` | 000748 (#3656) | the slice's best US (NA) exit, whichever lane the row shows; both games |

The `us_exit_*` columns exist because a row keeps one lane.
When a Japanese exit leads a tier, the `best_buy_*` columns are Japanese, and the held inventory (`inventory_theoretical_roi_v`), which values a line at a US exit, read that tier as having none and fell back to another tier's.
They read the same ranked exits the lane does, so when the lane's exit is already American they equal `best_buy_*`.
The Card Browser does not show them; the backend's `docs/theoretical_roi.md` describes how the inventory view reads them.

### Deploying

`scripts/deploy-edge-function.sh aggregate-prices`, from a tree at merged `origin/main`.
The script refuses unless every file in `supabase/functions/aggregate-prices/` is byte-identical to `origin/main` and the directory holds no other file, because the function is split across modules and the CLI uploads what the entrypoint imports.
A build that names a new column waits for its backend migration (see above).

A change to the part names is deployed before the jobs that use them.
The Magic split went out in this order: this function first, which still reads `"mtg"`, so the jobs then scheduled kept working; then the backend seed that schedules `mtg_nm` and `mtg_other` as jobs of their own.
Applied the other way round, every Magic job would be refused with 400 until the function caught up.

## Tests

- `supabase/functions/aggregate-prices/protocol.test.ts`: the body parsing (defaults, ordering, `"mtg"` as both Magic parts, every refusal) and reading the outcome from a stream.
- `supabase/functions/aggregate-prices/aggregate.test.ts`: against a fake database that keeps transactions honest and remembers each row's tier, the exact statement order of each part, each Magic part replacing only its own rows, rows and seconds per step and part, a failure rolling back only its own part, a lost connection, a `busy` part, the streamed response, and the work finishing after the caller stops reading.
- `app/api/aggregate-prices/route.test.ts`: the session check, the names forwarded as given, and the status for each outcome.
- `lib/edge-functions-names.test.ts`: every module of every function resolves its names, and the URL-free modules type-check under `strict`.

## Goals

- A rebuild that is cut off or fails never empties a table the Card Browser reads.
- Readers are never blocked by a rebuild.
- A caller can rebuild one part, and learn how many rows and how many seconds each part and each step took.
- Requests written before the parts existed, and those written before Magic was split, keep working unchanged.
- Every part rebuilds well inside the wall-clock limit on a worker of its own.

## Non-goals

- Changing any lane rule; the SQL that chooses lanes is unchanged.
- Incremental rebuilds that diff against the previous rows.
- Splitting Pokemon or sealed; both are far from the limit.
- Running the rebuild without the edge function's limits.
  The function only issues SQL, so a database function that pg_cron calls directly would have no request idle timeout and no wall-clock limit, and pg_cron would record the real outcome.
  That is the next step if a part outgrows the wall-clock limit again (Magic's Near Mint tier, a single tier, cannot be split further this way); it is a backend change and not part of this one.
