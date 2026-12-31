// Everything aggregate-prices does apart from serving HTTP and opening the
// database pool (index.ts): the lane SQL, the per-part plan, the transaction
// around each part, and the streamed response. It imports nothing from a URL
// and uses no Deno global, so the tests run it under vitest against a fake
// connection.

import {
  parseRequestBody,
  type Part,
  type PartResult,
  type PartRows,
  type RebuildEvent,
} from "./protocol.ts";

// CARD LANES ARE CHOSEN IN THE DATABASE. Since backend migration 000678 the
// card summaries come from public.compute_price_lanes (backend
// docs/source_lanes.md), the one implementation of the lane choice, which the
// Card Browser also calls with the operator's entry and exit sources. The
// rules and their measured reasons moved there with it. The helpers below
// are what the SEALED pass still builds its own SQL from; moving sealed into
// the database as well is tracked separately, and until then a rule change
// must be made in both places.
//
// Every summary row carries exactly ONE lane: an entry (the cheapest live ask
// in one region) and an exit (the best realizable price in the OTHER region),
// with the ROI of that trade. Both directions are scored for every card and
// the better ROI is kept; the row's best_sell_region -> best_buy_region says
// which way it runs (JP->NA for the import trade, NA->JP for the export trade
// the operator runs on old-back cards). Only one direction is ever shown
// because an arbitrage that exists one way is a wash the other way, so a
// second lane per card could only display a non-opportunity.
//
// The exit on each side is ranked by what the number IS
// (market_listings.price_kind, derived per source by the backend's
// price_kind_for_source()), and - for a sold - by whether it carries EVIDENCE
// OF RECENT VOLUME. An unclassified source (NULL) ranks last so a new feed is
// visible rather than silently winning. Within one rank the highest price wins.
//
// Before 2026-08-27 estimates were excluded outright and the exit was simply
// the highest Buy row; for a card whose only US exit evidence was an estimate
// that left no US exit at all, so the only pair left was the export trade
// scored against a Japanese buylist bid - 201/SV-P read -86.8% while importing
// it worked. See docs/realized_sale_comps.md in the backend repo.
//
// WHY A SOLD MUST EARN ITS PLACE ABOVE A BID (2026-10-22). Until now every
// sold outranked every bid, so a historical sale beat a standing offer even
// when the offer was higher and the sale was old. Measured on cloud: 83.7% of
// MTG exits and 83.7% of Pokemon exits were sold-kind, and where a real USD
// bid also existed the displayed exit ran 1.69x that bid at the median and
// 54.5x at worst. The exit was claiming more than any actual buyer had
// offered.
//
// A bid needs no evidence - the quote IS the buyer, and its issuer will honour
// it. A sold is an observation, and an observation of unknown age and unknown
// volume is not an exit. docs/price_anchor_policy.md gates a sold-anchored
// exit on freshness and liquidity for exactly this reason, and rule 1 of that
// policy asks for a sold figure WITH a comp spread.
//
// THE SPREAD IS THE GATE, and it is available per row with no join. A sold row
// carries price_p25/price_p75 only when it was built from a measured window:
// Mana Pool writes a quantity-weighted median over 30 days requiring at least
// two sales, and all 119,339 of its sold rows carry the spread. TCGplayer's
// 278,444 sold rows carry none at all - its sold figure is a market statistic
// with no volume attached - so they now rank BELOW a bid rather than above it.
//
// Nothing is excluded. A spreadless sold still wins when there is no bid,
// which is rule 3 of the policy: no trusted anchor is not the same as no
// evidence. Measured effect on a 3,000-row sample of sold exits: 896 are
// volume-backed and keep their exit, 1,236 flip to a committed bid, and the
// rest keep an ungated sold because nothing better exists. Of the flips the
// exit falls 1.54x at the median - but 19% go UP, because a buylist was
// already paying more than the historical sale and the old ranking hid it.
//
// Takes the lane-adjusted spread expressions, not ml.price_p25 directly: a
// lane that suppresses a spread (see laneSpread) has no evidence in that lane,
// and must be ranked as such.
// `liquid` is the second, independent way a sold can show volume, and it is
// what keeps TCGplayer in the game. Its sold figure is a market statistic with
// no percentiles, so the spread test alone would demote all 278,444 of its
// sold rows forever - not because they lack volume, but because TCGplayer does
// not publish quartiles. The evidence it DOES publish (quantity_sold,
// transaction_count, listing depth) is precomputed per card by backend
// migration 000595 into mtg_card_liquidity.
//
// A LEFT JOIN that misses yields NULL, and `false OR NULL` is NULL, which no
// WHEN clause matches - so a card with no liquidity row falls through to the
// ungated rank. Missing evidence gates a sold exit OFF, never on.
//
// The measured test is factored out and shared with exitEvidence below, so the
// rank and the label it is recorded under CANNOT disagree. They are the same
// predicate written once; a second copy would be a bug waiting for someone to
// edit one of them.
const soldIsMeasured = (p25: string, p75: string, liquid: string) =>
  `((${p25} IS NOT NULL AND ${p75} IS NOT NULL) OR ${liquid})`;

const exitKindRank = (p25: string, p75: string, liquid: string) =>
  `CASE
     WHEN ml.price_kind = 'sold'
          AND ${soldIsMeasured(p25, p75, liquid)} THEN 0
     WHEN ml.price_kind = 'bid' THEN 1
     WHEN ml.price_kind = 'sold' THEN 2
     WHEN ml.price_kind = 'valuation' THEN 3
     ELSE 4
   END`;

