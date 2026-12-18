"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatDateTime } from "@/lib/dates";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { formatJpy, formatJpyPerUsd, formatUsd, formatUsdSigned, formatUsdWhole } from "@/lib/money";
import { sourceLabel } from "@/lib/source-labels";
import { createClient } from "@/lib/supabase/client";
import { selectAll } from "@/lib/supabase/select-all";
import { cn } from "@/lib/utils";
import { MtgPrintingBadges, mtgLanguageLabel } from "./MtgPrintingBadges";
import { safeListingUrl, variantWords } from "./mtg-jp-deals";
import {
  DEFAULT_US_JP_FILTER,
  STALE_BID_HOURS,
  STALE_BUILD_HOURS,
  STALE_INPUT_HOURS,
  US_JP_BUILD_COLS,
  US_JP_BUY_COLS,
  ageAtBuild,
  bidAgeHours,
  bidChange,
  bidHeld,
  countOf,
  displayCardNumber,
  entryAgeHours,
  filterBuys,
  formatSignedCount,
  formatStoredPercent,
  heldBanners,
  heldGroups,
  heldRowsOf,
  impliedRetention,
  isKnownHeldReason,
  isKnownLabel,
  isMissingRelation,
  isNewBuy,
  isStaleBid,
  isStaleBuild,
  isStaleInput,
  isStaleOtherBid,
  parseSeries,
  partitionBuys,
  percentOf,
  seriesChange,
  seriesGroups,
  shopCounts,
  sumBuys,
  taxPercent,
  tcgplayerProductUrl,
  type UsJpBuildRow,
  type UsJpBuyRow,
  type UsJpEntrySource,
  type UsJpFinish,
  type UsJpHeldBanner,
  type UsJpHeldReason,
  type UsJpLabel,
  type UsJpSeriesGroup,
  type UsJpSort,
} from "./mtg-us-jp-buys";
import { QueryError, useSupabaseQuery } from "./use-query";

