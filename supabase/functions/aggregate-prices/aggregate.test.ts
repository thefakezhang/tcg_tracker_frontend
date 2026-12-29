import { describe, expect, it } from "vitest";
import { handleRequest, runParts, type Connection, type QueryResult, type Runtime } from "./aggregate";
import { readRebuildOutcome, type Part, type RebuildEvent } from "./protocol";

const TABLES = [
  "pokemon_price_summaries",
  "pokemon_summary_by_source",
  "mtg_price_summaries",
  "mtg_summary_by_source",
  "pokemon_sealed_price_summaries",
  "pokemon_sealed_summary_by_source",
];
const TIERS = [1, 2, 3, 4, 5];
const ROWS_PER_INSERT = 2;
const MS_PER_INSERT = 1500;

// A database that keeps transactions honest: statements inside BEGIN work on a
// copy of the tables, COMMIT publishes the copy and ROLLBACK discards it. Each
// INSERT adds two rows labelled with its table, and moves the clock 1.5 s.
class FakeDatabase implements Connection {
  committed = new Map<string, string[]>(TABLES.map((table) => [table, ["previous run"]]));
  private working: Map<string, string[]> | null = null;
  statements: string[] = [];
  clockMs = 0;
  lockedParts = new Set<string>();
  failOn: ((statement: string) => boolean) | null = null;
  connectionLost = false;

  readonly now = () => this.clockMs;

  rows(table: string): string[] {
    return this.committed.get(table) ?? [];
  }

  async queryObject(text: string, args: unknown[] = []): Promise<QueryResult> {
    const statement = label(text, args);
    this.statements.push(statement);
    if (this.connectionLost) throw new Error("connection closed");
    if (this.failOn?.(statement)) throw new Error(`simulated failure at ${statement}`);

    if (statement === "BEGIN") {
      this.working = new Map([...this.committed].map(([table, rows]) => [table, [...rows]]));
      return { rows: [] };
    }
    if (statement === "COMMIT") {
      this.committed = this.working!;
      this.working = null;
      return { rows: [] };
    }
    if (statement === "ROLLBACK") {
      this.working = null;
      return { rows: [] };
    }
    if (statement.startsWith("SET LOCAL")) return { rows: [] };
    if (statement.startsWith("lock ")) return { rows: [{ locked: !this.lockedParts.has(String(args[1])) }] };
    if (statement === "tiers") return { rows: TIERS.map((tier) => ({ tier })) };

    const tables = this.working ?? this.committed;
    const [verb, table] = statement.split(" ");
    if (verb === "DELETE") {
      const deleted = tables.get(table)?.length ?? 0;
      tables.set(table, []);
      return { rows: [], rowCount: deleted };
    }
    if (verb === "INSERT") {
      this.clockMs += MS_PER_INSERT;
      const rows = tables.get(table) ?? [];
      for (let i = 0; i < ROWS_PER_INSERT; i++) rows.push(statement);
      tables.set(table, rows);
      return { rows: [], rowCount: ROWS_PER_INSERT };
    }
    throw new Error(`unexpected statement: ${text.slice(0, 80)}`);
  }
}

// A short, stable name for each statement the function sends.
function label(text: string, args: unknown[]): string {
  const sql = text.trim();
  if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)) return sql;
  if (sql.startsWith("SET LOCAL")) return sql;
  if (sql.includes("pg_try_advisory_xact_lock")) return `lock ${String(args[1])}`;
  if (sql.startsWith("SELECT DISTINCT tier FROM conditions")) return "tiers";
  const deleted = /^DELETE FROM (\w+)$/.exec(sql);
  if (deleted) return `DELETE ${deleted[1]}`;
  const inserted = /INSERT INTO (\w+)/.exec(sql);
  if (inserted) return `INSERT ${inserted[1]} ${JSON.stringify(args)}`;
  return sql.slice(0, 80);
}