// WHY the exit is the number it is, written to best_buy_evidence (backend
// 000597). The ranking decides; this records the decision, because until now
// it decided and then threw the reason away - best_buy_kind read 'sold' for
// the 88,410 exits that passed the volume test and the 22,607 that did not.
//
// sale_unmeasured is the value worth screening on. It is still the best
// available figure for that card, per rule 3 of
// docs/price_anchor_policy.md - it is simply no longer wearing the same face
// as a committed bid or a measured sale.
const exitEvidence = (p25: string, p75: string, liquid: string) =>
  `CASE
     WHEN ml.price_kind = 'bid' THEN 'bid'
     WHEN ml.price_kind = 'sold'
          AND ${soldIsMeasured(p25, p75, liquid)} THEN 'sale_measured'
     WHEN ml.price_kind = 'sold' THEN 'sale_unmeasured'
     WHEN ml.price_kind = 'valuation' THEN 'estimate'
     ELSE 'unclassified'
   END::exit_evidence_enum`;

// The per-source snapshot leaves out estimates, by price kind (#3000). A
// valuation (a price guide's figure) can only ever be an exit, it ranks below
// every transacted price, and the snapshot's readers ask what a source
// actually offered or sold: the MTG shop menu, and the Mercari lead screen,
// which screens a title against every source's evidence at its grade.
//
// It used to leave out a list of names - collectr, cardladder, pricecharting -
// written when all three were price guides. Card Ladder publishes sold comps
// with a measured spread since #2913, the evidence 130point publishes, and the
// name list was then excluding nothing else: on 2026-11-26 neither Collectr
// nor PriceCharting held a Pokemon listing and no listing was a valuation. So
// the snapshot held 130point's graded sales and not Card Ladder's, and the
// Mercari screen judged a slab without them. SQL fragment.
const SNAPSHOT_KIND_FILTER = "COALESCE(ml.price_kind::text, 'ask') <> 'valuation'";

// ONE PART, ONE TRANSACTION. A part's delete and refill commit together or not
// at all, so a run that is cut off or fails leaves that part's previous rows in
// place. Each table used to be TRUNCATEd and refilled by autocommitted
// statements, so a run stopped by the function's time limit after the TRUNCATE
// and before the refill left the Card Browser empty.
//
// DELETE, not TRUNCATE. TRUNCATE takes an ACCESS EXCLUSIVE lock, which inside a
// transaction is held to COMMIT and would block every Card Browser read for the
// whole rebuild, and the authenticated role gives up after 8 s. DELETE takes
// ROW EXCLUSIVE, which no read waits on: readers keep seeing the previous rows
// until COMMIT, then the new ones. The cost is a table's worth of dead rows per
// run, which autovacuum reclaims (each rebuild marks every row dead, far past its
// threshold). Building into a side table and renaming it into place would avoid
// that, but every view on these tables is bound to the table itself and not its
// name, so a rename would leave them reading the old one. See
// docs/aggregate_prices.md.

// The one call this module makes on a connection. deno-postgres's PoolClient
// satisfies it, and the tests pass a fake.
export interface QueryResult {
  rows: unknown[];
  rowCount?: number;
}
export interface Connection {
  queryObject(text: string, args?: unknown[]): Promise<QueryResult>;
}

// A card game, as its tables and compute_price_lanes name it.
type CardGame = "pokemon" | "mtg";
type CardPart = Exclude<Part, "pokemon_sealed">;

// The Near Mint condition tier. Magic's Near Mint copies are the largest of
// its slices, so they are a part of their own.
const NEAR_MINT_TIER = 1;

// Which rows of its game a card part owns. A part deletes exactly the rows it
// then writes, so the two Magic parts never touch each other's rows and every
// row belongs to exactly one part: "near mint" is tier 1, and "the rest" is
// every other tier and the graded slice (tier -1). tier is part of both tables'
// primary keys, so it is never NULL.
interface CardSlice {
  game: CardGame;
  // The WHERE clause of the part's DELETE; empty for the whole table.
  rows: string;
  tiers: (tier: number) => boolean;
  graded: boolean;
}
const CARD_SLICES: Record<CardPart, CardSlice> = {
  pokemon: { game: "pokemon", rows: "", tiers: () => true, graded: true },
  mtg_nm: { game: "mtg", rows: `WHERE tier = ${NEAR_MINT_TIER}`, tiers: (tier) => tier === NEAR_MINT_TIER, graded: false },
  mtg_other: { game: "mtg", rows: `WHERE tier <> ${NEAR_MINT_TIER}`, tiers: (tier) => tier !== NEAR_MINT_TIER, graded: true },
};

// Two requests must not rebuild one part at once. The second one's DELETE
// would wait on the first's row locks for the whole rebuild, and once the first
// committed it would not see, and so not delete, the rows the first had just
// inserted, then write its own over them. The lock is per part and
// transaction-scoped, so it is released by COMMIT or ROLLBACK, including the
// server's own rollback when a connection drops. A request that finds a part
// already locked skips it ("busy") rather than queueing behind it: the run
// holding the lock publishes rows at least as fresh, and waiting would spend
// this request's time limit on nothing. The two Magic parts take different
// locks and may run at once, because they delete and write disjoint rows
// (CARD_SLICES).
const PART_LOCK_NAMESPACE = "aggregate-prices";

type Emit = (event: RebuildEvent) => void;
type Clock = () => number;

// A step is one timed statement. A step that names a table adds its rows to
// that table's count for the part.
type Step = (name: string, write: () => Promise<number>, table?: keyof PartRows) => Promise<void>;

function secondsSince(start: number, now: Clock): number {
  return Math.round((now() - start) / 100) / 10;
}

