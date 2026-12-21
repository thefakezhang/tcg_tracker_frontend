"use client";

import { useCallback, useMemo, useState } from "react";
import { ChevronRight, ExternalLink } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatDateTime } from "@/lib/dates";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { formatJpy, formatUsd, formatUsdCompact, formatUsdWhole } from "@/lib/money";
import { sourceLabel } from "@/lib/source-labels";
import { createClient } from "@/lib/supabase/client";
import { selectAll } from "@/lib/supabase/select-all";
import { cn } from "@/lib/utils";
import { MtgPrintingBadges } from "./MtgPrintingBadges";
import {
  CK_MAX_BID_AGE_HOURS,
  CK_MAX_BID_OVER_US,
  CK_POSTAGE_PER_COPY_USD,
  FAST_SUPPLY_DAYS,
  HOLDS_READ_ATTEMPTS,
  JP_DEAL_BUILD_COLS,
  JP_DEAL_BUILD_COLS_V2,
  JP_DEAL_COLS,
  JP_DEAL_COLS_V2,
  JP_DEAL_COLS_V3,
  JP_DEAL_HOLD_COLS,
  LIST_ESTIMATE_FLOOR,
  PLAYSET_COPIES,
  STALE_US_LISTING_HOURS,
  TCGPLAYER_REALIZATION,
  TCGPLAYER_FLOOR_USD,
  cardKingdomWording,
  ckNote,
  copiesByCard,
  dealExit,
  filterDeals,
  filterHolds,
  hasV3Columns,
  hasV4Columns,
  isFastSupply,
  isMissingSchema,
  isNewDeal,
  isStaleBuild,
  isStaleRead,
  isStaleUsListing,
  chainOf,
  listPriceOf,
  playsetUnderFloor,
  safeListingUrl,
  shopSummaries,
  splitExitProfit,
  stageOf,
  supplyOf,
  tcgplayerSellsAt,
  usesListingDepth,
  utcIso,
  variantWords,
  type JpDealAnchorSource,
  type JpDealBuildRow,
  type JpDealChain,
  type JpDealCkNote,
  type JpDealHoldReason,
  type JpDealHoldRow,
  type JpDealListPrice,
  type JpDealRow,
  type JpDealSort,
  type JpDealTcgplayerGap,
} from "./mtg-jp-deals";
import { QueryError, useSupabaseQuery } from "./use-query";

type Translate = ReturnType<typeof useTranslation>["t"];

const AMBER = "text-amber-600 dark:text-amber-400";
const LINE_KEY = ["card_id", "location_id", "condition_id"];

