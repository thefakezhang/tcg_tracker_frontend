// The contract between aggregate-prices and its callers: which parts a request
// may name, how the request body is read, and how the streamed response is read
// back. It has no imports and no Deno globals, so the edge function, the
// Next.js route that proxies it, and the tests all share this one copy.

// A part is the unit a request names and the unit that is rebuilt atomically:
// one game's summaries and per-source snapshot, or the sealed products'.
// This is also the order a request runs them in, whatever order it names them.
export const PARTS = ["pokemon", "mtg", "pokemon_sealed"] as const;
export type Part = (typeof PARTS)[number];

export type ParsedRequest =
  | { ok: true; parts: Part[] }
  | { ok: false; error: string };

const BODY_SHAPE = `the body is {} for every part, or {"games": [...]} naming any of ${PARTS.join(", ")}`;

// An empty body and {} mean every part, which is what the cron jobs scheduled
// before the per-part split send. Anything else must name its parts exactly:
// a misspelt key or part is refused rather than read as "everything", because
// a request meant for one part that silently rebuilt all three would run for
// minutes against the function's time limit.
export function parseRequestBody(text: string): ParsedRequest {
  if (text.trim() === "") return { ok: true, parts: [...PARTS] };
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, error: `the body is not JSON; ${BODY_SHAPE}` };
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: `the body is not a JSON object; ${BODY_SHAPE}` };
  }
  const unknownKeys = Object.keys(body).filter((key) => key !== "games");
  if (unknownKeys.length > 0) {
    return { ok: false, error: `unknown field ${JSON.stringify(unknownKeys[0])}; ${BODY_SHAPE}` };
  }
  if (!("games" in body)) return { ok: true, parts: [...PARTS] };
  const games = (body as { games: unknown }).games;
  if (!Array.isArray(games) || games.length === 0) {
    return { ok: false, error: `"games" must be a non-empty array; ${BODY_SHAPE}` };
  }
  for (const game of games) {
    if (typeof game !== "string" || !(PARTS as readonly string[]).includes(game)) {
      return { ok: false, error: `unknown game ${JSON.stringify(game)}; ${BODY_SHAPE}` };
    }
  }
  return { ok: true, parts: PARTS.filter((part) => games.includes(part)) };
}

// What a part ended as. "busy" means another request was already rebuilding
// it, so this one left it alone rather than queue behind it.
export type PartStatus = "ok" | "failed" | "busy";

export interface PartRows {
  summaries: number;
  by_source: number;
}

export interface PartResult {
  part: Part;
  status: PartStatus;
  seconds: number;
  // Rows written by this run; present only when the part committed.
  rows?: PartRows;
  error?: string;
}

// The response is newline-delimited JSON, one event per line, written as the
// work happens: the request's plan, each step as it finishes, each part as it
// commits or rolls back, and a final "done". Lines that are blank are
// keep-alives and carry nothing.
export type RebuildEvent =
  | { event: "start"; parts: Part[] }
  | { event: "step"; part: Part; step: string; rows: number; seconds: number }
  | ({ event: "part" } & PartResult)
  | { event: "done"; success: boolean; seconds: number; parts: PartResult[] };

export type RebuildOutcome = Extract<RebuildEvent, { event: "done" }>;

// readRebuildOutcome returns the "done" event of a response body, or null when
// the stream ended without one (the caller stopped waiting, or the function
// was cut off before it finished).
export function readRebuildOutcome(text: string): RebuildOutcome | null {
  for (const line of text.split("\n").reverse()) {
    if (line.trim() === "") continue;
    try {
      const event = JSON.parse(line) as Partial<RebuildEvent>;
      if (event && event.event === "done") return event as RebuildOutcome;
    } catch {
      // A torn last line from a cut-off stream; keep looking further up.
    }
  }
  return null;
}

// A one-line account of the parts that did not rebuild, for an error message.
export function describeUnfinishedParts(outcome: RebuildOutcome): string {
  return outcome.parts
    .filter((part) => part.status !== "ok")
    .map((part) =>
      part.status === "busy"
        ? `${part.part}: already being rebuilt by another run`
        : `${part.part}: ${part.error ?? "failed"}`,
    )
    .join("; ");
}