// rows is a WHERE clause from CARD_SLICES, or empty for every row.
async function deleteRows(conn: Connection, table: string, rows = ""): Promise<number> {
  const result = await conn.queryObject(rows === "" ? `DELETE FROM ${table}` : `DELETE FROM ${table} ${rows}`);
  return result.rowCount ?? 0;
}

// A card part: its condition tiers, then the graded (PSA) slice if it owns it,
// each written to the summaries and to the per-source snapshot.
async function rebuildCardPart(conn: Connection, part: CardPart, step: Step): Promise<void> {
  const slice = CARD_SLICES[part];
  const listingsTable = `${slice.game}_market_listings`;
  const summariesTable = `${slice.game}_price_summaries`;
  const bySourceTable = `${slice.game}_summary_by_source`;

  const tierResult = await conn.queryObject("SELECT DISTINCT tier FROM conditions ORDER BY tier");
  const tiers = (tierResult.rows as { tier: number }[]).map((r) => r.tier).filter(slice.tiers);

  // Both tables are derived data, so the rebuild starts from nothing and a
  // source removed from market_listings stops appearing after this run.
  await step("delete summaries", () => deleteRows(conn, summariesTable, slice.rows));
  await step("delete by-source", () => deleteRows(conn, bySourceTable, slice.rows));

  for (const tier of tiers) {
    await step(`summaries tier ${tier}`, () =>
      computeAndInsert(conn, slice.game, summariesTable, "non-psa", tier), "summaries");
    await step(`by-source tier ${tier}`, () =>
      insertBySourceCards(conn, listingsTable, bySourceTable, "non-psa", [tier], tier), "by_source");
  }

  if (!slice.graded) return;
  // Graded copies: no tier filter, written at tier -1.
  await step("summaries psa", () =>
    computeAndInsert(conn, slice.game, summariesTable, "psa", null), "summaries");
  await step("by-source psa", () =>
    insertBySourceCards(conn, listingsTable, bySourceTable, "psa", null, -1), "by_source");
}

// Sealed Pokemon products: one summary row per (product_id, sealed_condition,
// variant_edition). No PSA grade and no condition tier, so its own SQL.
async function rebuildSealed(conn: Connection, step: Step): Promise<void> {
  const listingsTable = "pokemon_sealed_market_listings";
  const summariesTable = "pokemon_sealed_price_summaries";
  const bySourceTable = "pokemon_sealed_summary_by_source";

  await step("delete summaries", () => deleteRows(conn, summariesTable));
  await step("delete by-source", () => deleteRows(conn, bySourceTable));
  await step("summaries", () => computeAndInsertSealed(conn, listingsTable, summariesTable), "summaries");
  await step("by-source", () => insertBySourceSealed(conn, listingsTable, bySourceTable), "by_source");
}

// rebuildPart rebuilds one part in one transaction and reports how it ended.
// It never throws: a failure rolls the part back and is returned as "failed",
// so the parts after it still run.
export async function rebuildPart(
  conn: Connection,
  part: Part,
  now: Clock,
  emit: Emit,
): Promise<PartResult> {
  const started = now();
  const rows: PartRows = { summaries: 0, by_source: 0 };
  const step: Step = async (name, write, table) => {
    const stepStarted = now();
    const written = await write();
    if (table) rows[table] += written;
    emit({ event: "step", part, step: name, rows: written, seconds: secondsSince(stepStarted, now) });
  };

  try {
    await conn.queryObject("BEGIN");
    // Supabase's platform default statement_timeout, which this connection's
    // role inherits, is two minutes, and the largest Magic statements can run
    // past it. One cancelled there used to fail the whole run. Within a part
    // the bound that matters is the function's wall-clock limit; this one only
    // stops a statement that outlives it.
    await conn.queryObject("SET LOCAL statement_timeout = '5min'");
    // When the runtime stops this worker mid-statement, the server would
    // otherwise run that statement to its end (the largest Magic tier is one
    // long statement) before it noticed the connection was gone and rolled
    // back, holding this part's lock all the while. With this it notices in
    // seconds.
    await conn.queryObject("SET LOCAL client_connection_check_interval = '10s'");
    const lock = await conn.queryObject(
      "SELECT pg_try_advisory_xact_lock(hashtext($1), hashtext($2)) AS locked",
      [PART_LOCK_NAMESPACE, part],
    );
    if ((lock.rows[0] as { locked?: unknown } | undefined)?.locked !== true) {
      await conn.queryObject("ROLLBACK");
      return { part, status: "busy", seconds: secondsSince(started, now) };
    }

    if (part === "pokemon_sealed") {
      await rebuildSealed(conn, step);
    } else {
      await rebuildCardPart(conn, part, step);
    }

    await conn.queryObject("COMMIT");
    return { part, status: "ok", seconds: secondsSince(started, now), rows };
  } catch (err) {
    try {
      await conn.queryObject("ROLLBACK");
    } catch {
      // The connection itself failed. The server rolls back a transaction
      // whose connection closes, so the previous rows stand either way.
    }
    return { part, status: "failed", seconds: secondsSince(started, now), error: String(err) };
  }
}

// runParts rebuilds the parts one after another on one connection. Each part
// is its own transaction, so one part failing leaves the others' results
// standing and the later parts still run.
export async function runParts(
  conn: Connection,
  parts: readonly Part[],
  now: Clock,
  emit: Emit,
): Promise<PartResult[]> {
  const results: PartResult[] = [];
  for (const part of parts) {
    const result = await rebuildPart(conn, part, now, emit);
    emit({ event: "part", ...result });
    results.push(result);
  }
  return results;
}