// The Japan shop deals list (backend #3200; rules trip6-v3, backend #3272;
// trip6-v4, what a copy realizes on TCGplayer capped at the price it would be
// listed at, backend #3394):
// Near Mint asks at the twelve Japanese MTG shops we read that clear a US
// exit, rebuilt twice a day by the build-mtg-jp-deals job (backend
// docs/mtg_jp_shop_deals.md). Every number is the backend's.
//
// The newest build row is read first and then that build's lines by id, so a
// build landing mid-read cannot mix two lists. The build's rules version
// picks the column lists: the page names a 000720 or 000726 column, and reads
// the holds view, only for a build that could not exist without that
// migration, so it works against the database before and after it. If the
// database refuses those columns all the same (a migration rolled back under
// a kept build), the build is read again with the older lists and shown as an
// older build, with a note.
export default function JapanShopDealsView() {
  const { t, language } = useTranslation();
  const [shop, setShop] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [newOnly, setNewOnly] = useState(false);
  const [fastOnly, setFastOnly] = useState(false);
  const [ckOnly, setCkOnly] = useState(false);
  const [sort, setSort] = useState<JpDealSort>("profit");

  const fetchDeals = useCallback(async () => {
    const supabase = createClient();
    const none = { build: null, rows: [] as JpDealRow[], holds: [] as JpDealHoldRow[], holdsFailed: false, v3: false, schemaBehind: false };
    const { data: builds, error } = await supabase
      .from("mtg_jp_shop_deal_builds")
      .select(JP_DEAL_BUILD_COLS_V2)
      .order("build_id", { ascending: false })
      .limit(1);
    if (error) throw error;
    let build = ((builds ?? []) as unknown as JpDealBuildRow[])[0] ?? null;
    if (!build) return none;
    const buildId = build.build_id;
    // v3: the reads below name the 000720 columns. schemaBehind: the build
    // says trip6-v3 but the database refused them.
    let v3 = hasV3Columns(build.rules_version);
    let schemaBehind = false;
    if (v3) {
      // The Card Kingdom part of the totals lives in columns the first read
      // could not name before it knew the rules version. This second read
      // fetches four summary figures and nothing else, so no failure of it
      // may take the list down: the first row stands, and the summary then
      // shows the total without the two exits apart.
      const full = await supabase
        .from("mtg_jp_shop_deal_builds")
        .select(JP_DEAL_BUILD_COLS)
        .eq("build_id", buildId)
        .limit(1);
      if (full.error) {
        if (isMissingSchema(full.error)) {
          v3 = false;
          schemaBehind = true;
        }
      } else {
        build = ((full.data ?? []) as unknown as JpDealBuildRow[])[0] ?? build;
      }
    }
    const readLines = (cols: string) =>
      selectAll<JpDealRow>(() => supabase.from("mtg_jp_shop_deals_v").select(cols).eq("build_id", buildId), LINE_KEY);
    // The newest list the build's rules version allows first; a list the
    // database refuses steps down to the next older one.
    const lists = v3 ? (hasV4Columns(build.rules_version) ? [JP_DEAL_COLS, JP_DEAL_COLS_V3] : [JP_DEAL_COLS_V3]) : [];
    lists.push(JP_DEAL_COLS_V2);
    let rows: JpDealRow[] = [];
    let cols = lists[0];
    for (const [i, list] of lists.entries()) {
      cols = list;
      try {
        rows = await readLines(list);
        break;
      } catch (e) {
        if (!isMissingSchema(e) || i === lists.length - 1) throw e;
        schemaBehind = true;
      }
    }
    if (cols === JP_DEAL_COLS_V2) v3 = false;
    // The held-back asks are a side list: a failed read is tried again, then
    // said in a note with a Retry, and never blanks the deals. This function
    // resolves either way, so the query hook's own retry never sees it.
    let holds: JpDealHoldRow[] = [];
    let holdsFailed = false;
    if (v3) {
      for (let attempt = 1; ; attempt++) {
        try {
          holds = await selectAll<JpDealHoldRow>(
            () => supabase.from("mtg_jp_shop_deal_holds_v").select(JP_DEAL_HOLD_COLS).eq("build_id", buildId),
            LINE_KEY,
          );
          break;
        } catch (e) {
          // A view the database does not have fails the same way every time.
          if (attempt >= HOLDS_READ_ATTEMPTS || isMissingSchema(e)) {
            holdsFailed = true;
            break;
          }
        }
      }
    }
    return { build, rows, holds, holdsFailed, v3, schemaBehind };
  }, []);
  const { data, error, isLoading, isValidating, retry } = useSupabaseQuery(["mtg-jp-deals"], fetchDeals);

  const build = data?.build ?? null;
  // What was read, not what the rules version promises: a trip6-v3 build read
  // with the older lists renders as an older build.
  const v3 = data?.v3 ?? false;
  // The build's rules have the list-price cap, so its totals are after the
  // 85% or the list price.
  const listCap = hasV4Columns(build?.rules_version);
  const schemaBehind = data?.schemaBehind ?? false;
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const holds = useMemo(() => data?.holds ?? [], [data]);
  const shops = useMemo(() => shopSummaries(rows, build), [rows, build]);
  // An older build has no days of supply to sort by and no second exit.
  const filter = useMemo(
    () => ({ shop, search, newOnly, fastOnly: v3 && fastOnly, ckOnly: v3 && ckOnly, sort: !v3 && sort === "supply" ? "profit" : sort }),
    [shop, search, newOnly, fastOnly, ckOnly, sort, v3],
  );
  const shown = useMemo(() => filterDeals(rows, filter), [rows, filter]);
  const shownHolds = useMemo(() => filterHolds(holds, { shop, search }), [holds, shop, search]);
  const cardCopies = useMemo(() => copiesByCard(rows), [rows]);
  const newCount = useMemo(() => rows.filter(isNewDeal).length, [rows]);
  const fastCount = useMemo(() => rows.filter(isFastSupply).length, [rows]);
  const ckCount = useMemo(() => rows.filter((r) => dealExit(r) === "cardkingdom").length, [rows]);
  const columns = v3 ? 6 : 5;

  return (
    <div className="@container flex min-w-0 flex-col gap-3 p-4" data-testid="jp-deals-view">
      {error && <QueryError error={error} onRetry={retry} />}
      {!error && isLoading && <p className="text-sm text-muted-foreground">{t("jpDeals.loading")}</p>}
      {!error && !isLoading && data && !build && (
        <p className="text-sm text-muted-foreground" data-testid="jp-deals-empty">{t("jpDeals.empty")}</p>
      )}

      {!error && build && (
        <>
          <BuildSummary build={build} v3={v3} listCap={listCap} />
          {schemaBehind && (
            <p className={cn("text-xs", AMBER)} role="status" data-testid="jp-deals-schema-behind">{t("jpDeals.schemaBehind")}</p>
          )}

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
            <Toggle on={newOnly} onChange={setNewOnly} title={t("jpDeals.newOnlyHint")}>
              {t("jpDeals.newOnly", { n: String(newCount) })}
            </Toggle>
            {v3 && (
              <>
                <Toggle on={fastOnly} onChange={setFastOnly} title={t("jpDeals.fastOnlyHint", { days: FAST_SUPPLY_DAYS })} testId="jp-deals-fast-only">
                  {t("jpDeals.fastOnly", { days: FAST_SUPPLY_DAYS, n: String(fastCount) })}
                </Toggle>
                <Toggle on={ckOnly} onChange={setCkOnly} title={t("jpDeals.ckOnlyHint")} testId="jp-deals-ck-only">
                  {t("jpDeals.ckOnly", { n: String(ckCount) })}
                </Toggle>
              </>
            )}
            <select
              value={filter.sort}
              onChange={(e) => setSort(e.target.value as JpDealSort)}
              aria-label={t("jpDeals.sort")}
              className="h-11 max-w-full rounded-md border bg-transparent px-2 text-sm sm:h-8"
            >
              <option value="profit">{t("jpDeals.sortProfit")}</option>
              <option value="total">{t("jpDeals.sortTotal")}</option>
              <option value="newest">{t("jpDeals.sortNewest")}</option>
              <option value="ask">{t("jpDeals.sortAsk")}</option>
              {v3 && <option value="supply">{t("jpDeals.sortSupply")}</option>}
            </select>
            <span className="text-xs text-muted-foreground" aria-live="polite">
              {t("jpDeals.showing", { n: String(shown.length), total: String(rows.length) })}
            </span>
          </div>

          <div className="overflow-x-auto rounded-md border">
            <Table data-testid="jp-deals-table">
              <TableHeader>
                <TableRow>
                  <TableHead className={CELL}>{t("jpDeals.colCard")}</TableHead>
                  <TableHead className="hidden @xl:table-cell">{t("jpDeals.colShop")}</TableHead>
                  <TableHead className={cn(CELL, "text-right")}>{t("jpDeals.colAsk")}</TableHead>
                  <TableHead className={cn(CELL, "text-right")}>{t("jpDeals.colProfit")}</TableHead>
                  <TableHead className="hidden text-right whitespace-normal @[40rem]:table-cell" data-testid="jp-deals-value-head">
                    {t(data?.rows.some((r) => r.tcgplayer_exit_usd != null) ? "jpDeals.colChain" : "jpDeals.colAnchor")}
                  </TableHead>
                  {v3 && (
                    <TableHead
                      className="hidden text-right whitespace-normal @4xl:table-cell"
                      title={t("jpDeals.colSupplyHint")}
                      data-testid="jp-deals-supply-head"
                    >
                      {t("jpDeals.colSupply")}
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((r) => (
                  <DealRow
                    key={`${r.card_id}:${r.location_id}:${r.condition_id}`}
                    row={r}
                    v3={v3}
                    stale={isStaleRead(r.ask_observed_at, r.built_at)}
                    cardCopies={cardCopies.get(r.card_id) ?? r.copies}
                  />
                ))}
                {shown.length === 0 && (
                  <TableRow><TableCell colSpan={columns} className="text-muted-foreground">{t("jpDeals.noMatch")}</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>

          {data?.holdsFailed && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1" role="status" data-testid="jp-deals-holds-failed">
              <p className={cn("min-w-0 text-xs", AMBER)}>{t("jpDeals.holdsFailed")}</p>
              <Button variant="outline" className="h-11 sm:h-8" disabled={isValidating} onClick={retry} data-testid="jp-deals-holds-retry">
                {t("common.retry")}
              </Button>
            </div>
          )}
          {holds.length > 0 && <HoldsSection holds={shownHolds} listCap={listCap} />}

          <p className="text-xs text-muted-foreground" data-testid="jp-deals-rules">
            {hasV3Columns(build.rules_version)
              ? t(usesListingDepth(build.rules_version) ? "jpDeals.rulesNoteV5" : hasV4Columns(build.rules_version) ? "jpDeals.rulesNoteV4" : "jpDeals.rulesNoteV3", {
                  keep: cardKingdomWording().keepPct,
                  bidLoss: cardKingdomWording().bidLossPct,
                  grading: cardKingdomWording().gradingPct,
                  postage: formatUsd(CK_POSTAGE_PER_COPY_USD),
                  floor: Math.round(LIST_ESTIMATE_FLOOR * 100),
                  realization: Math.round(TCGPLAYER_REALIZATION * 100),
                  playset: PLAYSET_COPIES,
                })
              : t("jpDeals.rulesNote")}
          </p>
        </>
      )}
    </div>
  );
}

// The build's totals, the two exits apart, and what the build left out. The
// Card Kingdom part is marked not proven: it rests on allowances, not a sale.
function BuildSummary({ build, v3, listCap }: { build: JpDealBuildRow; v3: boolean; listCap: boolean }) {
  const { t, language } = useTranslation();
  const counts = build.counts ?? {};
  const num = (n: number) => n.toLocaleString(language);
  const ckLines = build.cardkingdom_lines;
  const tcgLines = build.lines - (ckLines ?? 0);
  // Whole dollars that add up to the total beside them.
  const split = splitExitProfit(build.profit_usd, build.cardkingdom_profit_usd ?? 0);
  const heldNoRoom = counts.held_no_room ?? 0;
  const marketplace = counts.marketplace_offer ?? 0;
  const stale = isStaleBuild(build.built_at);
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm" data-testid="jp-deals-summary">
      <span className="font-medium">
        {t("jpDeals.summary", {
          lines: num(build.lines),
          copies: num(build.copies),
          cost: formatJpy(build.cost_jpy),
          profit: formatUsdWhole(split.total),
        })}
      </span>
      {v3 && ckLines != null && (
        <>
          <span className="text-xs text-muted-foreground" data-testid="jp-deals-summary-tcgplayer">
            {t(tcgLines === 1 ? "jpDeals.summaryTcgplayerOne" : "jpDeals.summaryTcgplayer", {
              lines: num(tcgLines),
              profit: formatUsdWhole(split.tcgplayer),
              after: t(listCap ? "jpDeals.after85OrList" : "jpDeals.after85"),
            })}
          </span>
          <span className="text-xs text-muted-foreground" data-testid="jp-deals-summary-cardkingdom">
            {ckLines === 0
              ? t("jpDeals.summaryCardKingdomNone")
              : t(ckLines === 1 ? "jpDeals.summaryCardKingdomOne" : "jpDeals.summaryCardKingdom", {
                  lines: num(ckLines),
                  profit: formatUsdWhole(split.cardKingdom),
                })}
            {ckLines > 0 && (
              <span
                className={AMBER}
                title={t("jpDeals.summaryNotProvenHint", {
                  keep: cardKingdomWording().keepPct,
                  postage: formatUsd(CK_POSTAGE_PER_COPY_USD),
                })}
              >
                {` (${t("jpDeals.summaryNotProven")})`}
              </span>
            )}
          </span>
        </>
      )}
      {(counts.rechecked_out ?? 0) > 0 && (
        <span className="text-xs text-muted-foreground" title={t("jpDeals.recheckedOutHint")}>
          {t("jpDeals.recheckedOut", { n: String(counts.rechecked_out) })}
        </span>
      )}
      {heldNoRoom > 0 && (
        <span className="text-xs text-muted-foreground" title={t("jpDeals.heldNoRoomHint")} data-testid="jp-deals-held-no-room">
          {t(heldNoRoom === 1 ? "jpDeals.heldNoRoomOne" : "jpDeals.heldNoRoom", { n: num(heldNoRoom) })}
        </span>
      )}
      {marketplace > 0 && (
        <span className="text-xs text-muted-foreground" title={t("jpDeals.marketplaceOffersHint")} data-testid="jp-deals-marketplace">
          {t(marketplace === 1 ? "jpDeals.marketplaceOffersOne" : "jpDeals.marketplaceOffers", { n: num(marketplace) })}
        </span>
      )}
      {v3 && (counts.cardkingdom_bid_cards ?? 0) === 0 && (
        <span
          className={cn("text-xs", AMBER)}
          title={t("jpDeals.noCardKingdomBidsHint", { hours: CK_MAX_BID_AGE_HOURS })}
          data-testid="jp-deals-no-ck-bids"
        >
          {t("jpDeals.noCardKingdomBids")}
        </span>
      )}
      <span className={cn("text-xs text-muted-foreground", stale && AMBER)}>
        {t("jpDeals.built", { date: formatDateTime(build.built_at, language) })}
        {stale && ` - ${t("jpDeals.buildStale")}`}
      </span>
    </div>
  );
}

function Toggle({
  on,
  onChange,
  title,
  testId,
  children,
}: {
  on: boolean;
  onChange: (next: boolean) => void;
  title: string;
  testId?: string;
  children: React.ReactNode;
}) {
  return (
    <Button
      variant={on ? "default" : "outline"}
      className="h-11 sm:h-8"
      onClick={() => onChange(!on)}
      aria-pressed={on}
      title={title}
      data-testid={testId}
    >
      {children}
    </Button>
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

const GAP_LABEL: Record<Exclude<JpDealTcgplayerGap, "under_floor" | "stale_sale" | "no_live_ask">, TranslationKey> = {
  thin_sales: "jpDeals.gapThinSales",
  no_sale_30d: "jpDeals.gapNoSale30d",
  no_price: "jpDeals.gapNoPrice",
};

// Why TCGplayer is not an exit for the card, in words; null when it is one.
// A value this page does not know reads as a plain "not an exit", never as a
// reason it cannot vouch for.
function gapSentence(row: JpDealRow, t: Translate, language: string): string | null {
  const gap = row.tcgplayer_gap;
  if (!gap) return null;
  if (gap === "under_floor") {
    // A list price that binds is what the net is of (trip6-v4), so it is
    // the price quoted beside the net.
    const exitUsd = tcgplayerSellsAt(row);
    return exitUsd != null && row.tcgplayer_net_usd != null
      ? t(row.tcgplayer_list_binds ? "jpDeals.gapUnderFloorList" : "jpDeals.gapUnderFloor", {
          anchor: formatUsd(exitUsd),
          net: formatUsd(row.tcgplayer_net_usd),
          floor: formatUsdWhole(TCGPLAYER_FLOOR_USD),
        })
      : t("jpDeals.gapUnknown");
  }
  if (gap === "stale_sale") {
    return row.anchor_last_sale
      ? t("jpDeals.gapStaleSale", { date: formatDate(row.anchor_last_sale, language) })
      : t("jpDeals.gapStaleSaleNoDate");
  }
  if (gap === "no_live_ask") return t("jpDeals.gapNoLiveAsk", { hours: STALE_US_LISTING_HOURS });
  return t(GAP_LABEL[gap] ?? "jpDeals.gapUnknown");
}

// Why the copies would be listed at a line's list price, in words. The
// chain's other labels say whether the 85% came off; this only says which
// rule set the list price.
function listReason(list: Exclude<JpDealListPrice, { kind: "none" }>, t: Translate): string {
  const pct = Math.round(LIST_ESTIMATE_FLOOR * 100);
  const n = PLAYSET_COPIES;
  switch (list.basis) {
    case "estimate_floor":
      return list.estimate != null
        ? t("jpDeals.listFloor", { pct, estimate: formatUsd(list.estimate) })
        : t("jpDeals.listCheapest");
    case "playset":
      // Under the floor it is the floor giving way to n competing copies
      // listed under it; at or over it, the playset rule.
      return playsetUnderFloor(list) && list.estimate != null
        ? t("jpDeals.listPlaysetFloor", { n, pct, estimate: formatUsd(list.estimate) })
        : t("jpDeals.listPlayset", { n });
    case "estimate":
      return list.estimate != null
        ? t("jpDeals.listEstimate", { n, estimate: formatUsd(list.estimate) })
        : t("jpDeals.listEstimateBare", { n });
    default:
      return t("jpDeals.listCheapest");
  }
}

// A trip6-v4 line's TCGplayer chain in the US value column: the price used,
// which of the two it is, then each figure with what it includes.
function ChainCell({ chain, anchorText, listWhy }: { chain: JpDealChain; anchorText: string | null; listWhy: string | null }) {
  const { t } = useTranslation();
  if (chain.used == null) return null;
  const usedKey = chain.usedIs === "list" ? "jpDeals.chainUsedList" : chain.list.kind === "none" ? "jpDeals.chainUsed85Only" : "jpDeals.chainUsed85";
  return (
    <>
      <span data-testid="jp-deals-chain-used">{formatUsd(chain.used)}</span>
      <span className={NOTE}>{t(usedKey)}</span>
      {chain.sold != null && (
        <span className={NOTE} data-testid="jp-deals-chain-sold">
          {anchorText
            ? t("jpDeals.chainSoldFrom", { price: formatUsd(chain.sold), source: anchorText })
            : t("jpDeals.chainSold", { price: formatUsd(chain.sold) })}
        </span>
      )}
      {chain.realized != null && (
        <span className={NOTE} data-testid="jp-deals-chain-85">{t("jpDeals.chain85", { price: formatUsd(chain.realized) })}</span>
      )}
      {chain.list.kind !== "none" && (
        <span className={NOTE} data-testid="jp-deals-list-price">
          {t("jpDeals.chainList", { price: formatUsd(chain.list.list), why: listWhy ?? "" })}
        </span>
      )}
      {chain.net != null && (
        <span className={NOTE} data-testid="jp-deals-chain-net">
          {t(chain.stage === "after_list" ? "jpDeals.chainNetList" : "jpDeals.chainNet85", { price: formatUsd(chain.net) })}
        </span>
      )}
    </>
  );
}

// The chain in one line, for the profit cell's tooltip and the row under a
// line on a phone; null without a sold price and a net.
function chainShort(chain: JpDealChain, t: Translate): string | null {
  if (chain.sold == null || chain.net == null) return null;
  const sold = formatUsd(chain.sold);
  const net = formatUsd(chain.net);
  if (chain.used == null || chain.realized == null) return t("jpDeals.chainShortOld", { sold, net });
  const realized = formatUsd(chain.realized);
  const used = formatUsd(chain.used);
  if (chain.list.kind === "none") return t("jpDeals.chainShortNoList", { sold, realized, used, net });
  return t("jpDeals.chainShort", {
    sold,
    realized,
    list: formatUsd(chain.list.list),
    used,
    which: t(chain.usedIs === "list" ? "jpDeals.chainWhichList" : "jpDeals.chainWhich85"),
    net,
    after: t(chain.stage === "after_list" ? "jpDeals.chainAfterList" : "jpDeals.chainAfter85"),
  });
}

// The Card Kingdom sentence of a line. A conflicting or unchecked bid is named
// as such; it never reads as a profit.
function ckSentence(note: JpDealCkNote, row: JpDealRow, gap: string | null, t: Translate): string | null {
  switch (note.kind) {
    case "none":
      return null;
    case "conflict":
      return t("jpDeals.ckConflictShort");
    case "unchecked":
      return t("jpDeals.ckUncheckedShort");
    case "exit_beats":
      return t("jpDeals.ckBeats", { x: formatUsd(note.by) });
    case "exit_under_floor":
      return t(note.listUsed ? "jpDeals.ckUnderFloorList" : "jpDeals.ckUnderFloor", {
        net: formatUsd(note.tcgplayerNet),
        anchor: formatUsd(note.anchor),
        floor: formatUsdWhole(TCGPLAYER_FLOOR_USD),
        ck: formatUsd(note.cardkingdomNet),
      });
    case "exit_only":
      return t("jpDeals.ckOnlyExit", { gap: gap ?? t("jpDeals.gapUnknown") });
    case "beats_fewer_copies":
      // Which of the three is true decides the wording: the title was never
      // checked (so the Card Kingdom plan could not take this ask), Card
      // Kingdom is buying fewer copies than the list holds, or neither.
      if (row.identity_basis === "unread") return t("jpDeals.ckPaysMoreUnread", { x: formatUsd(note.by) });
      if (note.qtyBuying != null && note.qtyBuying < note.copies) {
        return t("jpDeals.ckPaysMoreQty", { x: formatUsd(note.by), qty: note.qtyBuying, copies: note.copies });
      }
      return t("jpDeals.ckPaysMoreOther", { x: formatUsd(note.by) });
    case "covers_ask":
      return t("jpDeals.ckCovers", { x: formatUsd(note.by) });
    case "under_ask":
      return t("jpDeals.ckUnder", { x: formatUsd(note.by) });
  }
}

// Sentences wrap inside a numeric cell instead of widening the table. The
// wider measure waits for the width where six columns leave it room.
const NOTE = "ml-auto block w-32 max-w-full whitespace-normal text-xs text-muted-foreground @6xl:w-44";

// The three cells a phone shows give up some padding under 36rem, and more
// under 18.5rem (a phone narrower than 360 pixels): the table's narrowest
// width is the sum of what cannot wrap in them (a capped foil badge, the yen
// ask or the Card Kingdom bid, the profit figure) and their padding.
const CELL = "@max-xl:px-1.5 @max-[18.5rem]:px-1";

function DealRow({ row, v3, stale, cardCopies }: { row: JpDealRow; v3: boolean; stale: boolean; cardCopies: number }) {
  const { t, language } = useTranslation();
  const url = safeListingUrl(row.listing_url);
  const words = variantWords(row);
  // Built only when the line has a sold anchor: a Card Kingdom line may have none.
  const anchorKey = row.anchor_source ? ANCHOR_LABEL[row.anchor_source] : undefined;
  const anchorText = anchorKey ? t(anchorKey, { days: String(row.anchor_window_days ?? "") }) : null;
  // The price the copies would be listed at (trip6-v4), and why.
  const list = listPriceOf(row);
  const listWhy = list.kind === "none" ? null : listReason(list, t);
  const sales = row.sales_60d != null ? t("jpDeals.sales60d", { n: String(row.sales_60d) }) : null;
  const copiesTitle = t(row.available_quantity != null ? "jpDeals.copiesTitleStock" : "jpDeals.copiesTitle", {
    cap: String(row.copy_cap),
    stock: String(row.available_quantity ?? ""),
  });

  const exit = dealExit(row);
  const exitText = t(exit === "cardkingdom" ? "jpDeals.exitCardKingdom" : "jpDeals.exitTcgplayer");
  const gap = gapSentence(row, t, language);
  const note = ckNote(row, cardCopies);
  const sentence = ckSentence(note, row, gap, t);
  const bid = row.cardkingdom_bid_usd ?? null;
  const qty = row.cardkingdom_qty_buying ?? null;
  const conflict = row.cardkingdom_check === "conflict";
  const conflictHint = bid != null ? t("jpDeals.ckConflictHint", { bid: formatUsd(bid), times: CK_MAX_BID_OVER_US }) : undefined;
  const ckUrl = safeListingUrl(row.cardkingdom_url);
  // The label is compact (whole dollars from $100), so it stays one short line
  // under the ask on a phone; the sentences and tooltips carry the cents.
  const ckBidText = bid == null ? null : qty != null
    ? t("jpDeals.ckBidQty", { bid: formatUsdCompact(bid), qty })
    : t("jpDeals.ckBid", { bid: formatUsdCompact(bid) });
  const ckBidTitle = conflict
    ? conflictHint
    : row.cardkingdom_bid_at
      ? t(qty != null ? "jpDeals.ckBidTitleQty" : "jpDeals.ckBidTitle", {
          date: formatDateTime(utcIso(row.cardkingdom_bid_at), language),
          qty: qty ?? "",
        })
      : undefined;
  const ckFull = bid != null && row.cardkingdom_check === "ok" && row.cardkingdom_net_usd != null
    ? t(qty != null ? "jpDeals.ckFullQty" : "jpDeals.ckFull", {
        bid: formatUsd(bid),
        net: formatUsd(row.cardkingdom_net_usd),
        qty: qty ?? "",
      })
    : null;
  const usWideGap = row.cardkingdom_check === "ok" && row.cardkingdom_over_us_low === true && bid != null && row.us_low_ask_usd != null;
  const held = row.held_qty ?? 0;

  const supply = supplyOf(row);
  const supplyStale = supply.kind !== "unknown" && isStaleUsListing(row.us_listing_read_at, row.built_at);
  const supplyStaleTitle = supplyStale ? t("jpDeals.supplyReadStaleTitle", { hours: STALE_US_LISTING_HOURS }) : undefined;
  const daysText = supply.kind === "days"
    ? t(supply.days === 1 ? "jpDeals.supplyDaysOne" : "jpDeals.supplyDays", { n: supply.days.toLocaleString(language) })
    : null;
  // The narrow layout's one-line figure carries in its tooltip what the column
  // says: the sales figure it is computed from, and a stale read.
  const supplyDetail = supply.kind === "days" && supply.supply != null && supply.sales != null
    ? t("jpDeals.supplyDetail", { supply: supply.supply.toLocaleString(language), sales: supply.sales.toLocaleString(language) })
    : supply.kind === "no_sales"
      ? t("jpDeals.supplyListed", { supply: supply.supply.toLocaleString(language) })
      : null;
  const supplyShortTitle = [supplyDetail, supplyStaleTitle].filter(Boolean).join(" ") || undefined;
  // The profit cell's tooltip carries what the narrow layout hides: the US
  // value and its source and, on an older build, the 60-day sales (a newer
  // build shows those with the days of supply).
  const anchorTitle = anchorText && row.anchor_usd != null ? `${anchorText}: ${formatUsd(row.anchor_usd)}` : null;
  // The TCGplayer chain in one line: the profit cell's tooltip, and the row
  // under a line on a phone, where the US value column is hidden.
  const chain = chainOf(row);
  const chainLine = row.anchor_usd != null && chain.net != null ? chainShort(chain, t) : null;
  const stage = stageOf(row);
  const profitLabel = t(stage === "cardkingdom" ? "jpDeals.profitAfterCardKingdom" : stage === "after_list" ? "jpDeals.profitAfterList" : "jpDeals.profitAfter85");
  const profitTitle = exit === "cardkingdom"
    ? ckFull ?? undefined
    : [chainLine ?? anchorTitle, v3 ? null : sales].filter(Boolean).join(" · ") || undefined;

  const shopBlock = (
    <>
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
          {sourceLabel(row.shop)}
          <ExternalLink className="size-3" aria-hidden="true" />
        </a>
      ) : (
        sourceLabel(row.shop)
      )}
      <span
        className={cn("text-xs text-muted-foreground @max-xl:ml-1.5 @xl:block @xl:w-28 @xl:whitespace-normal @6xl:w-auto @6xl:whitespace-nowrap", stale && AMBER)}
        title={stale ? t("jpDeals.readStaleTitle") : undefined}
      >
        {row.condition_code} ·{" "}
        {t(row.rechecked_at ? "jpDeals.rechecked" : "jpDeals.read", { date: formatDateTime(utcIso(row.ask_observed_at), language) })}
      </span>
    </>
  );

  // Columns follow the width the view really has (container queries), not the
  // window's. The dashboard takes the sidebar's 16rem from the md width up,
  // then 0.75rem of padding a side (1.5rem from sm), and the view pads itself
  // 1rem a side: a 390 pixel phone leaves 334 pixels, a 768 pixel window 432
  // and a 1280 pixel one 944.
  // - Under 36rem a line is two table rows: the card, the ask and the profit,
  //   then the shop, the exit and the Card Kingdom sentence across the full
  //   width, where words can be read. Only figures and capped badges are
  //   kept from wrapping in the first row, so the table fits a 320 pixel
  //   phone.
  // - From 36rem the shop has its column and the exit and the sentence sit
  //   under the profit.
  // - From 40rem the US value has its column: a 1024 pixel window with the
  //   sidebar open leaves 688 pixels, 671 beside a 17 pixel scrollbar.
  // - From 56rem the days of supply has its column: a 1280 pixel window with
  //   the sidebar open leaves 944 pixels, 927 beside a scrollbar.
  return (
    <>
      <TableRow data-testid="jp-deals-row" className="@max-xl:border-b-0 @xl:[&:nth-last-child(2)]:border-b-0">
        <TableCell className={cn(CELL, "min-w-0 whitespace-normal align-top [overflow-wrap:anywhere]")} data-testid="jp-deals-card">
          <div className="flex flex-wrap items-center gap-1">
            <span className="font-medium">{row.name}</span>
            {/* The two badges may stack: side by side they are the widest thing in the cell. */}
            <MtgPrintingBadges card={row} className="min-w-0 flex-wrap shrink!" />
            {isNewDeal(row) && (
              <Badge className="h-auto bg-emerald-600 px-1.5 py-px text-[10px] text-white" data-testid="jp-deals-new">{t("jpDeals.new")}</Badge>
            )}
            {row.japan_exclusive && (
              <Badge variant="outline" className="h-auto px-1.5 py-px text-[10px]" title={t("jpDeals.exclusiveHint")}>{t("jpDeals.exclusive")}</Badge>
            )}
            {exit === "cardkingdom" && (
              <Badge
                variant="outline"
                className="h-auto shrink border-sky-500/60 px-1.5 py-px text-center text-[10px] whitespace-normal text-sky-700 dark:text-sky-300"
                title={t("jpDeals.badgeCardKingdomHint")}
                data-testid="jp-deals-badge-ck"
              >
                {t("jpDeals.badgeCardKingdom")}
              </Badge>
            )}
            {usWideGap && (
              <Badge
                variant="outline"
                className={cn("h-auto border-amber-500/60 px-1.5 py-px text-[10px]", AMBER)}
                title={t("jpDeals.usWideGapHint", { bid: formatUsd(bid), low: formatUsd(row.us_low_ask_usd ?? 0) })}
                data-testid="jp-deals-badge-us-gap"
              >
                {t("jpDeals.badgeUsWideGap")}
              </Badge>
            )}
            {conflict && (
              <Badge variant="destructive" className="h-auto shrink px-1.5 py-px text-center text-[10px] whitespace-normal" title={conflictHint} data-testid="jp-deals-badge-conflict">
                {t("jpDeals.badgeCkConflict")}
              </Badge>
            )}
            {row.identity_basis === "unread" && (
              <Badge variant="outline" className="h-auto px-1.5 py-px text-[10px] text-muted-foreground" title={t("jpDeals.titleUnreadHint")} data-testid="jp-deals-badge-unread">
                {t("jpDeals.badgeTitleUnread")}
              </Badge>
            )}
            {held > 0 && (
              <Badge variant="secondary" className="h-auto px-1.5 py-px text-[10px]" title={t("jpDeals.heldHint", { cap: row.copy_cap })} data-testid="jp-deals-badge-held">
                {t("jpDeals.badgeHeld", { n: held })}
              </Badge>
            )}
          </div>
          <span className="block text-xs text-muted-foreground">
            {row.set_code} #{row.card_number}
            {words.length > 0 && ` · ${words.join(" · ")}`}
          </span>
        </TableCell>
        <TableCell className="hidden align-top @xl:table-cell" data-testid="jp-deals-shop">{shopBlock}</TableCell>
        <TableCell className={cn(CELL, "text-right align-top tabular-nums")} data-testid="jp-deals-ask">
          {formatJpy(row.price_jpy)}
          <span className="block text-xs text-muted-foreground">{formatUsd(row.ask_usd)}</span>
          {ckBidText && (
            // One line, except under 18.5rem, where the quantity may drop under the bid.
            <span className={cn("block text-xs whitespace-nowrap text-muted-foreground @max-[18.5rem]:whitespace-normal", conflict && "line-through")} title={ckBidTitle} data-testid="jp-deals-ck-bid">
              {ckUrl ? (
                <a href={ckUrl} target="_blank" rel="noreferrer" className="underline decoration-dotted underline-offset-2 hover:decoration-solid">
                  {ckBidText}
                </a>
              ) : (
                ckBidText
              )}
            </span>
          )}
        </TableCell>
        <TableCell className={cn(CELL, "text-right align-top tabular-nums")} title={profitTitle} data-testid="jp-deals-profit">
          <span className="font-medium text-emerald-600 dark:text-emerald-400">+{formatUsd(row.profit_usd)}</span>
          {/* What the figure already includes, so whether the 85% came off is never a guess. */}
          <span className={cn(NOTE, "@max-xl:w-full")} data-testid="jp-deals-profit-stage">{profitLabel}</span>
          <span className="block text-xs text-muted-foreground @max-xl:whitespace-normal" title={copiesTitle}>
            {t(row.copies > 1 ? "jpDeals.copiesMany" : "jpDeals.copiesOne", { n: String(row.copies) })}
          </span>
          {row.copies > 1 && (
            <span className="block text-xs text-muted-foreground @max-xl:whitespace-normal" data-testid="jp-deals-line-profit">
              {t("jpDeals.profitLine", { total: formatUsd(row.profit_usd * row.copies) })}
            </span>
          )}
          {chainLine && exit === "tcgplayer" && (
            <span className={cn(NOTE, "hidden @xl:block @[40rem]:hidden")} data-testid="jp-deals-chain-mid">{chainLine}</span>
          )}
          {v3 && <span className="block text-xs text-muted-foreground @max-xl:hidden" data-testid="jp-deals-exit">{exitText}</span>}
          {sentence && <span className={cn(NOTE, "@max-xl:hidden")} data-testid="jp-deals-ck-note">{sentence}</span>}
          {v3 && supply.kind !== "unknown" && (
            <span className={cn("block text-xs text-muted-foreground @max-xl:whitespace-normal @4xl:hidden", supplyStale && AMBER)} title={supplyShortTitle} data-testid="jp-deals-supply-short">
              {supply.kind === "days" ? t("jpDeals.supplyShort", { n: supply.days.toLocaleString(language) }) : t("jpDeals.supplyNoSales")}
            </span>
          )}
        </TableCell>
        <TableCell className="hidden text-right align-top tabular-nums @[40rem]:table-cell" data-testid="jp-deals-us-value">
          {gap ? (
            <span className={cn(NOTE, "text-sm text-foreground")}>{gap}</span>
          ) : chain.used != null ? (
            // trip6-v4: the price used, then the whole chain, each figure
            // saying what it includes.
            <ChainCell chain={chain} anchorText={anchorText} listWhy={listWhy} />
          ) : row.anchor_usd != null ? (
            <>
              <span data-testid="jp-deals-sold">{formatUsd(row.anchor_usd)}</span>
              <span className={NOTE}>{anchorText ? t("jpDeals.soldBefore85From", { source: anchorText }) : t("jpDeals.soldBefore85")}</span>
              {chain.net != null && <span className={NOTE}>{t("jpDeals.chainNet85", { price: formatUsd(chain.net) })}</span>}
            </>
          ) : null}
          {ckFull && <span className={NOTE}>{ckFull}</span>}
          {!v3 && sales && <span className="block text-xs text-muted-foreground">{sales}</span>}
        </TableCell>
        {v3 && (
          <TableCell className="hidden text-right align-top tabular-nums @4xl:table-cell" data-testid="jp-deals-supply">
            {supply.kind === "days" && (
              <>
                {daysText}
                {supplyDetail && <span className={NOTE}>{supplyDetail}</span>}
              </>
            )}
            {supply.kind === "no_sales" && (
              <>
                {t("jpDeals.supplyNoSales")}
                <span className={NOTE}>{supplyDetail}</span>
              </>
            )}
            {supply.kind === "unknown" && (
              <>
                <span className="text-muted-foreground">{t("jpDeals.supplyNone")}</span>
                {sales && <span className={NOTE}>{sales}</span>}
              </>
            )}
            {supplyStale && row.us_listing_read_at && (
              <span className={cn("block text-xs", AMBER)} title={supplyStaleTitle} data-testid="jp-deals-supply-stale">
                {t("jpDeals.supplyRead", { date: formatDate(utcIso(row.us_listing_read_at), language) })}
              </span>
            )}
          </TableCell>
        )}
      </TableRow>
      <TableRow className="@xl:hidden" data-testid="jp-deals-row-more">
        <TableCell colSpan={3} className={cn(CELL, "whitespace-normal pt-0 align-top")}>
          {shopBlock}
          {(v3 || sentence) && (
            <span className="block text-xs text-muted-foreground">
              {v3 && <span data-testid="jp-deals-exit">{exitText}</span>}
              {v3 && sentence && " · "}
              {sentence && <span data-testid="jp-deals-ck-note">{sentence}</span>}
            </span>
          )}
          {chainLine && exit === "tcgplayer" && (
            <span className="block text-xs text-muted-foreground" data-testid="jp-deals-chain-short">{chainLine}</span>
          )}
        </TableCell>
      </TableRow>
    </>
  );
}

const HOLD_LABEL: Record<Exclude<JpDealHoldReason, "cardkingdom_conflict">, TranslationKey> = {
  other_finish: "jpDeals.holdOtherFinish",
  foreign_marker: "jpDeals.holdForeignMarker",
  numberless_ambiguous: "jpDeals.holdNumberlessAmbiguous",
  title_unread: "jpDeals.holdTitleUnread",
  cardkingdom_unchecked: "jpDeals.holdCkUnchecked",
};

function holdReason(hold: JpDealHoldRow, t: Translate): string {
  if (hold.reason === "cardkingdom_conflict") {
    return hold.cardkingdom_bid_usd != null && hold.us_reference_usd != null
      ? t("jpDeals.holdCkConflict", {
          bid: formatUsd(hold.cardkingdom_bid_usd),
          ref: formatUsd(hold.us_reference_usd),
          times: CK_MAX_BID_OVER_US,
        })
      : t("jpDeals.holdCkConflictNoFigures", { times: CK_MAX_BID_OVER_US });
  }
  return t(HOLD_LABEL[hold.reason] ?? "jpDeals.holdUnknown");
}

// "Check before buying": the asks a guard stopped, each with its reason. They
// are outside every total, and the header says so while the section is
// closed. Collapsed by default: the list above is what to buy, this is what
// to look at first.
function HoldsSection({ holds, listCap }: { holds: JpDealHoldRow[]; listCap: boolean }) {
  const { t } = useTranslation();
  return (
    <details className="group min-w-0 rounded-md border" data-testid="jp-deals-holds">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-1.5 px-3 py-1 text-sm font-medium sm:min-h-9 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
        <span data-testid="jp-deals-holds-title">{t("jpDeals.holdsTitle", { n: String(holds.length) })}</span>
        <span className="text-xs font-normal text-muted-foreground" data-testid="jp-deals-holds-outside">{t("jpDeals.holdsOutside")}</span>
      </summary>
      <div className="border-t px-3 py-2">
        <p className="text-xs text-muted-foreground">{t("jpDeals.holdsNote")}</p>
        {holds.length === 0 ? (
          <p className="pt-2 text-sm text-muted-foreground">{t("jpDeals.holdsNoMatch")}</p>
        ) : (
          <ul className="divide-y">
            {holds.map((h) => (
              <HoldItem key={`${h.card_id}:${h.location_id}:${h.condition_id}`} hold={h} listCap={listCap} />
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

function HoldItem({ hold, listCap }: { hold: JpDealHoldRow; listCap: boolean }) {
  const { t, language } = useTranslation();
  const url = safeListingUrl(hold.listing_url);
  const ckUrl = safeListingUrl(hold.cardkingdom_url);
  const words = variantWords(hold);
  const exitName = t(hold.exit_channel === "cardkingdom" ? "jpDeals.holdExitCardKingdom" : "jpDeals.holdExitTcgplayer");
  return (
    <li className="grid min-w-0 gap-x-4 gap-y-1 py-2 text-sm @xl:grid-cols-[minmax(0,1fr)_auto]" data-testid="jp-deals-hold">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1">
          <span className="font-medium break-words">{hold.name}</span>
          <MtgPrintingBadges card={hold} />
        </div>
        <span className="block text-xs text-muted-foreground">
          {hold.set_code} #{hold.card_number}
          {words.length > 0 && ` · ${words.join(" · ")}`}
        </span>
        <span className={cn("block text-xs", AMBER)} data-testid="jp-deals-hold-reason">{holdReason(hold, t)}</span>
      </div>
      <div className="min-w-0 tabular-nums @xl:text-right">
        <span className="block">
          {url ? (
            <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
              {sourceLabel(hold.shop)}
              <ExternalLink className="size-3" aria-hidden="true" />
            </a>
          ) : (
            sourceLabel(hold.shop)
          )}
          {" · "}
          {formatJpy(hold.price_jpy)}
          <span className="text-xs text-muted-foreground"> {formatUsd(hold.ask_usd)}</span>
        </span>
        <span className="block text-xs text-muted-foreground">
          {hold.condition_code} · {t("jpDeals.read", { date: formatDateTime(utcIso(hold.ask_observed_at), language) })}
        </span>
        <span className="block text-xs text-muted-foreground">
          {t("jpDeals.holdWouldBe", {
            profit: formatUsd(hold.profit_usd),
            exit: exitName,
            after: t(hold.exit_channel === "cardkingdom" ? "jpDeals.afterCardKingdom" : listCap ? "jpDeals.after85OrList" : "jpDeals.after85"),
          })}
        </span>
        {(ckUrl || hold.cardkingdom_bid_usd != null) && (
          <span className="block text-xs text-muted-foreground">
            {hold.cardkingdom_bid_usd != null && `${t("jpDeals.ckBid", { bid: formatUsdCompact(hold.cardkingdom_bid_usd) })} `}
            {ckUrl && (
              <a href={ckUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline decoration-dotted underline-offset-2 hover:decoration-solid">
                {t("jpDeals.holdCkLink")}
                <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            )}
          </span>
        )}
      </div>
    </li>
  );
}
