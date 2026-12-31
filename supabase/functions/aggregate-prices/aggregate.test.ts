import { describe, expect, it } from "vitest";
import { handleRequest, runParts, type Connection, type QueryResult, type Runtime } from "./aggregate";
import { PARTS, readRebuildOutcome, type Part, type RebuildEvent } from "./protocol";

const TABLES = [
  "pokemon_price_summaries",
  "pokemon_summary_by_source",
  "mtg_price_summaries",
  "mtg_summary_by_source",
  "pokemon_sealed_price_summaries",
  "pokemon_sealed_summary_by_source",
];
const CARD_TABLES = TABLES.filter((table) => !table.startsWith("pokemon_sealed_"));
const TIERS = [1, 2, 3, 4, 5];
const GRADED_TIER = -1;
const ROWS_PER_INSERT = 2;
const MS_PER_INSERT = 1500;

// A row keeps the tier it was written at and the statement that wrote it, or
// "previous run" for a row that was there before the test.
interface Row {
  tier: number | null;
  from: string;
}
const PREVIOUS = "previous run";

// What a table holds before a run: for a card game one row per tier and one
// graded, so that a part which must leave another part's rows alone can be
// seen to; for sealed products one row, since they have no tiers.
function previousRows(table: string): Row[] {
  if (!CARD_TABLES.includes(table)) return [{ tier: null, from: PREVIOUS }];
  return [...TIERS, GRADED_TIER].map((tier) => ({ tier, from: PREVIOUS }));
}

// The tier an INSERT writes its rows at, read from its arguments the way the
// real statements use them: a summaries insert takes (game, graded, tier) and a
// card per-source insert takes the tier list, with null meaning graded.
function insertedTier(table: string, args: unknown[]): number | null {
  if (!CARD_TABLES.includes(table)) return null;
  if (table.endsWith("_price_summaries")) return args[1] ? GRADED_TIER : (args[2] as number);
  const tiers = args[0] as number[] | null;
  return tiers ? tiers[0] : GRADED_TIER;
}

// A database that keeps transactions honest: statements inside BEGIN work on a
// copy of the tables, COMMIT publishes the copy and ROLLBACK discards it. Each
// INSERT adds two rows at its tier, and moves the clock 1.5 s. A DELETE with a
// WHERE on the tier removes only those rows.
class FakeDatabase implements Connection {
  committed = new Map<string, Row[]>(TABLES.map((table) => [table, previousRows(table)]));
  private working: Map<string, Row[]> | null = null;
  statements: string[] = [];
  clockMs = 0;
  lockedParts = new Set<string>();
  failOn: ((statement: string) => boolean) | null = null;
  connectionLost = false;

  readonly now = () => this.clockMs;

  table(table: string): Row[] {
    return this.committed.get(table) ?? [];
  }

  // The statements that wrote a table's committed rows.
  rows(table: string): string[] {
    return this.table(table).map((row) => row.from);
  }

  // The tiers at which a table still holds the rows it had before the test.
  previousTiers(table: string): (number | null)[] {
    return this.table(table).filter((row) => row.from === PREVIOUS).map((row) => row.tier);
  }