// What the request handler needs from its host: the edge runtime in index.ts,
// or a test.
export interface Session {
  conn: Connection;
  close(): Promise<void>;
}
export interface Runtime {
  connect(): Promise<Session>;
  // Keeps the work running after the response or the caller is gone, until
  // the function's wall-clock limit (EdgeRuntime.waitUntil).
  waitUntil(work: Promise<unknown>): void;
  // One line per event, so the function's logs keep every part's outcome even
  // when nobody read the response.
  log(line: string): void;
  now: Clock;
  // How often to write a blank keep-alive line while a long step runs; 0 for
  // none.
  keepAliveMs: number;
}

const JSON_HEADERS = { "Content-Type": "application/json" };
const NDJSON_HEADERS = { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" };

// THE RESPONSE IS STREAMED, AND THE WORK DOES NOT DEPEND ON IT. A large part
// can take longer than a request may wait for its first byte (Supabase answers
// 504 after its request idle timeout) and longer than the caller's own timeout
// (pg_net's, for the cron jobs). So the handler answers at once and writes one line per finished step and part, and
// the work is handed to waitUntil, which keeps the worker running until it
// ends or the wall-clock limit stops it. A caller that waits to the end reads
// every part's rows and seconds; a caller that stops early loses nothing but
// the report, which is also in the function's logs.
export async function handleRequest(req: Request, runtime: Runtime): Promise<Response> {
  const parsed = parseRequestBody(await req.text());
  if (!parsed.ok) {
    return new Response(JSON.stringify({ success: false, error: parsed.error }), {
      status: 400,
      headers: JSON_HEADERS,
    });
  }
  const { parts } = parsed;

  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let listening = true;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    cancel() {
      // The caller went away. The rebuild carries on regardless.
      listening = false;
    },
  });
  const send = (text: string) => {
    if (!listening) return;
    try {
      controller.enqueue(encoder.encode(text));
    } catch {
      listening = false;
    }
  };
  const emit: Emit = (event) => {
    const line = JSON.stringify(event);
    runtime.log(line);
    send(line + "\n");
  };

  const keepAlive = runtime.keepAliveMs > 0 ? setInterval(() => send("\n"), runtime.keepAliveMs) : null;
  const started = runtime.now();

  const work = (async () => {
    emit({ event: "start", parts });
    let results: PartResult[];
    let session: Session | null = null;
    try {
      session = await runtime.connect();
      results = await runParts(session.conn, parts, runtime.now, emit);
    } catch (err) {
      // Only connecting can land here; runParts reports its own failures.
      results = parts.map((part) => ({ part, status: "failed" as const, seconds: 0, error: String(err) }));
      for (const result of results) emit({ event: "part", ...result });
    } finally {
      await session?.close().catch(() => undefined);
    }
    emit({
      event: "done",
      success: results.every((result) => result.status === "ok"),
      seconds: secondsSince(started, runtime.now),
      parts: results,
    });
  })()
    .catch((err) => runtime.log(JSON.stringify({ event: "error", error: String(err) })))
    .finally(() => {
      if (keepAlive !== null) clearInterval(keepAlive);
      if (listening) {
        try {
          controller.close();
        } catch {
          // Already closed by a cancelled caller.
        }
      }
    });
  runtime.waitUntil(work);

  return new Response(body, { status: 200, headers: NDJSON_HEADERS });
}


// The sealed pass still prices its own lanes from these (see the header);
// the card lanes use the same rules inside compute_price_lanes.
// netExit is what selling at an exit returns. A US exit loses the platform's
// fee, per-order fee and postage (backend migrations 000549/000550 and
// docs/net_exit_roi.md): raw copies sell on TCGplayer, graded ones on eBay.
// A Japanese exit is a shop buylist paying cash, so it stays gross. Gross ROI
// hid this: a Jirachi GX bought for $70.52 against a ~$90 market showed +28%
// and returned +1.6%.
//
// The lane joins its exit's exit_cost_profiles row (exitCostJoin) and applies
// public.exit_net_from_costs, a pure function PostgreSQL inlines. Calling
// exit_net_unit_usd per row instead costs ~18us a call, measured 2026-10-13,
// which is tens of seconds over the MTG lanes.
//
// A US copy can also go to a vendor, who pays a flat share of market with no
// fees or postage (the 'vendor' profile, 80%; backend 000553). The net is the
// better of the two channels, matching exit_net_best_unit_usd: with vendors at
// 80%, TCGplayer wins only from about $20 to $50 and above about $100.
function exitCostJoin(gradeExpr: string): string {
  return `LEFT JOIN exit_cost_profiles xf
        ON xf.platform = CASE WHEN x.market_region = 'NA'
                              THEN CASE WHEN ${gradeExpr} > 0 THEN 'ebay' ELSE 'tcgplayer' END
                         END
      LEFT JOIN exit_cost_profiles vf
        ON vf.platform = 'vendor' AND x.market_region = 'NA'`;
}
function netFrom(alias: string): string {
  return `public.exit_net_from_costs(x.normalized_price::numeric, ${alias}.fee_pct, ${alias}.fixed_fee,
                    ${alias}.postage_usd, ${alias}.tracked_postage_usd, ${alias}.tracked_from_usd,
                    ${alias}.signature_postage_usd, ${alias}.signature_from_usd)`;
}
const NET_EXIT = `CASE WHEN xf.platform IS NULL THEN x.normalized_price::numeric
             ELSE GREATEST(${netFrom("xf")}, ${netFrom("vf")})
           END`;

