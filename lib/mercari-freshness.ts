// How fresh each Mercari feed is (tcg_tracker #3248), shared by the
// /api/mercari-freshness route, which validates the backend's answer, and the
// Mercari tab, which shows it.
//
// The facts come from the backend function mercari_feed_freshness()
// (migration 000715). The estate's chain-down check,
// scripts/report-mercari-chain.sh (#3198), reads the same function and judges
// it by the same two rules as leadFreshness below, so the banner on the tab
// and the operator's alert cannot disagree about whether the chain is
// delivering. Through both outages (#3156, five days; #3195, four days) the
// Leads feed looked ordinary while it aged out; this is what makes that
// visible on the page.

export type MercariFeedFreshness = {
  // The newest lead-scan publication. Its time alone never says a scan
  // happened: the publication runs on its own timer and kept publishing
  // every 30 minutes through both outages.
  lead_published_at: string | null;
  // The newest publication that read a scan run its predecessor had not,
  // within 14 days: the chain's heartbeat. Null with a publication present
  // means no new scan in 14 days.
  lead_scan_at: string | null;
  // Deals the newest publication queued for the status re-check lane.
  status_recheck_queued_rows: number | null;
  // The newest on-sale confirmation the re-check lane wrote.
  status_confirmed_at: string | null;
  // The newest publication of the photo-verified deal feed.
  deal_published_at: string | null;
};

// Both limits are report-mercari-chain.sh's defaults
// (MERCARI_SCAN_MAX_AGE_MINUTES and MERCARI_RECHECK_MAX_AGE_MINUTES). New
// scan runs arrive a median 30 minutes apart and 99% within 61, and every gap
// of two hours or more on record was a stop. Change both places together.
export const MERCARI_FRESHNESS_LIMIT_MINUTES = 120;

// A verified deal is "fresh" for 24 hours in mercari_published_deals_v
// (backend 000596); a publication older than that reads amber.
export const VERIFIED_FRESH_HOURS = 24;

const TIMESTAMP_FIELDS = [
  "lead_published_at",
  "lead_scan_at",
  "status_confirmed_at",
  "deal_published_at",
] as const;

function timestamp(value: unknown, field: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new Error(`Invalid Mercari freshness field: ${field}`);
  }
  return value;
}

export function parseMercariFeedFreshness(value: unknown): MercariFeedFreshness {
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid Mercari freshness response");
  }
  const row = value as Record<string, unknown>;
  const queued = row.status_recheck_queued_rows;
  if (queued !== null && !(typeof queued === "number" && Number.isInteger(queued) && queued >= 0)) {
    throw new Error("Invalid Mercari freshness field: status_recheck_queued_rows");
  }
  const parsed = { status_recheck_queued_rows: queued } as MercariFeedFreshness;
  for (const field of TIMESTAMP_FIELDS) {
    parsed[field] = timestamp(row[field], field);
  }
  return parsed;
}

export type LeadFreshness =
  // No new scan within the limit. `scanAt` is null when none reached the feed
  // in 14 days, and `publishedAt` null when nothing was ever published.
  | { state: "scans_stopped"; scanAt: string | null; publishedAt: string | null }
  // Scans arrive, deals wait for a re-check, and the lane has confirmed none
  // within the limit; `confirmedAt` is null when it never has.
  | { state: "rechecks_stalled"; queued: number; confirmedAt: string | null }
  | { state: "delivering" };

function olderThanLimit(at: string | null, now: number): boolean {
  return at === null || now - Date.parse(at) > MERCARI_FRESHNESS_LIMIT_MINUTES * 60_000;
}

// The two rules of report-mercari-chain.sh, in its order: a stopped re-check
// lane is not reported while scans have stopped, because a stopped chain
// stops the lane too.
export function leadFreshness(freshness: MercariFeedFreshness, now: number): LeadFreshness {
  if (freshness.lead_published_at === null || olderThanLimit(freshness.lead_scan_at, now)) {
    return { state: "scans_stopped", scanAt: freshness.lead_scan_at, publishedAt: freshness.lead_published_at };
  }
  const queued = freshness.status_recheck_queued_rows ?? 0;
  if (queued > 0 && olderThanLimit(freshness.status_confirmed_at, now)) {
    return { state: "rechecks_stalled", queued, confirmedAt: freshness.status_confirmed_at };
  }
  return { state: "delivering" };
}

export function verifiedIsStale(freshness: MercariFeedFreshness, now: number): boolean {
  return freshness.deal_published_at !== null
    && now - Date.parse(freshness.deal_published_at) > VERIFIED_FRESH_HOURS * 3_600_000;
}
