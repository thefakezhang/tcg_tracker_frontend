"use client";

import { useEffect, useState } from "react";

import MercariTab from "@/app/dashboard/MercariTab";
import type { MercariDealsPage } from "@/app/dashboard/MercariDealsView";
import type { MercariLeadsPage } from "@/app/dashboard/MercariLeadsView";
import type { MercariFeedFreshness } from "@/lib/mercari-freshness";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

// Each state is a shape the chain has really been in: delivering (12-16), the
// #3195 outage (the publication timer kept publishing for four days with no
// new scan), and a re-check lane that stopped while scans continued.
const STATES: Record<string, () => MercariFeedFreshness> = {
  delivering: () => ({
    lead_published_at: minutesAgo(18),
    lead_scan_at: minutesAgo(18),
    status_recheck_queued_rows: 255,
    status_confirmed_at: minutesAgo(20),
    deal_published_at: null,
  }),
  "scans-stopped": () => ({
    lead_published_at: minutesAgo(6),
    lead_scan_at: minutesAgo(4 * 24 * 60 + 7 * 60),
    status_recheck_queued_rows: 0,
    status_confirmed_at: minutesAgo(4 * 24 * 60 + 7 * 60 + 4),
    deal_published_at: null,
  }),
  "rechecks-stalled": () => ({
    lead_published_at: minutesAgo(9),
    lead_scan_at: minutesAgo(9),
    status_recheck_queued_rows: 255,
    status_confirmed_at: minutesAgo(3 * 60 + 12),
    deal_published_at: minutesAgo(26 * 60),
  }),
};

async function leadsLoader(): Promise<MercariLeadsPage> {
  return { leads: [], nextCursor: null };
}

async function dealsLoader(): Promise<MercariDealsPage> {
  return { deals: [], nextCursor: null };
}

export function MercariFreshnessFixture() {
  // The dashboard mounts the tab on the client only, and the tab reads its
  // feed from the URL as it mounts, so the fixture does the same.
  const [freshnessLoader, setFreshnessLoader] = useState<(() => Promise<MercariFeedFreshness>) | null>(null);
  useEffect(() => {
    const state = new URLSearchParams(window.location.search).get("state") ?? "delivering";
    const snapshot = (STATES[state] ?? STATES.delivering)();
    setFreshnessLoader(() => async () => snapshot);
  }, []);
  return (
    <main className="mx-auto min-h-screen w-full max-w-7xl p-4 sm:p-8" data-testid="mercari-freshness-fixture">
      {freshnessLoader && (
        <MercariTab leadsLoader={leadsLoader} dealsLoader={dealsLoader} freshnessLoader={freshnessLoader} />
      )}
    </main>
  );
}