// computeAndInsert writes one slice of a game's card summaries: a raw
// condition tier, or graded copies at tier -1. The lane choice is the
// backend's compute_price_lanes (migration 000678), called with every source
// (NULL entry and exit sets). Its SQL is this function's former query, moved
// unchanged apart from the source filters, which are no-ops when NULL; the
// parity check that proved it is in backend docs/source_lanes.md.
//
// The us_exit columns are the slice's best US (NA) exit whichever lane the
// row shows (backend migration 000748, #3656). A row keeps one lane, so when a
// Japanese exit leads it the best_buy columns are Japanese, and the held
// inventory, which a US exit values, read that tier as having none. Both
// games write them, and this build must be deployed after 000748 is applied,
// or its insert names columns that do not exist yet.
async function computeAndInsert(
  conn: Connection,
  game: CardGame,
  summariesTable: string,
  psaMode: "non-psa" | "psa",
  tier: number | null,
): Promise<number> {
  // The sales behind a Pokemon exit, its count and window, and whether it is
  // a thin 130point median (backend 000716, #3270). Only
  // pokemon_price_summaries has the columns; MTG's evidence is its liquidity
  // table's, already in last_sale_date and qty_30d.
  const saleCols = game === "pokemon"
    ? ",\n      best_buy_sale_count, best_buy_sale_window_days, best_buy_thin"
    : "";
  const saleUpdates = game === "pokemon"
    ? `
      best_buy_sale_count = EXCLUDED.best_buy_sale_count,
      best_buy_sale_window_days = EXCLUDED.best_buy_sale_window_days,
      best_buy_thin = EXCLUDED.best_buy_thin,`
    : "";
  const query = `
    INSERT INTO ${summariesTable} (
      card_id, tier, psa_grade,
      best_buy_price, best_buy_currency, best_buy_symbol, best_buy_location, best_buy_region, best_buy_normalized, best_buy_kind,
      best_buy_evidence, best_buy_last_sale_date, best_buy_qty_30d${saleCols},
      best_buy_p25, best_buy_p75,
      best_sell_price, best_sell_currency, best_sell_symbol, best_sell_location, best_sell_region, best_sell_normalized, best_sell_kind,
      roi, net_roi, updated_at,
      us_exit_normalized, us_exit_location, us_exit_kind, us_exit_evidence
    )
    SELECT
      card_id, tier, psa_grade,
      best_buy_price, best_buy_currency, best_buy_symbol, best_buy_location, best_buy_region, best_buy_normalized, best_buy_kind,
      best_buy_evidence, best_buy_last_sale_date, best_buy_qty_30d${saleCols},
      best_buy_p25, best_buy_p75,
      best_sell_price, best_sell_currency, best_sell_symbol, best_sell_location, best_sell_region, best_sell_normalized, best_sell_kind,
      roi, net_roi, now(),
      us_exit_normalized, us_exit_location, us_exit_kind, us_exit_evidence
    FROM public.compute_price_lanes($1::text, $2::boolean, $3::integer, NULL, NULL)
    ON CONFLICT (card_id, tier, psa_grade) DO UPDATE SET
      best_buy_price = EXCLUDED.best_buy_price,
      best_buy_currency = EXCLUDED.best_buy_currency,
      best_buy_symbol = EXCLUDED.best_buy_symbol,
      best_buy_location = EXCLUDED.best_buy_location,
      best_buy_region = EXCLUDED.best_buy_region,
      best_buy_normalized = EXCLUDED.best_buy_normalized,
      best_buy_kind = EXCLUDED.best_buy_kind,
      best_buy_evidence = EXCLUDED.best_buy_evidence,
      best_buy_last_sale_date = EXCLUDED.best_buy_last_sale_date,
      best_buy_qty_30d = EXCLUDED.best_buy_qty_30d,${saleUpdates}
      best_buy_p25 = EXCLUDED.best_buy_p25,
      best_buy_p75 = EXCLUDED.best_buy_p75,
      best_sell_price = EXCLUDED.best_sell_price,
      best_sell_currency = EXCLUDED.best_sell_currency,
      best_sell_symbol = EXCLUDED.best_sell_symbol,
      best_sell_location = EXCLUDED.best_sell_location,
      best_sell_region = EXCLUDED.best_sell_region,
      best_sell_normalized = EXCLUDED.best_sell_normalized,
      best_sell_kind = EXCLUDED.best_sell_kind,
      roi = EXCLUDED.roi,
      net_roi = EXCLUDED.net_roi,
      updated_at = EXCLUDED.updated_at,
      us_exit_normalized = EXCLUDED.us_exit_normalized,
      us_exit_location = EXCLUDED.us_exit_location,
      us_exit_kind = EXCLUDED.us_exit_kind,
      us_exit_evidence = EXCLUDED.us_exit_evidence;
  `;
  const result = await conn.queryObject(query, [game, psaMode === "psa", tier]);
  return result.rowCount ?? 0;
}

// Retired sources, as a SQL list of location names. The sealed pass and the
// per-source sealed snapshot read none of their rows, so such a row is never an
// entry, an exit, or a reason for a summary row to exist. PriceCharting was
// retired on 2026-12-28 (operator: 130point covers eBay better; backend #3617);
// its existing rows stay in the table, unread. The card lanes have excluded it
// since compute_price_lanes (backend 000678).
const SEALED_RETIRED_SOURCES = "('pricecharting')";

