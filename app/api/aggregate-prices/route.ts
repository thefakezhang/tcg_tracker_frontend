import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  describeUnfinishedParts,
  parseRequestBody,
  readRebuildOutcome,
} from "@/supabase/functions/aggregate-prices/protocol";

// The Card Browser's refresh. The body names the parts to rebuild, exactly as
// the edge function reads it ({"games": ["mtg"]}; empty means every part), and
// the route answers once the function's stream ends: 200 with each part's rows
// and seconds when every part rebuilt, 409 when one was already being rebuilt
// by another run, 500 when one failed. If this route stops waiting first, the
// function carries on and the part publishes when it commits.
//
// It forwards the names the caller gave, not the parts they expand to. This
// route deploys when it merges and the function deploys by hand, so for a while
// the deployed function can be older than this file's protocol: forwarding
// "mtg" as "mtg", and nothing at all for every part, is what both read alike.
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = parseRequestBody(await request.text());
  if (!parsed.ok) {
    return NextResponse.json({ success: false, error: parsed.error }, { status: 400 });
  }

  const { data, error } = await supabase.functions.invoke("aggregate-prices", {
    body: parsed.requested ? { games: parsed.requested } : {},
  });
  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }

  const outcome = typeof data === "string" ? readRebuildOutcome(data) : null;
  if (!outcome) {
    return NextResponse.json(
      { success: false, error: "The rebuild did not report finishing. It may still be running; reload in a few minutes." },
      { status: 502 },
    );
  }
  if (outcome.success) {
    return NextResponse.json(outcome);
  }
  const anyFailed = outcome.parts.some((part) => part.status === "failed");
  return NextResponse.json(
    { ...outcome, error: describeUnfinishedParts(outcome) },
    { status: anyFailed ? 500 : 409 },
  );
}
