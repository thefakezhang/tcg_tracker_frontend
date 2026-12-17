import { NextResponse } from "next/server";

import { parseMercariFeedFreshness } from "@/lib/mercari-freshness";
import { createClient } from "@/lib/supabase/server";

// How fresh the Mercari Leads feed is (tcg_tracker #3248): one row of the
// backend function mercari_feed_freshness() (migration 000715), which the
// estate's chain-down check reads too, answered with the fields the tab reads.
// SECURITY INVOKER over operator-only tables, so the route asks the operator
// predicate first and a non-operator gets a clear 403 instead of a row of
// nulls that would read as "nothing published".

function unavailable() {
  return NextResponse.json({ error: "Mercari freshness is unavailable" }, { status: 500 });
}

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: operator, error: operatorError } = await supabase.rpc("source_run_is_operator");
  if (operatorError) return unavailable();
  if (operator !== true) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data, error } = await supabase.rpc("mercari_feed_freshness");
  if (error || !Array.isArray(data) || data.length !== 1) return unavailable();
  try {
    return NextResponse.json(parseMercariFeedFreshness(data[0]), {
      headers: { "cache-control": "private, no-store" },
    });
  } catch {
    return unavailable();
  }
}