// The statements one card game's rebuild should send, in order.
function cardGamePlan(game: "pokemon" | "mtg"): string[] {
  const summaries = `${game}_price_summaries`;
  const bySource = `${game}_summary_by_source`;
  return [
    "BEGIN",
    "SET LOCAL statement_timeout = '5min'",
    "SET LOCAL client_connection_check_interval = '10s'",
    `lock ${game}`,
    "tiers",
    `DELETE ${summaries}`,
    `DELETE ${bySource}`,
    ...TIERS.flatMap((tier) => [
      `INSERT ${summaries} ${JSON.stringify([game, false, tier])}`,
      `INSERT ${bySource} ${JSON.stringify([[tier]])}`,
    ]),
    `INSERT ${summaries} ${JSON.stringify([game, true, null])}`,
    `INSERT ${bySource} ${JSON.stringify([null])}`,
    "COMMIT",
  ];
}

const SEALED_PLAN = [
  "BEGIN",
  "SET LOCAL statement_timeout = '5min'",
  "SET LOCAL client_connection_check_interval = '10s'",
  "lock pokemon_sealed",
  "DELETE pokemon_sealed_price_summaries",
  "DELETE pokemon_sealed_summary_by_source",
  "INSERT pokemon_sealed_price_summaries []",
  "INSERT pokemon_sealed_summary_by_source []",
  "COMMIT",
];

const ALL_PARTS: Part[] = ["pokemon", "mtg", "pokemon_sealed"];

describe("runParts", () => {
  it("rebuilds each part in its own transaction: lock, delete, then every tier and the graded slice", async () => {
    const db = new FakeDatabase();
    await runParts(db, ALL_PARTS, db.now, () => undefined);
    expect(db.statements).toEqual([...cardGamePlan("pokemon"), ...cardGamePlan("mtg"), ...SEALED_PLAN]);
  });

  it("replaces the previous rows and reports rows and seconds per part and per step", async () => {
    const db = new FakeDatabase();
    const events: RebuildEvent[] = [];
    const results = await runParts(db, ["mtg"], db.now, (event) => events.push(event));

    // Five tiers and the graded slice, each written to both tables.
    expect(results).toEqual([
      { part: "mtg", status: "ok", seconds: 18, rows: { summaries: 12, by_source: 12 } },
    ]);
    expect(db.rows("mtg_price_summaries")).not.toContain("previous run");
    expect(db.rows("mtg_price_summaries")).toHaveLength(12);
    expect(db.rows("pokemon_price_summaries")).toEqual(["previous run"]);

    const steps = events.filter((event) => event.event === "step");
    expect(steps[0]).toEqual({ event: "step", part: "mtg", step: "delete summaries", rows: 1, seconds: 0 });
    expect(steps).toContainEqual({ event: "step", part: "mtg", step: "summaries tier 1", rows: 2, seconds: 1.5 });
    expect(steps).toContainEqual({ event: "step", part: "mtg", step: "by-source psa", rows: 2, seconds: 1.5 });
    expect(events.at(-1)).toEqual({ event: "part", ...results[0] });
  });

  it("rolls back only the part that failed: its previous rows stay, and the parts around it still publish", async () => {
    const db = new FakeDatabase();
    db.failOn = (statement) => statement === `INSERT mtg_summary_by_source ${JSON.stringify([[3]])}`;
    const results = await runParts(db, ALL_PARTS, db.now, () => undefined);

    expect(results.map((result) => [result.part, result.status])).toEqual([
      ["pokemon", "ok"],
      ["mtg", "failed"],
      ["pokemon_sealed", "ok"],
    ]);
    expect(results[1].error).toMatch(/simulated failure at INSERT mtg_summary_by_source/);
    expect(results[1].rows).toBeUndefined();

    // Magic keeps exactly what it had: the deletes and the tiers written before
    // the failure were all inside the transaction that rolled back.
    expect(db.rows("mtg_price_summaries")).toEqual(["previous run"]);
    expect(db.rows("mtg_summary_by_source")).toEqual(["previous run"]);
    for (const table of ["pokemon_price_summaries", "pokemon_summary_by_source", "pokemon_sealed_price_summaries"]) {
      expect(db.rows(table)).not.toContain("previous run");
      expect(db.rows(table).length).toBeGreaterThan(0);
    }

    // The failed part ends in ROLLBACK, and the next part starts afresh.
    const failure = db.statements.indexOf(`INSERT mtg_summary_by_source ${JSON.stringify([[3]])}`);
    expect(db.statements.slice(failure + 1, failure + 3)).toEqual(["ROLLBACK", "BEGIN"]);
    expect(db.statements).not.toContain(`INSERT mtg_price_summaries ${JSON.stringify(["mtg", false, 4])}`);
  });

  it("leaves the previous rows when the connection is lost mid-part, even though ROLLBACK cannot be sent", async () => {
    const db = new FakeDatabase();
    db.failOn = (statement) => {
      if (statement !== `INSERT mtg_price_summaries ${JSON.stringify(["mtg", false, 2])}`) return false;
      db.connectionLost = true;
      return true;
    };
    const results = await runParts(db, ALL_PARTS, db.now, () => undefined);

    expect(results.map((result) => result.status)).toEqual(["ok", "failed", "failed"]);
    expect(db.rows("mtg_price_summaries")).toEqual(["previous run"]);
    expect(db.rows("pokemon_sealed_price_summaries")).toEqual(["previous run"]);
  });

  it("skips a part another run is already rebuilding instead of waiting for it", async () => {
    const db = new FakeDatabase();
    db.lockedParts.add("mtg");
    const results = await runParts(db, ALL_PARTS, db.now, () => undefined);

    expect(results.map((result) => [result.part, result.status])).toEqual([
      ["pokemon", "ok"],
      ["mtg", "busy"],
      ["pokemon_sealed", "ok"],
    ]);
    expect(db.statements).not.toContain("DELETE mtg_price_summaries");
    const lock = db.statements.indexOf("lock mtg");
    expect(db.statements[lock + 1]).toBe("ROLLBACK");
    expect(db.rows("mtg_price_summaries")).toEqual(["previous run"]);
  });
});