// The US to Japan buy list (backend #2769): MTG cards to buy in the US whose
// posted bid at Hareruya or Cardrush clears the bar on the landed cost,
// rebuilt once a day by the build-mtg-us-jp-buys job under the operator's
// fixed rules (backend docs/mtg_us_jp_buys.md). Every money figure is the
// backend's, and so is the US sales tax rate: the page reads it from the build
// row and states no rate of its own.
//
// The newest build row is read first and then that build's rows by id, so a
// build landing mid-read cannot mix two lists. Until migration 000717 is
// applied the tables do not exist: that reads as "no build yet", not as an
// error.
export default function UsJapanBuysView() {
  const { t, language } = useTranslation();
  const [shop, setShop] = useState<string | null>(DEFAULT_US_JP_FILTER.shop);
  const [finish, setFinish] = useState<UsJpFinish>(DEFAULT_US_JP_FILTER.finish);
  const [clearsAloneOnly, setClearsAloneOnly] = useState(DEFAULT_US_JP_FILTER.clearsAloneOnly);
  const [search, setSearch] = useState(DEFAULT_US_JP_FILTER.search);
  const [sort, setSort] = useState<UsJpSort>(DEFAULT_US_JP_FILTER.sort);
  const [showHeld, setShowHeld] = useState(false);
  // The banner the held rows were opened from, by its shop and language key,
  // or null when they were opened from the Held back control.
  const [heldScope, setHeldScope] = useState<string | null>(null);

  const fetchBuys = useCallback(async () => {
    const supabase = createClient();
    const { data: builds, error } = await supabase
      .from("mtg_us_jp_buy_builds")
      .select(US_JP_BUILD_COLS)
      .order("build_id", { ascending: false })
      .limit(1);
    if (error) {
      if (isMissingRelation(error)) return { build: null, rows: [] as UsJpBuyRow[] };
      throw error;
    }
    const build = ((builds ?? []) as unknown as UsJpBuildRow[])[0] ?? null;
    if (!build) return { build: null, rows: [] as UsJpBuyRow[] };
    const rows = await selectAll<UsJpBuyRow>(
      () => supabase.from("mtg_us_jp_buys_v").select(US_JP_BUY_COLS).eq("build_id", build.build_id),
      ["card_id"],
    );
    return { build, rows };
  }, []);
  const { data, error, isLoading, retry } = useSupabaseQuery(["mtg-us-jp-buys"], fetchBuys);

  const build = data?.build ?? null;
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const { listed, held } = useMemo(() => partitionBuys(rows), [rows]);
  const filter = useMemo(() => ({ shop, finish, clearsAloneOnly, search, sort }), [shop, finish, clearsAloneOnly, search, sort]);
  const shown = useMemo(() => filterBuys(listed, filter), [listed, filter]);
  const filteredHeld = useMemo(() => filterBuys(held, filter), [held, filter]);
  const shops = useMemo(() => shopCounts(listed, held), [listed, held]);
  const aloneCount = useMemo(() => listed.filter((r) => r.clears_alone).length, [listed]);
  const parsed = useMemo(() => parseSeries(build?.series), [build]);
  const groups = useMemo(() => seriesGroups(parsed.series), [parsed]);
  const banners = useMemo(() => heldBanners(groups, held), [groups, held]);
  // Opened from a banner, the held section shows exactly the rows that banner
  // counts, in the chosen order and whatever the list's filters are: a count
  // and a control beside it that opened fewer rows, or none, would be a lie.
  // Opened from the Held back control it follows the filters and says how
  // many rows they leave.
  const scopedBanner = useMemo(() => banners.find((b) => b.key === heldScope) ?? null, [banners, heldScope]);
  const shownHeld = useMemo(
    () => (scopedBanner ? filterBuys(heldRowsOf(held, scopedBanner.key), { ...DEFAULT_US_JP_FILTER, sort }) : filteredHeld),
    [scopedBanner, held, sort, filteredHeld],
  );
  const tax = build ? taxPercent(build.us_tax_rate) : null;
  const retention = useMemo(() => impliedRetention(rows), [rows]);
  const narrowed = shown.length !== listed.length;
  const shownTotals = useMemo(() => sumBuys(shown), [shown]);

  const revealHeld = useCallback((bannerKey: string) => {
    setHeldScope(bannerKey);
    setShowHeld(true);
    // After the section has rendered, bring it into view: on a phone it sits
    // below the whole list.
    requestAnimationFrame(() => document.getElementById("us-jp-buys-held")?.scrollIntoView({ block: "start" }));
  }, []);

  return (
    <div className="flex min-w-0 flex-col gap-3 p-4" data-testid="us-jp-buys-view">
      {error && <QueryError error={error} onRetry={retry} />}
      {!error && isLoading && <p className="text-sm text-muted-foreground">{t("usJpBuys.loading")}</p>}
      {!error && !isLoading && data && !build && (
        <p className="text-sm text-muted-foreground" data-testid="us-jp-buys-empty">{t("usJpBuys.empty")}</p>
      )}

      {!error && build && (
        <>
          <Summary build={build} listedRead={listed.length} heldRead={held.length} />

          {banners.map((b) => (
            <HeldBanner key={b.key} banner={b} onShow={revealHeld} />
          ))}

          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("usJpBuys.series")}>
            {groups.map((g) => (
              <SeriesChip key={g.key} group={g} />
            ))}
            {parsed.unreadable > 0 && (
              <Chip warn>{t("usJpBuys.seriesUnreadable", { n: String(parsed.unreadable) })}</Chip>
            )}
            <Chip
              warn={isStaleInput(build.entry_oldest_read, build.built_at)}
              title={isStaleInput(build.entry_oldest_read, build.built_at) ? t("usJpBuys.inputStaleTitle", { hours: String(STALE_INPUT_HOURS) }) : undefined}
            >
              {build.entry_oldest_read
                ? t("usJpBuys.usPricesRead", { date: formatDateTime(build.entry_oldest_read, language) })
                : t("usJpBuys.usPricesNone")}
            </Chip>
            <Chip
              warn={isStaleInput(build.fx_observed_at, build.built_at)}
              title={isStaleInput(build.fx_observed_at, build.built_at) ? t("usJpBuys.inputStaleTitle", { hours: String(STALE_INPUT_HOURS) }) : undefined}
            >
              {t("usJpBuys.fxRead", {
                rate: formatJpyPerUsd(1 / build.fx_jpy_usd),
                date: formatDateTime(build.fx_observed_at, language),
              })}
            </Chip>
            {!build.history_read && (
              <Chip warn title={t("usJpBuys.historyUnavailableTitle")}>{t("usJpBuys.historyUnavailable")}</Chip>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("usJpBuys.shops")}>
            <FilterChip label={t("usJpBuys.allShops")} count={listed.length} active={shop === null} onClick={() => setShop(null)} />
            {shops.map((s) => (
              <FilterChip
                key={s.shop}
                label={sourceLabel(s.shop)}
                count={s.rows}
                active={shop === s.shop}
                onClick={() => setShop(shop === s.shop ? null : s.shop)}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("usJpBuys.searchPlaceholder")}
              aria-label={t("usJpBuys.searchPlaceholder")}
              className="h-11 w-full sm:h-8 sm:w-56"
            />
            <select
              value={finish}
              onChange={(e) => setFinish(e.target.value as UsJpFinish)}
              aria-label={t("usJpBuys.finish")}
              className="h-11 rounded-md border bg-transparent px-2 text-sm sm:h-8"
            >
              <option value="all">{t("usJpBuys.finishAll")}</option>
              <option value="nonfoil">{t("foil.nonFoil")}</option>
              <option value="foil">{t("foil.foil")}</option>
            </select>
            <Button
              variant={clearsAloneOnly ? "default" : "outline"}
              className="h-11 sm:h-8"
              onClick={() => setClearsAloneOnly((v) => !v)}
              aria-pressed={clearsAloneOnly}
              title={t("usJpBuys.aloneOnlyHint")}
            >
              {t("usJpBuys.aloneOnly", { n: String(aloneCount) })}
            </Button>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as UsJpSort)}
              aria-label={t("usJpBuys.sort")}
              className="h-11 rounded-md border bg-transparent px-2 text-sm sm:h-8"
            >
              <option value="spread">{t("usJpBuys.sortSpread")}</option>
              <option value="multiple">{t("usJpBuys.sortMultiple")}</option>
              <option value="trip">{t("usJpBuys.sortTrip")}</option>
              <option value="newest">{t("usJpBuys.sortNewest")}</option>
              <option value="held">{t("usJpBuys.sortHeld")}</option>
            </select>
            <span className="text-xs text-muted-foreground" aria-live="polite" data-testid="us-jp-buys-showing">
              {t("usJpBuys.showing", { n: String(shown.length), total: String(listed.length) })}
            </span>
          </div>

          {narrowed && shown.length > 0 && (
            <p className="text-xs text-muted-foreground" data-testid="us-jp-buys-shown-totals">
              {t("usJpBuys.shownTotals", {
                landed: formatUsdWhole(shownTotals.landedUsd),
                posted: formatUsdWhole(shownTotals.postedUsd),
                spread: formatUsdSigned(shownTotals.spreadUsd, true),
                today: formatUsdSigned(shownTotals.expectedTodayUsd, true),
                trip: formatUsdSigned(shownTotals.expectedTripUsd, true),
              })}
            </p>
          )}

          <BuyTable
            rows={shown}
            tax={tax}
            retention={retention}
            testId="us-jp-buys-table"
            emptyText={t(listed.length === 0 ? "usJpBuys.noRows" : "usJpBuys.noMatch")}
          />

          {held.length > 0 && (
            <section id="us-jp-buys-held" className="flex scroll-mt-4 flex-col gap-3" data-testid="us-jp-buys-held">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant={showHeld ? "default" : "outline"}
                  className="h-11 sm:h-8"
                  onClick={() => {
                    setShowHeld((v) => !v);
                    setHeldScope(null);
                  }}
                  aria-expanded={showHeld}
                  aria-controls="us-jp-buys-held-rows"
                >
                  {t("usJpBuys.heldToggle", { n: String(held.length) })}
                </Button>
                <span className="min-w-0 text-xs text-muted-foreground">{t("usJpBuys.heldHint")}</span>
              </div>
              {showHeld && (
                <div id="us-jp-buys-held-rows" className="flex flex-col gap-4">
                  {scopedBanner ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 text-xs text-muted-foreground" data-testid="us-jp-buys-held-scope">
                        {t("usJpBuys.heldScope", {
                          series: seriesName(scopedBanner.shop, scopedBanner.language, t),
                          n: String(shownHeld.length),
                        })}
                      </span>
                      <Button variant="outline" className="h-11 sm:h-8" onClick={() => setHeldScope(null)}>
                        {t("usJpBuys.heldScopeClear")}
                      </Button>
                    </div>
                  ) : (
                    shownHeld.length !== held.length && (
                      <p className="text-xs text-muted-foreground" data-testid="us-jp-buys-held-filtered">
                        {t("usJpBuys.heldFiltered", { n: String(shownHeld.length), total: String(held.length) })}
                      </p>
                    )
                  )}
                  {heldGroups(shownHeld).map((g) => (
                    <div key={g.reason} className="flex flex-col gap-1.5" data-testid="us-jp-buys-held-group" data-reason={g.reason}>
                      <h3 className="text-sm font-medium">
                        {heldReasonTitle(g.reason, t)}
                        <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">{g.rows.length}</span>
                      </h3>
                      {isKnownHeldReason(g.reason) && (
                        <p className="text-xs text-muted-foreground">{t(HELD_REASON_HINT[g.reason], { hours: String(STALE_BID_HOURS) })}</p>
                      )}
                      <BuyTable rows={g.rows} tax={tax} retention={retention} testId="us-jp-buys-held-table" emptyText="" />
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          <p className="text-xs text-muted-foreground" data-testid="us-jp-buys-rules-note">
            {tax != null ? t("usJpBuys.rulesNote", { tax }) : t("usJpBuys.rulesNoteNoTax")}
          </p>
        </>
      )}
    </div>
  );
}

type Translate = ReturnType<typeof useTranslation>["t"];

const HELD_REASON_TITLE: Record<UsJpHeldReason, TranslationKey> = {
  bid_stale: "usJpBuys.heldStale",
  bid_over_3x: "usJpBuys.heldOver3x",
  bid_over_own_ask: "usJpBuys.heldOverOwnAsk",
  big_card: "usJpBuys.heldBigCard",
};

const HELD_REASON_HINT: Record<UsJpHeldReason, TranslationKey> = {
  bid_stale: "usJpBuys.heldStaleHint",
  bid_over_3x: "usJpBuys.heldOver3xHint",
  bid_over_own_ask: "usJpBuys.heldOverOwnAskHint",
  big_card: "usJpBuys.heldBigCardHint",
};

function heldReasonTitle(reason: string, t: Translate): string {
  return isKnownHeldReason(reason) ? t(HELD_REASON_TITLE[reason]) : t("usJpBuys.heldOther", { reason });
}

function Summary({ build, listedRead, heldRead }: { build: UsJpBuildRow; listedRead: number; heldRead: number }) {
  const { t, language } = useTranslation();
  const stale = isStaleBuild(build.built_at);
  const candidates = countOf(build.counts, "candidates_read");
  const mismatch = listedRead !== build.lines || heldRead !== build.held;
  return (
    <div className="flex flex-col gap-2" data-testid="us-jp-buys-summary">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label={t("usJpBuys.statRows")} value={build.lines.toLocaleString(language)} note={t("usJpBuys.statAlone", { n: build.lines_alone.toLocaleString(language) })} />
        <Stat label={t("usJpBuys.statLanded")} value={formatUsdWhole(build.landed_usd)} />
        <Stat label={t("usJpBuys.statPosted")} value={formatUsdWhole(build.posted_usd)} />
        <Stat label={t("usJpBuys.statSpread")} value={formatUsdSigned(build.posted_usd - build.landed_usd, true)} />
        <Stat label={t("usJpBuys.statToday")} value={formatUsdSigned(build.expected_today_usd, true)} />
        <Stat label={t("usJpBuys.statTrip")} value={formatUsdSigned(build.expected_trip_usd, true)} />
      </dl>
      <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span className={cn(stale && "text-amber-600 dark:text-amber-400")} data-testid="us-jp-buys-built">
          {t("usJpBuys.built", { date: formatDateTime(build.built_at, language) })}
          {stale && ` - ${t("usJpBuys.buildStale", { hours: String(STALE_BUILD_HOURS) })}`}
        </span>
        <span data-testid="us-jp-buys-rules">{t("usJpBuys.rules", { version: build.rules_version })}</span>
        {candidates != null && <span>{t("usJpBuys.candidates", { n: candidates.toLocaleString(language) })}</span>}
      </p>
      {mismatch && (
        <p role="alert" className="text-xs text-amber-600 dark:text-amber-400" data-testid="us-jp-buys-mismatch">
          {t("usJpBuys.headerMismatch", {
            lines: String(build.lines),
            held: String(build.held),
            listed: String(listedRead),
            heldRead: String(heldRead),
          })}
        </p>
      )}
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-base font-medium tabular-nums">{value}</dd>
      {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
}

function Chip({ children, warn = false, title }: { children: ReactNode; warn?: boolean; title?: string }) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 rounded-md border px-2 py-1 text-xs text-muted-foreground",
        warn && "border-amber-500/60 text-amber-600 dark:text-amber-400",
      )}
    >
      {children}
    </span>
  );
}

function seriesName(shop: string, language: string, t: Translate): string {
  return `${sourceLabel(shop)} ${mtgLanguageLabel(language, t)?.name ?? language}`;
}

// One shop and language: when its bids were read, and per finish how many
// bids the build read with the change against the previous build.
function SeriesChip({ group }: { group: UsJpSeriesGroup }) {
  const { t, language } = useTranslation();
  return (
    <span
      data-testid="us-jp-buys-series"
      title={group.stale && group.ageHours != null ? t("usJpBuys.seriesStaleTitle", { hours: String(Math.round(group.ageHours)) }) : undefined}
      className={cn(
        "inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 rounded-md border px-2 py-1 text-xs text-muted-foreground",
        group.stale && "border-amber-500/60",
      )}
    >
      <span className="font-medium text-foreground">{seriesName(group.shop, group.language, t)}</span>
      <span className={cn(group.stale && "text-amber-600 dark:text-amber-400")}>
        {group.readAt ? t("usJpBuys.read", { date: formatDateTime(group.readAt, language) }) : t("usJpBuys.readUnknown")}
      </span>
      {group.finishes.map((s) => {
        const change = seriesChange(s);
        return (
          <span key={String(s.foil)} className="tabular-nums" title={change != null ? t("usJpBuys.seriesChangeTitle") : undefined}>
            {t(s.foil ? "usJpBuys.seriesFoil" : "usJpBuys.seriesNonFoil", { n: s.bids.toLocaleString(language) })}
            {change != null && ` (${formatSignedCount(change, language)})`}
          </span>
        );
      })}
      {!group.stale && group.staleBids > 0 && (
        <span
          className="text-amber-600 dark:text-amber-400"
          title={t("usJpBuys.seriesPartStaleTitle", { hours: String(STALE_BID_HOURS) })}
          data-testid="us-jp-buys-series-part-stale"
        >
          {t("usJpBuys.seriesPartStale", { n: group.staleBids.toLocaleString(language), hours: String(STALE_BID_HOURS) })}
        </span>
      )}
      {group.stale && <span className="size-1.5 rounded-full bg-amber-500" aria-hidden="true" />}
    </span>
  );
}

// One shop and language the list is missing rows from: its bids were stale at
// the build, a guard held rows back, or both. Held rows are outside the table,
// so this is what says they exist; the control opens exactly the rows it
// counts. Stale bids are amber. Guard-held rows are an everyday state and stay
// quiet.
//
// Two stale states are worded apart. A series the build marked stale was last
// read that long ago as a whole. A series read in time whose last pass wrote
// only part of it has some old bids: the banner then says so, with the oldest
// of them, and never gives that age as the series' read time (its chip shows
// the real, fresh one).
function HeldBanner({ banner, onShow }: { banner: UsJpHeldBanner; onShow: (bannerKey: string) => void }) {
  const { t } = useTranslation();
  const name = seriesName(banner.shop, banner.language, t);
  const n = String(banner.staleRows);
  const sentences: string[] = [];
  if (banner.stale && banner.seriesStale) {
    sentences.push(
      banner.ageHours != null
        ? t("usJpBuys.staleBanner", { series: name, hours: String(Math.round(banner.ageHours)), n })
        : t("usJpBuys.staleBannerNoAge", { series: name, n }),
    );
  } else if (banner.stale) {
    const hours = String(STALE_BID_HOURS);
    sentences.push(
      banner.ageHours != null
        ? t("usJpBuys.partStaleBanner", { series: name, hours, oldest: String(Math.round(banner.ageHours)), n })
        : t("usJpBuys.partStaleBannerNoAge", { series: name, hours, n }),
    );
  }
  if (banner.guardRows > 0) {
    sentences.push(
      banner.stale
        ? t("usJpBuys.guardBannerAlso", { n: String(banner.guardRows) })
        : t("usJpBuys.guardBanner", { series: name, n: String(banner.guardRows) }),
    );
  }
  return (
    <div
      role="status"
      data-testid="us-jp-buys-held-banner"
      data-stale={banner.stale ? "true" : "false"}
      data-series-stale={banner.seriesStale ? "true" : "false"}
      className={cn(
        "flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm",
        banner.stale ? "border-amber-500/60 bg-amber-500/5" : "text-muted-foreground",
      )}
    >
      <span className="min-w-0 flex-1">{sentences.join(" ")}</span>
      {banner.staleRows + banner.guardRows > 0 && (
        <Button variant="outline" className="h-11 shrink-0 sm:h-8" onClick={() => onShow(banner.key)}>{t("usJpBuys.heldShow")}</Button>
      )}
    </div>
  );
}

function FilterChip({ label, count, active, onClick }: { label: string; count: number; active: boolean; onClick: () => void }) {
  return (
    <Button
      variant={active ? "default" : "outline"}
      className="h-11 gap-1.5 px-2.5 text-xs sm:h-7"
      aria-pressed={active}
      onClick={onClick}
    >
      {label}
      <span className={cn("tabular-nums", !active && "text-muted-foreground")}>{count}</span>
    </Button>
  );
}

// Below `lg` every row is a block: the card across the top, then the exit bid
// beside the cost and spread, with the US entry between them from `md`. From
// `lg` the same markup is a four-column table. One DOM, so nothing is drawn
// twice and nothing scrolls sideways on a phone.
function BuyTable({
  rows,
  tax,
  retention,
  testId,
  emptyText,
}: {
  rows: UsJpBuyRow[];
  // The build's US sales tax as a percent, or null when it added none.
  tax: string | null;
  retention: number | null;
  testId: string;
  emptyText: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="rounded-md border">
      <Table className="block lg:table lg:table-fixed" data-testid={testId}>
        <TableHeader className="hidden lg:table-header-group">
          <TableRow>
            <TableHead className="w-[26%]">{t("usJpBuys.colCard")}</TableHead>
            <TableHead className="w-[24%]">{t("usJpBuys.colExit")}</TableHead>
            <TableHead className="w-[30%]">{t("usJpBuys.colEntry")}</TableHead>
            <TableHead className="w-[20%] text-right">{t("usJpBuys.colCost")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="block lg:table-row-group">
          {rows.map((r) => (
            <BuyRow key={r.card_id} row={r} tax={tax} retention={retention} />
          ))}
          {rows.length === 0 && (
            <TableRow className="block lg:table-row">
              <TableCell colSpan={4} className="block whitespace-normal text-muted-foreground lg:table-cell">{emptyText}</TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

const LABEL_TEXT: Record<UsJpLabel, TranslationKey> = {
  needs_basket: "usJpBuys.labelNeedsBasket",
  cardrush_foil: "usJpBuys.labelCardrushFoil",
  cardrush_cut_loses: "usJpBuys.labelCardrushCutLoses",
  thin_cushion: "usJpBuys.labelThinCushion",
  wide_cushion: "usJpBuys.labelWideCushion",
  new_bid: "usJpBuys.labelNewBid",
  bid_cut: "usJpBuys.labelBidCut",
  no_recent_sale: "usJpBuys.labelNoRecentSale",
};

const LABEL_HINT: Record<UsJpLabel, TranslationKey> = {
  needs_basket: "usJpBuys.labelNeedsBasketHint",
  cardrush_foil: "usJpBuys.labelCardrushFoilHint",
  cardrush_cut_loses: "usJpBuys.labelCardrushCutLosesHint",
  thin_cushion: "usJpBuys.labelThinCushionHint",
  wide_cushion: "usJpBuys.labelWideCushionHint",
  new_bid: "usJpBuys.labelNewBidHint",
  bid_cut: "usJpBuys.labelBidCutHint",
  no_recent_sale: "usJpBuys.labelNoRecentSaleHint",
};

// Labels that ask for a second look before buying draw in amber.
const CAUTION_LABELS: ReadonlySet<UsJpLabel> = new Set(["cardrush_foil", "cardrush_cut_loses", "thin_cushion", "bid_cut", "no_recent_sale"]);

const ENTRY_SOURCE_TEXT: Record<UsJpEntrySource, TranslationKey> = {
  sold_median: "usJpBuys.entrySoldMedian",
  lowest_listing: "usJpBuys.entryLowestListing",
  median_listing: "usJpBuys.entryMedianListing",
};

function entrySourceText(row: UsJpBuyRow, t: Translate): string {
  const key = ENTRY_SOURCE_TEXT[row.entry_source as UsJpEntrySource];
  return key ? t(key, { days: String(row.sold_window_days ?? "") }) : row.entry_source;
}

function agoText(days: number, t: Translate): string {
  if (days === 0) return t("usJpBuys.agoToday");
  return t(days === 1 ? "usJpBuys.agoOne" : "usJpBuys.agoDays", { n: String(days) });
}

// When something was read and how long before the build that was: the one
// wording for the exit bid, the other shop's bid and the US entry of a row.
// Without a readable age it is the read time alone.
function readText(readAt: string, ageHours: number | null, language: string, t: Translate): string {
  const date = formatDateTime(readAt, language);
  return ageHours != null ? t("usJpBuys.readBefore", { date, hours: String(Math.round(ageHours)) }) : t("usJpBuys.read", { date });
}

function signTone(n: number): string {
  if (n > 0) return "text-emerald-600 dark:text-emerald-400";
  return n < 0 ? "text-destructive" : "";
}

const BADGE = "h-auto px-1.5 py-px text-[10px]";
const AMBER = "text-amber-600 dark:text-amber-400";
const MUTED_LINE = "block text-xs text-muted-foreground";

// A line of short facts that wraps between facts, never inside one.
function Facts({ facts }: { facts: (string | null | false)[] }) {
  const shown = facts.filter((f): f is string => !!f);
  if (shown.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
      {shown.map((f) => (
        <span key={f}>{f}</span>
      ))}
    </span>
  );
}

function BuyRow({ row, tax, retention }: { row: UsJpBuyRow; tax: string | null; retention: number | null }) {
  const { t, language } = useTranslation();
  const bidUrl = safeListingUrl(row.bid_listing_url);
  const productUrl = tcgplayerProductUrl(row.tcgplayer_product_id);
  const number = displayCardNumber(row.card_number);
  const words = variantWords(row);
  const heldFor = bidHeld(row);
  const change = bidChange(row);
  // The read time is set against the build on every row, held rows included:
  // a big card can be held on a bid past the stale line and nothing else on
  // the row says so.
  const bidAge = bidAgeHours(row);
  const bidOld = isStaleBid(row);
  // The other shop's bid is evidence beside the exit bid, so its age is set
  // against the build the same way.
  const otherAge = ageAtBuild(row.other_bid_observed_at, row.built_at);
  const otherOld = isStaleOtherBid(row);
  const entryAge = entryAgeHours(row);
  const entryStale = isStaleInput(row.entry_observed_at, row.built_at);
  const source = entrySourceText(row, t);
  const share = percentOf(row.paid_share);
  // A big card is weighed on its margin, in dollars and as a share of cost.
  const marginPct = (usd: number) =>
    row.held_reason === "big_card" && row.landed_usd > 0 ? ` (${percentOf(usd / row.landed_usd)}%)` : "";
  const cell = "block whitespace-normal align-top lg:table-cell";

  return (
    <TableRow className="grid grid-cols-2 md:grid-cols-3 lg:table-row" data-testid="us-jp-buys-row">
      <TableCell className={cn(cell, "col-span-2 min-w-0 break-words md:col-span-3")}>
        <div className="flex flex-wrap items-center gap-1">
          <span className="min-w-0 font-medium">{row.name}</span>
          <MtgPrintingBadges card={row} />
          {isNewBuy(row) && (
            <Badge className={cn(BADGE, "bg-emerald-600 text-white")} title={t("usJpBuys.newHint")} data-testid="us-jp-buys-new">{t("usJpBuys.new")}</Badge>
          )}
        </div>
        <span className={MUTED_LINE}>
          {row.set_code}
          {number && ` #${number}`}
          {words.length > 0 && ` · ${words.join(" · ")}`}
        </span>
        <div className="mt-1 flex flex-wrap gap-1">
          {row.clears_alone && (
            <Badge variant="outline" className={cn(BADGE, "border-emerald-600/50 text-emerald-600 dark:text-emerald-400")} title={t("usJpBuys.clearsAloneHint")} data-testid="us-jp-buys-clears-alone">
              {t("usJpBuys.clearsAlone")}
            </Badge>
          )}
          {(row.labels ?? []).map((label) => {
            const known = isKnownLabel(label);
            return (
              <Badge
                key={label}
                variant="outline"
                className={cn(BADGE, known && CAUTION_LABELS.has(label) && ["border-amber-500/50", AMBER])}
                title={known ? t(LABEL_HINT[label]) : undefined}
                data-testid="us-jp-buys-label"
              >
                {known ? t(LABEL_TEXT[label]) : label}
              </Badge>
            );
          })}
        </div>
      </TableCell>

      <TableCell className={cn(cell, "min-w-0")}>
        {bidUrl ? (
          <a href={bidUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
            {sourceLabel(row.exit_shop)}
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        ) : (
          sourceLabel(row.exit_shop)
        )}
        <span className="block tabular-nums">
          <span className="font-medium">{formatJpy(row.bid_jpy)}</span>
          <span className="ml-1.5 text-xs text-muted-foreground">{formatUsd(row.bid_usd)}</span>
        </span>
        {heldFor && (
          <span className={MUTED_LINE} title={heldFor.minimum ? t("usJpBuys.heldMinTitle") : undefined} data-testid="us-jp-buys-bid-held">
            {heldFor.minimum
              ? t("usJpBuys.bidHeldMin", { n: String(heldFor.days) })
              : heldFor.days === 0
                ? t("usJpBuys.bidHeldToday")
                : t(heldFor.days === 1 ? "usJpBuys.bidHeldOne" : "usJpBuys.bidHeld", { n: String(heldFor.days) })}
          </span>
        )}
        {change && (
          <span className={cn(MUTED_LINE, change.kind === "cut" && AMBER)} data-testid="us-jp-buys-bid-change">
            {change.kind === "posted"
              ? t("usJpBuys.changePosted", { when: agoText(change.days, t) })
              : t(change.kind === "cut" ? "usJpBuys.changeCut" : "usJpBuys.changeRaised", {
                  price: formatJpy(change.prevJpy ?? 0),
                  when: agoText(change.days, t),
                })}
          </span>
        )}
        <span
          className={cn(MUTED_LINE, bidOld && AMBER)}
          title={bidOld ? t("usJpBuys.bidStaleTitle", { hours: String(STALE_BID_HOURS) }) : undefined}
          data-testid="us-jp-buys-bid-read"
          data-stale={bidOld ? "true" : "false"}
        >
          {readText(row.bid_observed_at, bidAge, language, t)}
        </span>
        <span
          className={cn(MUTED_LINE, otherOld && AMBER)}
          title={row.other_bid_observed_at ? readText(row.other_bid_observed_at, otherAge, language, t) : undefined}
          data-testid="us-jp-buys-other-bid"
          data-stale={otherOld ? "true" : "false"}
        >
          {row.other_shop && row.other_bid_jpy != null
            ? otherOld && otherAge != null
              ? t("usJpBuys.otherBidOld", {
                  shop: sourceLabel(row.other_shop),
                  price: formatJpy(row.other_bid_jpy),
                  hours: String(Math.round(otherAge)),
                })
              : t("usJpBuys.otherBid", { shop: sourceLabel(row.other_shop), price: formatJpy(row.other_bid_jpy) })
            : t("usJpBuys.otherNone")}
        </span>
      </TableCell>

      <TableCell className={cn(cell, "hidden min-w-0 tabular-nums md:block")} data-testid="us-jp-buys-entry">
        <span className="block">
          <span className="font-medium">{formatUsd(row.entry_usd)}</span>
          <span className="ml-1.5 text-xs text-muted-foreground">{source}</span>
        </span>
        <Facts
          facts={[
            row.entry_source !== "sold_median" && row.sold_median_usd != null
              ? t("usJpBuys.soldMedian", { price: formatUsd(row.sold_median_usd), days: String(row.sold_window_days ?? "") })
              : null,
            row.latest_sold_usd != null ? t("usJpBuys.latestSold", { price: formatUsd(row.latest_sold_usd) }) : null,
            row.last_sale ? t("usJpBuys.lastSale", { date: formatDate(row.last_sale, language) }) : null,
          ]}
        />
        <Facts
          facts={[
            t("usJpBuys.lowestListing", { price: formatUsd(row.lowest_listing_usd) }),
            row.lowest_shipped_usd != null ? t("usJpBuys.lowestShipped", { price: formatUsd(row.lowest_shipped_usd) }) : null,
            row.median_listing_usd != null ? t("usJpBuys.medianListing", { price: formatUsd(row.median_listing_usd) }) : null,
          ]}
        />
        <Facts
          facts={[
            t("usJpBuys.sales60d", { n: String(row.sales_60d) }),
            t("usJpBuys.copies", { copies: String(row.copies_listed), listings: String(row.listing_count) }),
          ]}
        />
        <span
          className={cn(MUTED_LINE, entryStale && AMBER)}
          title={entryStale ? t("usJpBuys.inputStaleTitle", { hours: String(STALE_INPUT_HOURS) }) : undefined}
          data-testid="us-jp-buys-entry-read"
          data-stale={entryStale ? "true" : "false"}
        >
          {readText(row.entry_observed_at, entryAge, language, t)}
        </span>
        {productUrl && (
          <a href={productUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs hover:underline">
            {sourceLabel("tcgplayer")}
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        )}
      </TableCell>

      <TableCell className={cn(cell, "min-w-0 text-right tabular-nums")}>
        <span className="block" data-testid="us-jp-buys-spread">
          <span className="text-xs text-muted-foreground">{t("usJpBuys.spread")} </span>
          <span className={cn("font-medium", signTone(row.spread_usd))}>{formatUsdSigned(row.spread_usd)}</span>
        </span>
        <span className="flex flex-wrap justify-end gap-x-2 text-xs text-muted-foreground" title={t("usJpBuys.cushionTitle")}>
          <span>{t("usJpBuys.multiple", { n: row.multiple.toFixed(2) })}</span>
          <span>{t("usJpBuys.cushion", { pct: formatStoredPercent(row.cushion_pct) })}</span>
        </span>
        <span className={cn(MUTED_LINE, "md:hidden")} data-testid="us-jp-buys-entry-short">
          {t("usJpBuys.entryShort", { price: formatUsd(row.entry_usd), source })}
        </span>
        <span
          className={MUTED_LINE}
          title={tax != null ? t("usJpBuys.landedTitle", { tax }) : t("usJpBuys.landedTitleNoTax")}
          data-testid="us-jp-buys-landed"
        >
          {t("usJpBuys.landed", { price: formatUsd(row.landed_usd) })}
        </span>
        <span
          className={MUTED_LINE}
          title={tax != null ? t("usJpBuys.landedAloneTitle", { tax }) : t("usJpBuys.landedAloneTitleNoTax")}
          data-testid="us-jp-buys-landed-alone"
        >
          {row.landed_alone_usd != null
            ? t("usJpBuys.landedAlone", { price: formatUsd(row.landed_alone_usd) })
            : t("usJpBuys.landedAloneNone")}
        </span>
        <span className={MUTED_LINE} title={t("usJpBuys.todayTitle", { share })} data-testid="us-jp-buys-today">
          {t("usJpBuys.today", { share })}{" "}
          <span className={signTone(row.expected_today_usd)}>{formatUsdSigned(row.expected_today_usd)}{marginPct(row.expected_today_usd)}</span>
        </span>
        <span
          className={MUTED_LINE}
          title={retention != null ? t("usJpBuys.tripTitle", { retention: percentOf(retention), share }) : t("usJpBuys.tripTitleNoRetention", { share })}
          data-testid="us-jp-buys-trip"
        >
          {t("usJpBuys.trip")}{" "}
          <span className={signTone(row.expected_trip_usd)}>{formatUsdSigned(row.expected_trip_usd)}{marginPct(row.expected_trip_usd)}</span>
        </span>
      </TableCell>
    </TableRow>
  );
}