// computeAndInsertSealed is the same rule for sealed products. Identity is
// (product_id, sealed_condition, variant_edition); there is no PSA grade and no
// condition tier, so no slice filtering.
async function computeAndInsertSealed(
  conn: Connection,
  listingsTable: string,
  summariesTable: string
): Promise<number> {
  const query = `
    WITH filtered_listings AS (
      SELECT
        ml.product_id,
        ml.sealed_condition,
        ml.variant_edition,
        ml.price_type,
        ml.price_kind,
        -- NULL spread, deliberately: pokemon_sealed_market_listings carries no
        -- price_p25/price_p75 at all, so a sealed sold can never show evidence
        -- of recent volume and therefore never outranks a committed bid. When
        -- sealed gains a windowed sold median, pass its spread here.
        ${exitKindRank("NULL", "NULL", "FALSE")} AS kind_rank,
        -- Structurally sale_unmeasured for every sold: sealed listings
        -- carry no percentiles and there is no sealed liquidity source.
        -- Recording that is better than leaving it indistinguishable
        -- from a measured one.
        ${exitEvidence("NULL", "NULL", "FALSE")} AS evidence,
        ml.price,
        ml.currency,
        c.symbol AS currency_symbol,
        l.name AS location_name,
        l.market_region,
        ml.price * COALESCE(er.rate, 1) AS normalized_price
      FROM ${listingsTable} ml
      JOIN currencies c ON c.code = ml.currency
      JOIN locations l ON l.location_id = ml.location_id
      LEFT JOIN exchange_rates er ON er.from_currency = ml.currency AND er.to_currency = 'USD'
      WHERE l.name NOT IN ${SEALED_RETIRED_SOURCES}
    ),
    -- The central sold price per sealed group. Same reasoning as the card
    -- lane: a sold is an observation, so its middle is what a sale realises
    -- and its maximum is the highest anyone ever paid. Sealed carries the
    -- same defect because it shares the ranking, so it gets the same fix - the
    -- policy is unified across both games and both product shapes.
    sold_central AS (
      SELECT
        product_id,
        sealed_condition,
        variant_edition,
        market_region,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY normalized_price) AS central
      FROM filtered_listings
      WHERE price_type = 'Buy'
        AND market_region IS NOT NULL
        AND price_kind::text = 'sold'
      GROUP BY 1, 2, 3, 4
    ),
    exits AS (
      SELECT f.*,
        ROW_NUMBER() OVER (
          PARTITION BY f.product_id, f.sealed_condition, f.variant_edition, f.market_region
          ORDER BY f.kind_rank,
                   CASE WHEN f.price_kind::text = 'sold'
                        THEN abs(f.normalized_price - sc.central) END ASC NULLS LAST,
                   f.normalized_price DESC
        ) AS rn
      FROM filtered_listings f
      LEFT JOIN sold_central sc
        ON sc.product_id = f.product_id
       AND sc.sealed_condition = f.sealed_condition
       AND sc.variant_edition = f.variant_edition
       AND sc.market_region = f.market_region
      WHERE f.price_type = 'Buy' AND f.market_region IS NOT NULL
    ),
    entries AS (
      SELECT *,
        ROW_NUMBER() OVER (
          PARTITION BY product_id, sealed_condition, variant_edition, market_region
          ORDER BY normalized_price ASC
        ) AS rn
      FROM filtered_listings
      WHERE price_type = 'Sell' AND market_region IS NOT NULL
        AND normalized_price > 0
        -- Only a live ask can be an entry. Indicator sources write their one
        -- estimate to BOTH sides (collectr, pricecharting) and cardladder
        -- writes its sold median to both, so without this a "Sell" row that
        -- nobody can buy at would become the cheapest way in. An unclassified
        -- source (NULL kind) on the Sell side is a shop listing until told
        -- otherwise.
        AND COALESCE(price_kind::text, 'ask') = 'ask'
    ),
    lanes AS (
      SELECT DISTINCT ON (e.product_id, e.sealed_condition, e.variant_edition)
        e.product_id,
        e.sealed_condition,
        e.variant_edition,
        x.price AS buy_price,
        x.currency AS buy_currency,
        x.currency_symbol AS buy_symbol,
        x.location_name AS buy_location,
        x.market_region AS buy_region,
        x.normalized_price AS buy_normalized,
        x.price_kind AS buy_kind,
        x.evidence AS buy_evidence,
        e.price AS sell_price,
        e.currency AS sell_currency,
        e.currency_symbol AS sell_symbol,
        e.location_name AS sell_location,
        e.market_region AS sell_region,
        e.normalized_price AS sell_normalized,
        e.price_kind AS sell_kind,
        (x.normalized_price - e.normalized_price) / e.normalized_price * 100 AS roi,
        (${NET_EXIT} - e.normalized_price) / e.normalized_price * 100 AS net_roi
      FROM entries e
      JOIN exits x
        ON x.product_id = e.product_id
        AND x.sealed_condition = e.sealed_condition
        AND x.variant_edition = e.variant_edition
        AND x.market_region <> e.market_region
        AND x.rn = 1
      ${exitCostJoin("0")}
      WHERE e.rn = 1
      ORDER BY
        e.product_id,
        e.sealed_condition,
        e.variant_edition,
        (${NET_EXIT} - e.normalized_price) / e.normalized_price DESC,
        x.kind_rank ASC,
        (e.market_region = 'JP') DESC
    ),
    any_exit AS (
      SELECT DISTINCT ON (product_id, sealed_condition, variant_edition) *
      FROM exits
      WHERE rn = 1
      ORDER BY product_id, sealed_condition, variant_edition, kind_rank, normalized_price DESC
    ),
    any_entry AS (
      SELECT DISTINCT ON (product_id, sealed_condition, variant_edition) *
      FROM entries
      WHERE rn = 1
      ORDER BY product_id, sealed_condition, variant_edition, normalized_price ASC
    ),
    all_groups AS (
      SELECT DISTINCT product_id, sealed_condition, variant_edition
      FROM filtered_listings
    )
    INSERT INTO ${summariesTable} (
      product_id, sealed_condition, variant_edition,
      best_buy_price, best_buy_currency, best_buy_symbol, best_buy_location, best_buy_region, best_buy_normalized, best_buy_kind,
      best_buy_evidence,
      best_sell_price, best_sell_currency, best_sell_symbol, best_sell_location, best_sell_region, best_sell_normalized, best_sell_kind,
      roi, net_roi, updated_at
    )
    SELECT
      g.product_id,
      g.sealed_condition,
      g.variant_edition,
      -- Same lane-presence switch as the card lane above: one listing per
      -- side, never a mix of two.
      CASE WHEN ln.product_id IS NOT NULL THEN ln.buy_price      ELSE ax.price            END,
      CASE WHEN ln.product_id IS NOT NULL THEN ln.buy_currency   ELSE ax.currency         END,
      CASE WHEN ln.product_id IS NOT NULL THEN ln.buy_symbol     ELSE ax.currency_symbol  END,
      CASE WHEN ln.product_id IS NOT NULL THEN ln.buy_location   ELSE ax.location_name    END,
      CASE WHEN ln.product_id IS NOT NULL THEN ln.buy_region     ELSE ax.market_region    END,
      CASE WHEN ln.product_id IS NOT NULL THEN ln.buy_normalized ELSE ax.normalized_price END,
      CASE WHEN ln.product_id IS NOT NULL THEN ln.buy_kind       ELSE ax.price_kind       END,
      CASE WHEN ln.product_id IS NOT NULL THEN ln.buy_evidence   ELSE ax.evidence         END,
      CASE WHEN ln.product_id IS NOT NULL THEN ln.sell_price      ELSE ae.price            END,
      CASE WHEN ln.product_id IS NOT NULL THEN ln.sell_currency   ELSE ae.currency         END,
      CASE WHEN ln.product_id IS NOT NULL THEN ln.sell_symbol     ELSE ae.currency_symbol  END,
      CASE WHEN ln.product_id IS NOT NULL THEN ln.sell_location   ELSE ae.location_name    END,
      CASE WHEN ln.product_id IS NOT NULL THEN ln.sell_region     ELSE ae.market_region    END,
      CASE WHEN ln.product_id IS NOT NULL THEN ln.sell_normalized ELSE ae.normalized_price END,
      CASE WHEN ln.product_id IS NOT NULL THEN ln.sell_kind       ELSE ae.price_kind       END,
      ln.roi,
      ln.net_roi,
      now()
    FROM all_groups g
    LEFT JOIN lanes ln
      ON ln.product_id = g.product_id
      AND ln.sealed_condition = g.sealed_condition
      AND ln.variant_edition = g.variant_edition
    LEFT JOIN any_exit ax
      ON ax.product_id = g.product_id
      AND ax.sealed_condition = g.sealed_condition
      AND ax.variant_edition = g.variant_edition
    LEFT JOIN any_entry ae
      ON ae.product_id = g.product_id
      AND ae.sealed_condition = g.sealed_condition
      AND ae.variant_edition = g.variant_edition
    ON CONFLICT (product_id, sealed_condition, variant_edition) DO UPDATE SET
      best_buy_price = EXCLUDED.best_buy_price,
      best_buy_currency = EXCLUDED.best_buy_currency,
      best_buy_symbol = EXCLUDED.best_buy_symbol,
      best_buy_location = EXCLUDED.best_buy_location,
      best_buy_region = EXCLUDED.best_buy_region,
      best_buy_normalized = EXCLUDED.best_buy_normalized,
      best_buy_kind = EXCLUDED.best_buy_kind,
      best_buy_evidence = EXCLUDED.best_buy_evidence,
      best_sell_price = EXCLUDED.best_sell_price,
      best_sell_currency = EXCLUDED.best_sell_currency,
      best_sell_symbol = EXCLUDED.best_sell_symbol,
      best_sell_location = EXCLUDED.best_sell_location,
      best_sell_region = EXCLUDED.best_sell_region,
      best_sell_normalized = EXCLUDED.best_sell_normalized,
      best_sell_kind = EXCLUDED.best_sell_kind,
      roi = EXCLUDED.roi,
      net_roi = EXCLUDED.net_roi,
      updated_at = EXCLUDED.updated_at;
  `;

  const result = await conn.queryObject(query);
  return result.rowCount ?? 0;
}