// A runtime whose waitUntil keeps the work, so a test can wait for it after
// the response has been returned or abandoned.
function testRuntime(db: FakeDatabase, connect?: Runtime["connect"]) {
  const background: Promise<unknown>[] = [];
  const logs: string[] = [];
  let connections = 0;
  const runtime: Runtime = {
    connect:
      connect ??
      (async () => {
        connections++;
        return { conn: db, close: async () => undefined };
      }),
    waitUntil: (work) => background.push(work),
    log: (line) => logs.push(line),
    now: db.now,
    keepAliveMs: 0,
  };
  return { runtime, background, logs, connections: () => connections };
}

function post(body: string): Request {
  return new Request("http://localhost/functions/v1/aggregate-prices", { method: "POST", body });
}

function events(text: string): RebuildEvent[] {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as RebuildEvent);
}

describe("sealed part", () => {
  // A retired source's rows stay in the listings table but are read by nothing:
  // neither the lane (entry, exit, the reason a summary row exists) nor the
  // per-source snapshot. The fake cannot run SQL, so this pins the predicate in
  // the text of both statements.
  it("reads no retired source's rows in the summaries or the per-source snapshot", async () => {
    class RecordingDatabase extends FakeDatabase {
      texts: string[] = [];
      async queryObject(text: string, args: unknown[] = []): Promise<QueryResult> {
        this.texts.push(text);
        return super.queryObject(text, args);
      }
    }
    const db = new RecordingDatabase();
    await runParts(db, ["pokemon_sealed"], db.now, () => undefined);
    const inserts = db.texts.filter((text) => /INSERT INTO pokemon_sealed_/.test(text));
    expect(inserts).toHaveLength(2);
    for (const text of inserts) {
      expect(text).toContain("WHERE l.name NOT IN ('pricecharting')");
    }
  });
});

describe("card parts", () => {
  // Every card summary row carries its slice's best US exit beside the lane
  // it shows, so a tier whose best exit is Japanese still offers the held
  // inventory its US sale (backend migration 000748). The fake cannot run SQL,
  // so this pins the columns in the text of every summaries insert, both games,
  // raw tiers and the graded slice alike.
  it("writes the best US exit columns on every summaries insert", async () => {
    class RecordingDatabase extends FakeDatabase {
      texts: string[] = [];
      async queryObject(text: string, args: unknown[] = []): Promise<QueryResult> {
        this.texts.push(text);
        return super.queryObject(text, args);
      }
    }
    const db = new RecordingDatabase();
    await runParts(db, ["pokemon", "mtg"], db.now, () => undefined);
    const inserts = db.texts.filter((text) => /INSERT INTO (pokemon|mtg)_price_summaries/.test(text));
    expect(inserts).toHaveLength(2 * (TIERS.length + 1));
    for (const text of inserts) {
      for (const column of ["us_exit_normalized", "us_exit_location", "us_exit_kind", "us_exit_evidence"]) {
        expect(text).toContain(`${column} = EXCLUDED.${column}`);
        expect(text.split(column).length - 1).toBe(4);
      }
    }
  });
});

