// aggregate-prices rebuilds the Card Browser's precomputed price summaries from
// market_listings, one part at a time, each part in one transaction. The body
// names the parts ({"games": ["mtg_nm"]}; "mtg" is both Magic parts and {}
// is every part), and the response
// streams one JSON line per finished step and part. docs/aggregate_prices.md
// has the design; aggregate.ts has the work, and this file only connects it to
// the edge runtime and the database.
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { Pool } from "https://deno.land/x/postgres@v0.17.0/mod.ts";
import { handleRequest } from "./aggregate.ts";

declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void } | undefined;

// A blank line this often while a long statement runs, so nothing between the
// function and its caller takes the stream for idle.
const KEEP_ALIVE_MS = 20_000;

// The runtime says why it stops a worker (the wall-clock limit, CPU, memory).
// Logged, because a rebuild cut off mid-part leaves no other trace: its
// transaction rolls back and the part keeps its previous rows.
addEventListener("beforeunload", (event) => {
  const reason = (event as CustomEvent<{ reason?: string }>).detail?.reason ?? "unknown";
  console.log(JSON.stringify({ event: "shutdown", reason }));
});

serve((req) =>
  handleRequest(req, {
    connect: async () => {
      const pool = new Pool(Deno.env.get("SUPABASE_DB_URL")!, 1, true);
      try {
        const conn = await pool.connect();
        return {
          conn,
          close: async () => {
            conn.release();
            await pool.end();
          },
        };
      } catch (err) {
        await pool.end();
        throw err;
      }
    },
    waitUntil: (work) => {
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
    },
    log: (line) => console.log(line),
    now: () => performance.now(),
    keepAliveMs: KEEP_ALIVE_MS,
  })
);