// insertBySourceCards fills the per-source snapshot for a game (mtg / pokemon)
// at one (tier, psaMode) slice. One row per (card_id, tier, psa_grade, side,
// source), holding that source's best price for the group. Used by the source-
// toggle filter in the Card Browser (docs/frontend.md).
//
// "Best" per source:
//   - Buy  side: highest normalized_price (highest buylist bid)
//   - Sell side: lowest normalized_price (lowest live ask)
//
// The trick is DISTINCT ON + a signed sort key that flips direction per side:
// `CASE side WHEN 'buy' THEN -normalized_price ELSE normalized_price END ASC`
// so a single DISTINCT ON picks max for buy and min for sell without two passes.
//
// Dynamic: `source` is the location.name string, populated from whatever
// locations appear in market_listings for this slice. Adding / removing a
// source is a data change, not a migration.
async function insertBySourceCards(
  conn: Connection,
  listingsTable: string,
  bySourceTable: string,
  psaMode: "non-psa" | "psa",
  tiers: number[] | null,
  outputTier: number,
): Promise<number> {
  const query = `
    WITH filtered_listings AS (
      SELECT
        ml.card_id,
        ml.price_type,
        ml.price,
        ml.currency,
        c.symbol AS currency_symbol,
        ml.psa_grade,
        ml.condition,
        l.name AS location_name,
        l.market_region,
        ml.price * COALESCE(er.rate, 1) AS normalized_price
      FROM ${listingsTable} ml
      JOIN currencies c ON c.code = ml.currency
      JOIN locations l ON l.location_id = ml.location_id
      LEFT JOIN exchange_rates er ON er.from_currency = ml.currency AND er.to_currency = 'USD'
      WHERE
        -- Evidence a source offered or sold; an estimate is left out (see
        -- SNAPSHOT_KIND_FILTER).
        ${SNAPSHOT_KIND_FILTER}
        AND CASE
          WHEN '${psaMode}' = 'non-psa' THEN ml.psa_grade = 0
          ELSE ml.psa_grade > 0
        END
        AND CASE
          WHEN '${psaMode}' = 'non-psa' AND $1::int[] IS NOT NULL THEN
            ml.condition IS NULL OR EXISTS (
              SELECT 1 FROM conditions cond
              WHERE cond.condition_id = ml.condition
                AND cond.tier = ANY($1::int[])
            )
          ELSE TRUE
        END
    ),
    labeled AS (
      SELECT
        card_id,
        CASE WHEN '${psaMode}' = 'non-psa' THEN 0 ELSE psa_grade END AS group_grade,
        CASE WHEN price_type = 'Buy' THEN 'buy' ELSE 'sell' END AS side,
        location_name AS source,
        price, currency, currency_symbol, location_name AS location,
        market_region AS region, normalized_price
      FROM filtered_listings
      WHERE price_type IN ('Buy','Sell') AND normalized_price IS NOT NULL
    ),
    best AS (
      SELECT DISTINCT ON (card_id, group_grade, side, source)
        card_id, group_grade, side, source,
        price, currency, currency_symbol, location, region, normalized_price
      FROM labeled
      ORDER BY card_id, group_grade, side, source,
        CASE side WHEN 'buy' THEN -normalized_price ELSE normalized_price END ASC
    )
    INSERT INTO ${bySourceTable}
      (card_id, tier, psa_grade, side, source, price, currency, currency_symbol,
       location, region, normalized_price, updated_at)
    SELECT
      card_id, ${outputTier}, group_grade, side, source,
      price, currency, currency_symbol, location, region, normalized_price, now()
    FROM best
    ON CONFLICT (card_id, tier, psa_grade, side, source) DO UPDATE SET
      price = EXCLUDED.price,
      currency = EXCLUDED.currency,
      currency_symbol = EXCLUDED.currency_symbol,
      location = EXCLUDED.location,
      region = EXCLUDED.region,
      normalized_price = EXCLUDED.normalized_price,
      updated_at = EXCLUDED.updated_at;
  `;
  const result = await conn.queryObject(query, [tiers]);
  return result.rowCount ?? 0;
}

