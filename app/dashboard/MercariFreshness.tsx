"use client";

import { useEffect, useState } from "react";
import { Clock, TriangleAlert } from "lucide-react";

import { useTranslation } from "@/lib/i18n";
import {
  leadFreshness,
  parseMercariFeedFreshness,
  type MercariFeedFreshness,
} from "@/lib/mercari-freshness";

// How fresh the Mercari Leads feed is, in two pieces the tab places itself:
// the line beside the feed's title, and the banner above it when the laptop's
// chain has stopped delivering (tcg_tracker #3248). One read,
// useMercariFreshness, serves both. The rules and limits are
// lib/mercari-freshness.ts, shared with the route and matching the estate's
// chain-down check, so the tab and the operator's alert agree.

export class MercariFreshnessRequestError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Mercari freshness request failed (${status})`);
    this.name = "MercariFreshnessRequestError";
    this.status = status;
  }
}

export type MercariFreshnessLoader = () => Promise<MercariFeedFreshness>;

export const loadMercariFreshness: MercariFreshnessLoader = async () => {
  const response = await fetch("/api/mercari-freshness", {
    cache: "no-store",
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new MercariFreshnessRequestError(response.status);
  return parseMercariFeedFreshness(await response.json());
};

// The read is repeated every five minutes and whenever the page comes back
// into view, and the ages count on between reads.
const REFRESH_MS = 5 * 60_000;
const TICK_MS = 30_000;

const STALE_TEXT_CLASS = "text-amber-800 dark:text-amber-200";
const STOPPED_TEXT_CLASS = "text-destructive";

export type MercariFreshnessReading = {
  // Null until a read succeeds.
  freshness: MercariFeedFreshness | null;
  // Only meaningful while no read has succeeded: a later failure keeps the
  // last good answer, whose ages still count on from the clock.
  failure: "denied" | "unavailable" | null;
  now: number;
};

export function useMercariFreshness(loader: MercariFreshnessLoader = loadMercariFreshness): MercariFreshnessReading {
  const [freshness, setFreshness] = useState<MercariFeedFreshness | null>(null);
  const [failure, setFailure] = useState<"denied" | "unavailable" | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    const read = () => {
      loader().then(
        (value) => {
          if (cancelled) return;
          setFreshness(value);
          setFailure(null);
          setNow(Date.now());
        },
        (error: unknown) => {
          if (cancelled) return;
          // The feed below already explains a session or access refusal.
          const denied = error instanceof MercariFreshnessRequestError && (error.status === 401 || error.status === 403);
          setFailure(denied ? "denied" : "unavailable");
        },
      );
    };
    read();
    const refresh = window.setInterval(read, REFRESH_MS);
    const tick = window.setInterval(() => setNow(Date.now()), TICK_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") read();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(refresh);
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loader]);

  return { freshness, failure, now };
}

function useFreshnessText(now: number) {
  const { t, language } = useTranslation();
  const age = (at: string) => {
    const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000));
    if (minutes < 1) return t("mercari.freshness.ageUnderMinute");
    if (minutes < 60) return t("mercari.freshness.ageMinutes", { minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 48) return t("mercari.freshness.ageHours", { hours });
    return t("mercari.freshness.ageDays", { days: Math.floor(hours / 24) });
  };
  // Pinned to JST and labelled, like every other time on the Mercari tab.
  const exact = (at: string) => t("mercari.freshness.exactTime", {
    date: new Intl.DateTimeFormat(language === "ja" ? "ja-JP" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Tokyo",
    }).format(new Date(at)),
  });
  return { t, age, exact };
}

// When the newest scan and the newest on-sale re-check reached the feed. It
// goes in the title's row: on a row of its own under the title at phone
// width, and beside the title from `sm` up, where the text sits on the title's
// baseline and the icon centres on the text.
const LINE_CLASS = "min-w-0 basis-full text-xs text-muted-foreground sm:basis-auto";

export function MercariFreshnessLine({ reading }: { reading: MercariFreshnessReading }) {
  const { freshness, failure, now } = reading;
  const { t, age, exact } = useFreshnessText(now);

  if (freshness === null) {
    if (failure !== "unavailable") return null;
    return (
      <p className={LINE_CLASS} role="status" data-testid="mercari-freshness">
        {t("mercari.freshness.unavailable")}
      </p>
    );
  }

  const verdict = leadFreshness(freshness, now);
  const scanAt = freshness.lead_scan_at;
  const confirmedAt = freshness.status_confirmed_at;
  return (
    <p className={`flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 ${LINE_CLASS}`} data-testid="mercari-freshness">
      <Clock className="size-3.5 shrink-0 self-center" aria-hidden="true" />
      <span
        className={verdict.state === "scans_stopped" ? STOPPED_TEXT_CLASS : undefined}
        title={scanAt === null ? undefined : exact(scanAt)}
      >
        {scanAt !== null
          ? t("mercari.freshness.scan", { age: age(scanAt) })
          : freshness.lead_published_at !== null
            ? t("mercari.freshness.noScan14d")
            : t("mercari.freshness.neverScanned")}
      </span>
      {confirmedAt !== null && (
        <>
          <span aria-hidden="true">·</span>
          <span
            className={verdict.state === "rechecks_stalled" ? STALE_TEXT_CLASS : undefined}
            title={exact(confirmedAt)}
          >
            {t("mercari.freshness.recheck", { age: age(confirmedAt) })}
          </span>
        </>
      )}
    </p>
  );
}

// The banner while scans, or on-sale re-checks, have stopped; nothing while
// the chain delivers or before a read has answered.
export function MercariFreshnessAlert({ reading }: { reading: MercariFreshnessReading }) {
  const { freshness, now } = reading;
  const { t, age, exact } = useFreshnessText(now);
  if (freshness === null) return null;

  const verdict = leadFreshness(freshness, now);
  if (verdict.state === "scans_stopped") {
    return (
      <div
        className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm"
        role="alert"
        data-testid="mercari-freshness-alert"
      >
        <p className={`flex items-center gap-2 font-medium ${STOPPED_TEXT_CLASS}`}>
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          {t("mercari.freshness.scansStoppedTitle")}
        </p>
        <p className="mt-1 text-foreground">
          {verdict.scanAt !== null
            ? t("mercari.freshness.scansStoppedSince", { date: exact(verdict.scanAt), age: age(verdict.scanAt) })
            : verdict.publishedAt !== null
              ? t("mercari.freshness.scansStoppedLong")
              : t("mercari.freshness.scansNever")}
        </p>
      </div>
    );
  }
  if (verdict.state === "rechecks_stalled") {
    return (
      <div
        className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm"
        role="alert"
        data-testid="mercari-freshness-alert"
      >
        <p className={`flex items-center gap-2 font-medium ${STALE_TEXT_CLASS}`}>
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          {t("mercari.freshness.rechecksStalledTitle")}
        </p>
        <p className="mt-1 text-foreground">
          {verdict.confirmedAt !== null
            ? t("mercari.freshness.rechecksStalledSince", {
              count: verdict.queued,
              date: exact(verdict.confirmedAt),
              age: age(verdict.confirmedAt),
            })
            : t("mercari.freshness.rechecksStalledNever", { count: verdict.queued })}
        </p>
      </div>
    );
  }
  return null;
}