  // The tiers this test's run wrote rows at, each once.
  writtenTiers(table: string): (number | null)[] {
    return [...new Set(this.table(table).filter((row) => row.from !== PREVIOUS).map((row) => row.tier))];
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
      const rows = tables.get(table) ?? [];
      const where = /WHERE tier (=|<>) (-?\d+)$/.exec(statement);
      const matches = (row: Row) =>
        !where || (where[1] === "=" ? row.tier === Number(where[2]) : row.tier !== Number(where[2]));
      tables.set(table, rows.filter((row) => !matches(row)));
      return { rows: [], rowCount: rows.filter(matches).length };
    }
    if (verb === "INSERT") {
      this.clockMs += MS_PER_INSERT;
      const rows = tables.get(table) ?? [];
      for (let i = 0; i < ROWS_PER_INSERT; i++) rows.push({ tier: insertedTier(table, args), from: statement });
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
  const deleted = /^DELETE FROM (\w+)( WHERE .+)?$/.exec(sql);
  if (deleted) return `DELETE ${deleted[1]}${deleted[2] ?? ""}`;
  const inserted = /INSERT INTO (\w+)/.exec(sql);
  if (inserted) return `INSERT ${inserted[1]} ${JSON.stringify(args)}`;
  return sql.slice(0, 80);
}

type CardPart = Exclude<Part, "pokemon_sealed">;

// What each card part owns: its game, its DELETE's WHERE, its tiers, and
// whether it writes the graded slice.
const CARD_PART_SLICES: Record<CardPart, { game: string; where: string; tiers: number[]; graded: boolean }> = {
  pokemon: { game: "pokemon", where: "", tiers: TIERS, graded: true },
  mtg_nm: { game: "mtg", where: " WHERE tier = 1", tiers: [1], graded: false },
  mtg_other: { game: "mtg", where: " WHERE tier <> 1", tiers: [2, 3, 4, 5], graded: true },
};

// The statements one card part's rebuild should send, in order.
function cardPartPlan(part: CardPart): string[] {
  const { game, where, tiers, graded } = CARD_PART_SLICES[part];
  const summaries = `${game}_price_summaries`;
  const bySource = `${game}_summary_by_source`;
  return [
    "BEGIN",
    "SET LOCAL statement_timeout = '5min'",
    "SET LOCAL client_connection_check_interval = '10s'",
    `lock ${part}`,
    "tiers",
    `DELETE ${summaries}${where}`,
    `DELETE ${bySource}${where}`,
    ...tiers.flatMap((tier) => [
      `INSERT ${summaries} ${JSON.stringify([game, false, tier])}`,
      `INSERT ${bySource} ${JSON.stringify([[tier]])}`,
    ]),
    ...(graded
      ? [`INSERT ${summaries} ${JSON.stringify([game, true, null])}`, `INSERT ${bySource} ${JSON.stringify([null])}`]
      : []),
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

const ALL_PARTS: Part[] = [...PARTS];
const MAGIC_TABLES = ["mtg_price_summaries", "mtg_summary_by_source"];

describe("runParts", () => {
  it("rebuilds each part in its own transaction: lock, delete its rows, then its tiers and the graded slice", async () => {
    const db = new FakeDatabase();
    await runParts(db, ALL_PARTS, db.now, () => undefined);
    expect(db.statements).toEqual([
      ...cardPartPlan("pokemon"),
      ...cardPartPlan("mtg_nm"),
      ...cardPartPlan("mtg_other"),
      ...SEALED_PLAN,
    ]);
  });

  it("replaces the previous rows and reports rows and seconds per part and per step", async () => {
    const db = new FakeDatabase();
    const events: RebuildEvent[] = [];
    const results = await runParts(db, ["mtg_nm", "mtg_other"], db.now, (event) => events.push(event));

    // Near Mint is one tier; the rest is four tiers and the graded slice. Each
    // is written to both tables.
    expect(results).toEqual([
      { part: "mtg_nm", status: "ok", seconds: 3, rows: { summaries: 2, by_source: 2 } },
      { part: "mtg_other", status: "ok", seconds: 15, rows: { summaries: 10, by_source: 10 } },
    ]);
    for (const table of MAGIC_TABLES) {
      expect(db.previousTiers(table)).toEqual([]);
      expect(db.rows(table)).toHaveLength(12);
    }
    expect(db.table("pokemon_price_summaries")).toEqual(previousRows("pokemon_price_summaries"));

    const steps = events.filter((event) => event.event === "step");
    expect(steps[0]).toEqual({ event: "step", part: "mtg_nm", step: "delete summaries", rows: 1, seconds: 0 });
    expect(steps).toContainEqual({ event: "step", part: "mtg_other", step: "delete summaries", rows: 5, seconds: 0 });
    expect(steps).toContainEqual({ event: "step", part: "mtg_nm", step: "summaries tier 1", rows: 2, seconds: 1.5 });
    expect(steps).toContainEqual({ event: "step", part: "mtg_other", step: "by-source psa", rows: 2, seconds: 1.5 });
    expect(steps.some((event) => "step" in event && event.part === "mtg_nm" && event.step.endsWith("psa"))).toBe(false);
    expect(events.at(-1)).toEqual({ event: "part", ...results[1] });
  });

  // The two Magic parts are scheduled apart and may overlap, so each must
  // delete exactly the rows it writes: between them every row, and no row
  // twice.
  it("lets each Magic part replace only its own rows", async () => {
    const nearMint = new FakeDatabase();
    await runParts(nearMint, ["mtg_nm"], nearMint.now, () => undefined);
    const rest = new FakeDatabase();
    await runParts(rest, ["mtg_other"], rest.now, () => undefined);

    for (const table of MAGIC_TABLES) {
      expect(nearMint.previousTiers(table)).toEqual([2, 3, 4, 5, GRADED_TIER]);
      expect(nearMint.writtenTiers(table)).toEqual([1]);
      expect(rest.previousTiers(table)).toEqual([1]);
      expect(rest.writtenTiers(table)).toEqual([2, 3, 4, 5, GRADED_TIER]);
    }
    for (const db of [nearMint, rest]) {
      for (const table of TABLES.filter((name) => !MAGIC_TABLES.includes(name))) {
        expect(db.table(table)).toEqual(previousRows(table));
      }
    }
  });

  it("rolls back only the part that failed: its previous rows stay, and the parts around it still publish", async () => {
    const db = new FakeDatabase();
    db.failOn = (statement) => statement === `INSERT mtg_summary_by_source ${JSON.stringify([[3]])}`;
    const results = await runParts(db, ALL_PARTS, db.now, () => undefined);

    expect(results.map((result) => [result.part, result.status])).toEqual([
      ["pokemon", "ok"],
      ["mtg_nm", "ok"],
      ["mtg_other", "failed"],
      ["pokemon_sealed", "ok"],
    ]);
    expect(results[2].error).toMatch(/simulated failure at INSERT mtg_summary_by_source/);
    expect(results[2].rows).toBeUndefined();

    // Near Mint published; the rest keeps exactly what it had, because its
    // delete and the tiers written before the failure were all inside the
    // transaction that rolled back.
    for (const table of MAGIC_TABLES) {
      expect(db.writtenTiers(table)).toEqual([1]);
      expect(db.previousTiers(table)).toEqual([2, 3, 4, 5, GRADED_TIER]);
    }
    for (const table of ["pokemon_price_summaries", "pokemon_summary_by_source", "pokemon_sealed_price_summaries"]) {
      expect(db.rows(table)).not.toContain(PREVIOUS);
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

    expect(results.map((result) => result.status)).toEqual(["ok", "ok", "failed", "failed"]);
    expect(db.previousTiers("mtg_price_summaries")).toEqual([2, 3, 4, 5, GRADED_TIER]);
    expect(db.table("pokemon_sealed_price_summaries")).toEqual(previousRows("pokemon_sealed_price_summaries"));
  });

  it("skips a part another run is already rebuilding instead of waiting for it", async () => {
    const db = new FakeDatabase();
    db.lockedParts.add("mtg_nm");
    const results = await runParts(db, ALL_PARTS, db.now, () => undefined);

    expect(results.map((result) => [result.part, result.status])).toEqual([
      ["pokemon", "ok"],
      ["mtg_nm", "busy"],
      ["mtg_other", "ok"],
      ["pokemon_sealed", "ok"],
    ]);
    expect(db.statements).not.toContain("DELETE mtg_price_summaries WHERE tier = 1");
    const lock = db.statements.indexOf("lock mtg_nm");
    expect(db.statements[lock + 1]).toBe("ROLLBACK");
    expect(db.previousTiers("mtg_price_summaries")).toEqual([1]);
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
    await runParts(db, ["pokemon", "mtg_nm", "mtg_other"], db.now, () => undefined);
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
    expect(db.statements.filter((statement) => statement.startsWith("lock mtg"))).toEqual([]);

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
    db.failOn = (statement) => statement === "DELETE mtg_summary_by_source WHERE tier <> 1";
    const { runtime } = testRuntime(db);
    const outcome = readRebuildOutcome(await (await handleRequest(post(""), runtime)).text());

    expect(outcome?.success).toBe(false);
    expect(outcome?.parts.map((part) => part.status)).toEqual(["ok", "ok", "failed", "ok"]);
    expect(db.previousTiers("mtg_price_summaries")).toEqual([2, 3, 4, 5, GRADED_TIER]);
  });

  // "mtg" is what callers written before the split send, the Card Browser's
  // refresh among them: both Magic parts, in this one request.
  it("finishes the rebuild after the caller stops reading, both Magic parts for mtg", async () => {
    const db = new FakeDatabase();
    const { runtime, background, logs } = testRuntime(db);
    const response = await handleRequest(post('{"games": ["mtg"]}'), runtime);

    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    await Promise.all(background);

    expect(db.rows("mtg_price_summaries")).toHaveLength(12);
    expect(db.previousTiers("mtg_price_summaries")).toEqual([]);
    const outcome = readRebuildOutcome(logs.join("\n"));
    expect(outcome?.success).toBe(true);
    expect(outcome?.parts.map((part) => part.part)).toEqual(["mtg_nm", "mtg_other"]);
  });

  it("reports every part as failed when it cannot connect", async () => {
    const db = new FakeDatabase();
    const { runtime } = testRuntime(db, async () => {
      throw new Error("no route to database");
    });
    const outcome = readRebuildOutcome(await (await handleRequest(post('{"games": ["mtg"]}'), runtime)).text());

    expect(outcome?.success).toBe(false);
    expect(outcome?.parts).toEqual([
      { part: "mtg_nm", status: "failed", seconds: 0, error: "Error: no route to database" },
      { part: "mtg_other", status: "failed", seconds: 0, error: "Error: no route to database" },
    ]);
  });
});
