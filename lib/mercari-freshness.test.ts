import { describe, expect, it } from "vitest";

import {
  MERCARI_FRESHNESS_LIMIT_MINUTES,
  leadFreshness,
  parseMercariFeedFreshness,
  type MercariFeedFreshness,
} from "./mercari-freshness";

const NOW = Date.parse("2026-12-16T16:30:00Z");
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

// The chain delivering: a publication and a new scan 18 minutes ago, 255 deals
// queued, and the lane's newest confirmation 20 minutes ago.
const DELIVERING: MercariFeedFreshness = {
  lead_published_at: minutesAgo(18),
  lead_scan_at: minutesAgo(18),
  status_recheck_queued_rows: 255,
  status_confirmed_at: minutesAgo(20),
};

describe("parseMercariFeedFreshness", () => {
  it("reads the backend row, nulls included, and nothing else", () => {
    const row = {
      lead_published_at: "2026-12-16T16:12:21.318127+00:00",
      lead_scan_at: null,
      status_recheck_queued_rows: 0,
      status_confirmed_at: "2026-12-16T16:10:26.25205+00:00",
      deal_published_at: null,
      extra: "ignored",
    };
    expect(parseMercariFeedFreshness(row)).toEqual({
      lead_published_at: "2026-12-16T16:12:21.318127+00:00",
      lead_scan_at: null,
      status_recheck_queued_rows: 0,
      status_confirmed_at: "2026-12-16T16:10:26.25205+00:00",
    });
  });

  // mercari_feed_freshness() still answers deal_published_at for the Verified
  // feed the tab retired on 2026-12-16. Whatever it holds, or its absence,
  // changes nothing the tab shows.
  it("leaves the retired Verified feed's deal_published_at unread", () => {
    const read = parseMercariFeedFreshness(DELIVERING);
    for (const deal_published_at of [null, minutesAgo(26 * 60), "not a time", 7, undefined]) {
      expect(parseMercariFeedFreshness({ ...DELIVERING, deal_published_at })).toEqual(read);
    }
    expect(read).not.toHaveProperty("deal_published_at");
  });

  it("fails closed on a malformed row", () => {
    expect(() => parseMercariFeedFreshness(null)).toThrow("Invalid Mercari freshness response");
    expect(() => parseMercariFeedFreshness([DELIVERING])).toThrow("Invalid Mercari freshness response");
    expect(() => parseMercariFeedFreshness({ ...DELIVERING, lead_scan_at: "yesterday" }))
      .toThrow("Invalid Mercari freshness field: lead_scan_at");
    for (const field of ["lead_published_at", "lead_scan_at", "status_confirmed_at"] as const) {
      expect(() => parseMercariFeedFreshness({ ...DELIVERING, [field]: undefined }))
        .toThrow(`Invalid Mercari freshness field: ${field}`);
    }
    expect(() => parseMercariFeedFreshness({ ...DELIVERING, status_recheck_queued_rows: undefined }))
      .toThrow("Invalid Mercari freshness field: status_recheck_queued_rows");
    expect(() => parseMercariFeedFreshness({ ...DELIVERING, status_recheck_queued_rows: "255" }))
      .toThrow("Invalid Mercari freshness field: status_recheck_queued_rows");
    expect(() => parseMercariFeedFreshness({ ...DELIVERING, status_recheck_queued_rows: -1 }))
      .toThrow("Invalid Mercari freshness field: status_recheck_queued_rows");
  });
});

describe("leadFreshness", () => {
  it("reads a delivering chain as delivering", () => {
    expect(leadFreshness(DELIVERING, NOW)).toEqual({ state: "delivering" });
  });

  it("stops at the estate check's limit, not before", () => {
    expect(MERCARI_FRESHNESS_LIMIT_MINUTES).toBe(120);
    expect(leadFreshness({ ...DELIVERING, lead_scan_at: minutesAgo(120) }, NOW).state).toBe("delivering");
    expect(leadFreshness({ ...DELIVERING, lead_scan_at: minutesAgo(121) }, NOW)).toEqual({
      state: "scans_stopped",
      scanAt: minutesAgo(121),
      publishedAt: DELIVERING.lead_published_at,
    });
  });

  // The #3195 shape: the publication timer kept publishing for four days while
  // no new scan arrived. A fresh publication must not read as a fresh feed.
  it("calls a stopped chain stopped while the laptop still publishes", () => {
    const outage = { ...DELIVERING, lead_published_at: minutesAgo(5), lead_scan_at: minutesAgo(4 * 24 * 60) };
    expect(leadFreshness(outage, NOW).state).toBe("scans_stopped");
  });

  it("calls no new scan in 14 days, and nothing ever published, stopped", () => {
    expect(leadFreshness({ ...DELIVERING, lead_scan_at: null }, NOW)).toEqual({
      state: "scans_stopped",
      scanAt: null,
      publishedAt: DELIVERING.lead_published_at,
    });
    const empty: MercariFeedFreshness = {
      lead_published_at: null,
      lead_scan_at: null,
      status_recheck_queued_rows: null,
      status_confirmed_at: null,
    };
    expect(leadFreshness(empty, NOW)).toEqual({ state: "scans_stopped", scanAt: null, publishedAt: null });
  });

  it("calls a stalled re-check lane stalled only while deals wait and scans continue", () => {
    const stalled = { ...DELIVERING, status_confirmed_at: minutesAgo(121) };
    expect(leadFreshness(stalled, NOW)).toEqual({ state: "rechecks_stalled", queued: 255, confirmedAt: minutesAgo(121) });
    expect(leadFreshness({ ...DELIVERING, status_confirmed_at: null }, NOW))
      .toEqual({ state: "rechecks_stalled", queued: 255, confirmedAt: null });
    // Nothing queued is not a stalled lane.
    expect(leadFreshness({ ...stalled, status_recheck_queued_rows: 0 }, NOW).state).toBe("delivering");
    expect(leadFreshness({ ...stalled, status_recheck_queued_rows: null }, NOW).state).toBe("delivering");
    // A stopped chain stops the lane too, and is reported as the chain.
    expect(leadFreshness({ ...stalled, lead_scan_at: minutesAgo(300) }, NOW).state).toBe("scans_stopped");
  });
});
