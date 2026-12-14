"use client";

import { useCallback, useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/lib/dates";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { formatJpy, formatUsd, formatUsdWhole } from "@/lib/money";
import { sourceLabel } from "@/lib/source-labels";
import { createClient } from "@/lib/supabase/client";
import { selectAll } from "@/lib/supabase/select-all";
import { cn } from "@/lib/utils";
import { MtgPrintingBadges } from "./MtgPrintingBadges";
import {
  JP_DEAL_BUILD_COLS,
  JP_DEAL_COLS,
  filterDeals,
  isNewDeal,
  isStaleBuild,
  isStaleRead,
  safeListingUrl,
  shopSummaries,
  variantWords,
  type JpDealAnchorSource,
  type JpDealBuildRow,
  type JpDealRow,
  type JpDealSort,
} from "./mtg-jp-deals";
import { QueryError, useSupabaseQuery } from "./use-query";

// The Japan shop deals list (backend #3200): Near Mint asks at the twelve
// Japanese MTG shops we read that clear a US exit, rebuilt twice a day by the
// build-mtg-jp-deals job under the rules the operator bought from on Trip 6
// (backend docs/mtg_jp_shop_deals.md). Every number is the backend's.
//
// The newest build row is read first and then that build's lines by id, so a
// build landing mid-read cannot mix two lists.
export default function JapanShopDealsView() {
  const { t, language } = useTranslation();
  const [shop, setShop] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [newOnly, setNewOnly] = useState(false);
  const [sort, setSort] = useState<JpDealSort>("profit");

  const fetchDeals = useCallback(async () => {
    const supabase = createClient();
    const { data: builds, error } = await supabase
      .from("mtg_jp_shop_deal_builds")
      .select(JP_DEAL_BUILD_COLS)
      .order("build_id", { ascending: false })
      .limit(1);
    if (error) throw error;
    const build = ((builds ?? []) as unknown as JpDealBuildRow[])[0] ?? null;
    if (!build) return { build: null, rows: [] as JpDealRow[] };
    const rows = await selectAll<JpDealRow>(
      () => supabase.from("mtg_jp_shop_deals_v").select(JP_DEAL_COLS).eq("build_id", build.build_id),
      ["card_id", "location_id", "condition_id"],
    );
    return { build, rows };
  }, []);
  const { data, error, isLoading, retry } = useSupabaseQuery(["mtg-jp-deals"], fetchDeals);

  const build = data?.build ?? null;
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const shops = useMemo(() => shopSummaries(rows, build), [rows, build]);
  const shown = useMemo(() => filterDeals(rows, { shop, search, newOnly, sort }), [rows, shop, search, newOnly, sort]);
  const newCount = useMemo(() => rows.filter(isNewDeal).length, [rows]);

  return (
    <div className="flex min-w-0 flex-col gap-3 p-4" data-testid="jp-deals-view">
      {error && <QueryError error={error} onRetry={retry} />}
      {!error && isLoading && <p className="text-sm text-muted-foreground">{t("jpDeals.loading")}</p>}
      {!error && !isLoading && data && !build && (
        <p className="text-sm text-muted-foreground" data-testid="jp-deals-empty">{t("jpDeals.empty")}</p>
      )}

      {!error && build && (
        <>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm" data-testid="jp-deals-summary">
            <span className="font-medium">
              {t("jpDeals.summary", {
                lines: build.lines.toLocaleString(language),
                copies: build.copies.toLocaleString(language),
                cost: formatJpy(build.cost_jpy),
                profit: formatUsdWhole(build.profit_usd),
              })}
            </span>
            {(build.counts?.rechecked_out ?? 0) > 0 && (
              <span className="text-xs text-muted-foreground" title={t("jpDeals.recheckedOutHint")}>
                {t("jpDeals.recheckedOut", { n: String(build.counts.rechecked_out) })}
              </span>
            )}
            <span className={cn("text-xs text-muted-foreground", isStaleBuild(build.built_at) && "text-amber-600 dark:text-amber-400")}>
              {t("jpDeals.built", { date: formatDateTime(build.built_at, language) })}
              {isStaleBuild(build.built_at) && ` - ${t("jpDeals.buildStale")}`}
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("jpDeals.shops")}>
            <ShopChip label={t("jpDeals.allShops")} count={rows.length} active={shop === null} onClick={() => setShop(null)} />
            {shops.map((s) => (
              <ShopChip
                key={s.shop}
                label={sourceLabel(s.shop)}
                count={s.lines}
                active={shop === s.shop}
                stale={s.stale}
                title={s.oldestRead ? t(s.stale ? "jpDeals.shopStaleTitle" : "jpDeals.shopReadTitle", { date: formatDateTime(s.oldestRead, language) }) : undefined}
                onClick={() => setShop(shop === s.shop ? null : s.shop)}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("jpDeals.searchPlaceholder")}
              aria-label={t("jpDeals.searchPlaceholder")}
              className="h-11 w-full sm:h-8 sm:w-56"
            />
            <Button
              variant={newOnly ? "default" : "outline"}
              className="h-11 sm:h-8"
              onClick={() => setNewOnly((v) => !v)}
              aria-pressed={newOnly}
              title={t("jpDeals.newOnlyHint")}
            >
              {t("jpDeals.newOnly", { n: String(newCount) })}
            </Button>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as JpDealSort)}
              aria-label={t("jpDeals.sort")}
              className="h-11 rounded-md border bg-transparent px-2 text-sm sm:h-8"
            >
              <option value="profit">{t("jpDeals.sortProfit")}</option>
              <option value="total">{t("jpDeals.sortTotal")}</option>
              <option value="newest">{t("jpDeals.sortNewest")}</option>
              <option value="ask">{t("jpDeals.sortAsk")}</option>
            </select>
            <span className="text-xs text-muted-foreground" aria-live="polite">
              {t("jpDeals.showing", { n: String(shown.length), total: String(rows.length) })}
            </span>
          </div>

          <div className="overflow-x-auto rounded-md border">
            <Table data-testid="jp-deals-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("jpDeals.colCard")}</TableHead>
                  <TableHead>{t("jpDeals.colShop")}</TableHead>
                  <TableHead className="text-right">{t("jpDeals.colAsk")}</TableHead>
                  <TableHead className="text-right">{t("jpDeals.colProfit")}</TableHead>
                  <TableHead className="hidden text-right md:table-cell">{t("jpDeals.colAnchor")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((r) => (
                  <DealRow key={`${r.card_id}:${r.location_id}:${r.condition_id}`} row={r} stale={isStaleRead(r.ask_observed_at, r.built_at)} />
                ))}
                {shown.length === 0 && (
                  <TableRow><TableCell colSpan={5} className="text-muted-foreground">{t("jpDeals.noMatch")}</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground">{t("jpDeals.rulesNote")}</p>
        </>
      )}
    </div>
  );
}

function ShopChip({
  label,
  count,
  active,
  stale = false,
  title,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  stale?: boolean;
  title?: string;
  onClick: () => void;
}) {
  return (
    <Button
      variant={active ? "default" : "outline"}
      className={cn("h-11 gap-1.5 px-2.5 text-xs sm:h-7", !active && stale && "border-amber-500/60")}
      aria-pressed={active}
      title={title}
      onClick={onClick}
    >
      {label}
      <span className={cn("tabular-nums", !active && "text-muted-foreground")}>{count}</span>
      {stale && <span className="size-1.5 rounded-full bg-amber-500" aria-hidden="true" />}
    </Button>
  );
}

const ANCHOR_LABEL: Record<JpDealAnchorSource, TranslationKey> = {
  tcgplayer_sold: "jpDeals.anchorTcgplayer",
  tcgplayer_sold_exclusive: "jpDeals.anchorTcgplayerExclusive",
  ebay_sold_130point: "jpDeals.anchorEbay",
  manapool_sold: "jpDeals.anchorManapool",
};

function DealRow({ row, stale }: { row: JpDealRow; stale: boolean }) {
  const { t, language } = useTranslation();
  const url = safeListingUrl(row.listing_url);
  const words = variantWords(row);
  const anchorText = t(ANCHOR_LABEL[row.anchor_source], { days: String(row.anchor_window_days ?? "") });
  const sales = row.sales_60d != null ? t("jpDeals.sales60d", { n: String(row.sales_60d) }) : null;
  const copiesTitle = t(row.available_quantity != null ? "jpDeals.copiesTitleStock" : "jpDeals.copiesTitle", {
    cap: String(row.copy_cap),
    stock: String(row.available_quantity ?? ""),
  });
  return (
    <TableRow data-testid="jp-deals-row">
      <TableCell className="min-w-0 whitespace-normal break-words align-top">
        <div className="flex flex-wrap items-center gap-1">
          <span className="font-medium">{row.name}</span>
          <MtgPrintingBadges card={row} />
          {isNewDeal(row) && (
            <Badge className="h-auto bg-emerald-600 px-1.5 py-px text-[10px] text-white" data-testid="jp-deals-new">{t("jpDeals.new")}</Badge>
          )}
          {row.japan_exclusive && (
            <Badge variant="outline" className="h-auto px-1.5 py-px text-[10px]" title={t("jpDeals.exclusiveHint")}>{t("jpDeals.exclusive")}</Badge>
          )}
        </div>
        <span className="block text-xs text-muted-foreground">
          {row.set_code} #{row.card_number}
          {words.length > 0 && ` · ${words.join(" · ")}`}
        </span>
      </TableCell>
      <TableCell className="align-top">
        {url ? (
          <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
            {sourceLabel(row.shop)}
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        ) : (
          sourceLabel(row.shop)
        )}
        <span
          className={cn("block text-xs text-muted-foreground", stale && "text-amber-600 dark:text-amber-400")}
          title={stale ? t("jpDeals.readStaleTitle") : undefined}
        >
          {row.condition_code} ·{" "}
          {t(row.rechecked_at ? "jpDeals.rechecked" : "jpDeals.read", { date: formatDateTime(row.ask_observed_at, language) })}
        </span>
      </TableCell>
      <TableCell className="text-right align-top tabular-nums">
        {formatJpy(row.price_jpy)}
        <span className="block text-xs text-muted-foreground">{formatUsd(row.ask_usd)}</span>
      </TableCell>
      <TableCell className="text-right align-top tabular-nums" title={`${anchorText}: ${formatUsd(row.anchor_usd)}`}>
        <span className="font-medium text-emerald-600 dark:text-emerald-400">+{formatUsd(row.profit_usd)}</span>
        <span className="block text-xs text-muted-foreground" title={copiesTitle}>
          {t(row.copies > 1 ? "jpDeals.copiesMany" : "jpDeals.copiesOne", { n: String(row.copies) })}
        </span>
      </TableCell>
      <TableCell className="hidden text-right align-top tabular-nums md:table-cell">
        {formatUsd(row.anchor_usd)}
        <span className="block text-xs text-muted-foreground">{anchorText}</span>
        {sales && <span className="block text-xs text-muted-foreground">{sales}</span>}
      </TableCell>
    </TableRow>
  );
}