describe("handleRequest", () => {
  it("answers 400 to a body it cannot read, and starts nothing", async () => {
    const db = new FakeDatabase();
    const { runtime, background, connections } = testRuntime(db);
    const response = await handleRequest(post('{"game": ["mtg"]}'), runtime);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: expect.stringMatching(/unknown field "game"/) });
    expect(background).toHaveLength(0);
    expect(connections()).toBe(0);
    expect(db.statements).toEqual([]);
  });

  it("streams the plan, each step and part, and a final line with rows and seconds per part", async () => {
    const db = new FakeDatabase();
    const { runtime, background, logs } = testRuntime(db);
    const response = await handleRequest(post('{"games": ["pokemon_sealed", "pokemon"]}'), runtime);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toMatch(/^application\/x-ndjson/);
    expect(background).toHaveLength(1);

    const text = await response.text();
    const lines = events(text);
    expect(lines[0]).toEqual({ event: "start", parts: ["pokemon", "pokemon_sealed"] });
    expect(lines.filter((line) => line.event === "part").map((line) => "part" in line && line.part)).toEqual([
      "pokemon",
      "pokemon_sealed",
    ]);
    expect(readRebuildOutcome(text)).toEqual({
      event: "done",
      success: true,
      seconds: 21,
      parts: [
        { part: "pokemon", status: "ok", seconds: 18, rows: { summaries: 12, by_source: 12 } },
        { part: "pokemon_sealed", status: "ok", seconds: 3, rows: { summaries: 2, by_source: 2 } },
      ],
    });
    expect(db.statements).not.toContain("lock mtg");

    // Every line the caller read is in the logs too.
    expect(logs).toEqual(text.split("\n").filter((line) => line !== ""));
  });

  it("rebuilds every part for {}", async () => {
    const db = new FakeDatabase();
    const { runtime } = testRuntime(db);
    const outcome = readRebuildOutcome(await (await handleRequest(post("{}"), runtime)).text());
    expect(outcome?.parts.map((part) => part.part)).toEqual(ALL_PARTS);
  });

  it("reports a failed part in the final line without stopping the others", async () => {
    const db = new FakeDatabase();
    db.failOn = (statement) => statement === "DELETE mtg_summary_by_source";
    const { runtime } = testRuntime(db);
    const outcome = readRebuildOutcome(await (await handleRequest(post(""), runtime)).text());

    expect(outcome?.success).toBe(false);
    expect(outcome?.parts.map((part) => part.status)).toEqual(["ok", "failed", "ok"]);
    expect(db.rows("mtg_price_summaries")).toEqual(["previous run"]);
  });

  it("finishes the rebuild after the caller stops reading", async () => {
    const db = new FakeDatabase();
    const { runtime, background, logs } = testRuntime(db);
    const response = await handleRequest(post('{"games": ["mtg"]}'), runtime);

    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    await Promise.all(background);

    expect(db.rows("mtg_price_summaries")).toHaveLength(12);
    expect(readRebuildOutcome(logs.join("\n"))?.success).toBe(true);
  });

  it("reports every part as failed when it cannot connect", async () => {
    const db = new FakeDatabase();
    const { runtime } = testRuntime(db, async () => {
      throw new Error("no route to database");
    });
    const outcome = readRebuildOutcome(await (await handleRequest(post('{"games": ["mtg"]}'), runtime)).text());

    expect(outcome?.success).toBe(false);
    expect(outcome?.parts).toEqual([
      { part: "mtg", status: "failed", seconds: 0, error: "Error: no route to database" },
    ]);
  });
});