// insertBySourceSealed fills the per-source snapshot for sealed products. Grain
// mirrors pokemon_sealed_price_summaries: (product_id, sealed_condition,
// variant_edition, side, source). No PSA, no tier.
async function insertBySourceSealed(
  conn: Connection,
  listingsTable: string,
  bySourceTable: string,
): Promise<number> {
  const query = `
    WITH filtered_listings AS (
      SELECT
        ml.product_id,
        ml.sealed_condition,
        ml.variant_edition,
        ml.price_type,
        ml.price,
        ml.currency,
        c.symbol AS currency_symbol,
        l.name AS location_name,
        l.market_region,
        ml.price * COALESCE(er.rate, 1) AS normalized_price
      FROM ${listingsTable} ml
      JOIN currencies c ON c.code = ml.currency
      JOIN locations l ON l.location_id = ml.location_id
      LEFT JOIN exchange_rates er ON er.from_currency = ml.currency AND er.to_currency = 'USD'
      WHERE l.name NOT IN ${SEALED_RETIRED_SOURCES}
    ),
    labeled AS (
      SELECT
        product_id, sealed_condition, variant_edition,
        CASE WHEN price_type = 'Buy' THEN 'buy' ELSE 'sell' END AS side,
        location_name AS source,
        price, currency, currency_symbol, location_name AS location,
        market_region AS region, normalized_price
      FROM filtered_listings
      WHERE price_type IN ('Buy','Sell') AND normalized_price IS NOT NULL
    ),
    best AS (
      SELECT DISTINCT ON (product_id, sealed_condition, variant_edition, side, source)
        product_id, sealed_condition, variant_edition, side, source,
        price, currency, currency_symbol, location, region, normalized_price
      FROM labeled
      ORDER BY product_id, sealed_condition, variant_edition, side, source,
        CASE side WHEN 'buy' THEN -normalized_price ELSE normalized_price END ASC
    )
    INSERT INTO ${bySourceTable}
      (product_id, sealed_condition, variant_edition, side, source,
       price, currency, currency_symbol, location, region, normalized_price, updated_at)
    SELECT
      product_id, sealed_condition, variant_edition, side, source,
      price, currency, currency_symbol, location, region, normalized_price, now()
    FROM best
    ON CONFLICT (product_id, sealed_condition, variant_edition, side, source) DO UPDATE SET
      price = EXCLUDED.price,
      currency = EXCLUDED.currency,
      currency_symbol = EXCLUDED.currency_symbol,
      location = EXCLUDED.location,
      region = EXCLUDED.region,
      normalized_price = EXCLUDED.normalized_price,
      updated_at = EXCLUDED.updated_at;
  `;
  const result = await conn.queryObject(query);
  return result.rowCount ?? 0;
}
