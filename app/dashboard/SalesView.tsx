"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronRight, ChevronDown, Pencil } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { selectAll, selectAllByIds } from "@/lib/supabase/select-all";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { readLocalStorage, writeLocalStorage } from "@/lib/local-storage";
import { cardMeta, viewVariantLabel } from "./use-card-data";
import { useSupabaseQuery, QueryError } from "./use-query";
import ReceiptsDialog from "./Receipts";
import { useSaleEditDialogs, type EditableSale } from "./SaleEditDialogs";
import { bulkSaleLabel, type BulkSaleDetails } from "./trip/bulk-sale-model";
import {
  fetchSaleTripOverhead, figureMark, overheadOf, saleFigures, sumOverhead, type SaleFigures,
} from "./sale-trip-overhead";
import {
  PERIOD_PRESETS, fetchPeriodCosts, pctOf, periodSummary, presetRange, profitStanding,
  type DateRange, type PeriodPreset, type PeriodSummary, type ProfitStanding,
} from "./sales-period";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatUsdWhole } from "@/lib/money";
import { formatDate, localDateInputValue } from "@/lib/dates";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";

// Global sales ledger: every recorded sale in a chosen period, across all
// trips and both legs, read from sales_ledger_v (migration 085), which
// resolves name, the REAL leg (from the cost layers, not currency), and the
// reverted flag in SQL. (The per-trip Sales tab is for RECORDING a sale; this
// is the history.) Committed sales are editable in place from here too - the
// pencil opens the shared SaleEditDialogs (edit_sale / edit_sealed_sale),
// single or whole lot. A revenue-only bulk sale (kind "bulk", backend 000708)
// has no card and no pencil: it is reversed from the trip Sales tab, never
// edited.
//
// Above the table, the period summary walks the period's sales cost by cost
// down to the profit the books record (sales-period.ts,
// docs/sales_period_profit.md). Each sale shows what it sold for, its fees and
// postage, its purchase cost, its overhead share (trip travel and shipment
// costs) and the real profit after all of them (sale-trip-overhead.ts,
// docs/real_profit.md), coloured by whether it also covers its part of the
// running costs.
const PAGE = 300; // sale rows drawn per "Show more"; every sale in the period is loaded and summed
const PERIOD_KEY = "salesPeriod";

interface Sale extends EditableSale {
  search: string; // lowercased name+english+set+number for filtering
  leg: "import" | "export";
  margin_usd: number;
  sale_group: number | null;
  bulk: BulkSaleDetails | null; // count and platform of a bulk row
  overhead_usd: number | null; // trip travel and shipment share; null when it could not be read
}

type LedgerRow = {
  sale_id: number; kind: "single" | "sealed" | "bulk"; game: string; sale_group: number | null;
  regional_name: string; english_name: string | null; set_code: string; card_number: string | null; misc_info: string | null; variant_label: string | null;
  leg: "import" | "export" | null; sold_at: string; quantity: number;
  gross_usd: number; fees_usd: number; cogs_usd: number; margin_usd: number;
  orig_currency: string; proceeds_orig: number; fx_rate_used: number; is_reverted: boolean;
  lot_status: string | null;
};

const LEDGER_COLUMNS = "sale_id, kind, game, sale_group, regional_name, english_name, set_code, card_number, misc_info, variant_label, leg, sold_at, quantity, gross_usd, fees_usd, cogs_usd, margin_usd, orig_currency, proceeds_orig, fx_rate_used, is_reverted, lot_status";

/** Every sale in the range, newest first, paged past the PostgREST row cap. */
async function fetchPeriodSales(range: DateRange): Promise<Sale[]> {
  const supabase = createClient();
  const rows = await selectAll<LedgerRow>(() => {
    let q = supabase.from("sales_ledger_v").select(LEDGER_COLUMNS);
    if (range.from) q = q.gte("sold_at", range.from);
    if (range.to) q = q.lte("sold_at", range.to);
    return q;
  }, ["game", "sale_id"]);
  const bulkIds = rows.filter((r) => r.kind === "bulk" && !r.is_reverted).map((r) => r.sale_id);
  const bulkDetails = new Map<number, BulkSaleDetails>();
  if (bulkIds.length > 0) {
    const details = await selectAllByIds<BulkSaleDetails>(
      bulkIds, ["sale_id"], (chunk) => supabase.from("bulk_sales").select("sale_id, card_count, platform_label").in("sale_id", chunk),
    );
    for (const detail of details) bulkDetails.set(Number(detail.sale_id), detail);
  }
  const liveRows = rows.filter((r) => !r.is_reverted); // reverted sales drop out (the revert undid them)
  const overhead = await fetchSaleTripOverhead(supabase, liveRows);
  return liveRows
    .map((r) => ({
      key: `${r.game}-${r.sale_id}`,
      kind: r.kind, game: r.game, sale_id: r.sale_id,
      name: `${r.regional_name} · ${cardMeta(r.set_code, r.card_number, viewVariantLabel(r))}`.trim(),
      search: `${r.regional_name} ${r.english_name ?? ""} ${r.set_code} ${r.card_number ?? ""}`.toLowerCase(),
      leg: r.leg ?? "import",
      sold_at: r.sold_at, quantity: r.quantity,
      gross_usd: r.gross_usd, fees_usd: r.fees_usd, cogs_usd: r.cogs_usd, margin_usd: r.margin_usd,
      orig_currency: r.orig_currency, proceeds_orig: r.proceeds_orig, fx_rate_used: r.fx_rate_used,
      sale_group: r.sale_group, lot_status: r.lot_status,
      bulk: r.kind === "bulk" ? bulkDetails.get(r.sale_id) ?? { sale_id: r.sale_id, card_count: null, platform_label: null } : null,
      overhead_usd: overheadOf(overhead, r.game, r.sale_id),
    } satisfies Sale))
    .sort((a, b) => (a.sold_at === b.sold_at ? b.sale_id - a.sale_id : a.sold_at < b.sold_at ? 1 : -1));
}

// Lot sales (a shared sale_group) collapse into one event row.
type Event = {
  gid: string; items: Sale[]; game: string; sale_group: number | null; leg: "import" | "export"; sold_at: string;
  qty: number; gross: number; fees: number; cogs: number; margin: number; overhead: number | null;
};

function toEvents(rows: Sale[]): Event[] {
  const map = new Map<string, Sale[]>();
  for (const s of rows) {
    // sale_group is per-game, so key lots by game+group (else pokemon g1 and mtg g1 merge).
    const gid = s.sale_group != null ? `g${s.game}-${s.sale_group}` : `s${s.key}`;
    const arr = map.get(gid); if (arr) arr.push(s); else map.set(gid, [s]);
  }
  return [...map.entries()].map(([gid, items]) => ({
    gid, items, game: items[0].game, sale_group: items[0].sale_group, leg: items[0].leg, sold_at: items[0].sold_at,
    qty: items.reduce((a, i) => a + i.quantity, 0),
    gross: items.reduce((a, i) => a + Number(i.gross_usd), 0),
    fees: items.reduce((a, i) => a + Number(i.fees_usd), 0),
    cogs: items.reduce((a, i) => a + Number(i.cogs_usd), 0),
    margin: items.reduce((a, i) => a + Number(i.margin_usd), 0),
    overhead: sumOverhead(items.map((i) => i.overhead_usd)),
  }));
}

function totalsOf(list: Event[]) {
  return {
    gross: list.reduce((a, e) => a + e.gross, 0),
    fees: list.reduce((a, e) => a + e.fees, 0),
    cogs: list.reduce((a, e) => a + e.cogs, 0),
    margin: list.reduce((a, e) => a + e.margin, 0),
    overhead: sumOverhead(list.map((e) => e.overhead)),
  };
}

type StoredPeriod = { preset: PeriodPreset; from: string; to: string };

function readStoredPeriod(today: string): StoredPeriod {
  const fallback: StoredPeriod = { preset: "last30", from: presetRange("last30", today).from ?? today, to: today };
  try {
    const raw = readLocalStorage(PERIOD_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StoredPeriod>;
    if (!parsed.preset || !PERIOD_PRESETS.includes(parsed.preset)) return fallback;
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    return {
      preset: parsed.preset,
      from: typeof parsed.from === "string" && iso.test(parsed.from) ? parsed.from : fallback.from,
      to: typeof parsed.to === "string" && iso.test(parsed.to) ? parsed.to : fallback.to,
    };
  } catch {
    return fallback;
  }
}

const STANDING_CLASS: Record<Exclude<ProfitStanding, null>, string> = {
  loss: "text-destructive",
  short: "text-amber-400",
  covers: "text-emerald-400",
};

export default function SalesView() {
  const { t, language } = useTranslation();
  const today = localDateInputValue();
  const [period, setPeriod] = useState<StoredPeriod>(() => readStoredPeriod(today));
  useEffect(() => { writeLocalStorage(PERIOD_KEY, JSON.stringify(period)); }, [period]);
  const range: DateRange = period.preset === "custom"
    ? { from: period.from || null, to: period.to || null }
    : presetRange(period.preset, today);

  const [leg, setLeg] = useState<"all" | "import" | "export">("all");
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggleExpand = (gid: string) =>
    setExpanded((p) => { const n = new Set(p); if (n.has(gid)) n.delete(gid); else n.add(gid); return n; });
  const { data, error, isLoading, retry } = useSupabaseQuery(
    ["global-sales", range.from, range.to], () => fetchPeriodSales(range));
  const costs = useSupabaseQuery(
    ["sales-period-costs", range.from, range.to], () => fetchPeriodCosts(createClient(), range));
  useEffect(() => { setShown(PAGE); }, [range.from, range.to, leg, search]);

  // A bulk row has no card to name; it reads "Bulk · 251 cards · <platform>".
  const sales = useMemo(() => (data ?? []).map((s) => {
    if (s.kind !== "bulk") return s;
    const name = bulkSaleLabel(s.bulk ?? undefined, { bulk: t("sales.bulkName"), cards: (n) => t("sales.bulkCards", { n }) });
    return { ...s, name, search: name.toLowerCase() };
  }), [data, t]);
  // Edit a committed sale / lot in place - the same dialogs and RPC logic as
  // the per-trip Sales tab (SaleEditDialogs); refetch the ledger on save.
  const saleEdit = useSaleEditDialogs(async () => { await retry(); await costs.retry(); });

  const allEvents = useMemo(() => toEvents(sales), [sales]);
  const filtered = leg !== "all" || search.trim() !== "";
  const events = useMemo<Event[]>(() => {
    const q = search.trim().toLowerCase();
    if (leg === "all" && !q) return allEvents;
    return toEvents(sales.filter((s) => (leg === "all" || s.leg === leg) && (!q || s.search.includes(q))));
  }, [sales, allEvents, leg, search]);

  const periodTotals = useMemo(() => totalsOf(allEvents), [allEvents]);
  const summary = useMemo<PeriodSummary | null>(
    () => (data && costs.data ? periodSummary(periodTotals, costs.data) : null),
    [data, costs.data, periodTotals]);
  const shownTotals = useMemo(() => {
    const totals = totalsOf(events);
    return { ...totals, figures: saleFigures({ gross: totals.gross, cogs: totals.cogs, margin: totals.margin }, totals.overhead) };
  }, [events]);
  const runningRatePct = summary?.runningRatePct ?? null;

  // The figures, side by side: fees and postage, purchase cost, overhead share
  // (trip travel and shipment costs) and the real profit after all three. When
  // the overhead read failed the share shows "*" and the profit is the one
  // after purchase cost only, flagged, never passed off as the real profit.
  // The real profit is coloured by whether it also covers its part of the
  // period's running costs, and says so in words for a screen reader.
  const mark = figureMark;
  const figureCells = (fees: number, f: SaleFigures) => {
    const standing = profitStanding(f.realProfitPct, f.overheadKnown, runningRatePct);
    const standingText = standing ? t(`sales.standing.${standing}` as TranslationKey, { pct: runningRatePct ?? 0 }) : null;
    const hint = f.overheadKnown ? t("figures.realProfitHint") : t("figures.overheadUnknown");
    return (
      <>
        <TableCell className="whitespace-nowrap" title={t("sales.colFeesHint")}>{formatUsdWhole(fees)}</TableCell>
        <TableCell className="whitespace-nowrap" title={t("figures.purchaseCostHint")}>{formatUsdWhole(f.purchaseCost)}</TableCell>
        <TableCell className="whitespace-nowrap" title={f.overheadKnown ? t("figures.overheadShareHint") : t("figures.overheadShareUnknown")}>
          {f.overheadShare === null ? "*" : formatUsdWhole(f.overheadShare)}
        </TableCell>
        <TableCell className={`whitespace-nowrap font-medium ${standing ? STANDING_CLASS[standing] : f.realProfit < 0 ? "text-destructive" : ""}`}
          title={standingText ? `${standingText} ${hint}` : hint}>
          {formatUsdWhole(f.realProfit)} · {f.realProfitPct}%{mark(f)}
          {standingText && <span className="sr-only"> {standingText}</span>}
        </TableCell>
      </>
    );
  };
  const eventFigures = (e: Event) => saleFigures({ gross: e.gross, cogs: e.cogs, margin: e.margin }, e.overhead);
  const saleRowFigures = (s: Sale) => saleFigures(
    { gross: Number(s.gross_usd), cogs: Number(s.cogs_usd), margin: Number(s.margin_usd) }, s.overhead_usd);

  const rangeLabel = range.from && range.to
    ? t("sales.summary.range", { from: formatDate(range.from, language), to: formatDate(range.to, language) })
    : range.from ? t("sales.summary.rangeFrom", { from: formatDate(range.from, language) })
    : range.to ? t("sales.summary.rangeTo", { to: formatDate(range.to, language) })
    : t("sales.summary.rangeAll");
  const selectClass = "min-h-11 w-full rounded-md border bg-background px-2 text-sm sm:min-h-8 sm:w-auto";
  const visible = events.slice(0, shown);

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">{t("sales.allTitle")}</h1>
        <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
          <select aria-label={t("sales.period.label")} value={period.preset} className={selectClass}
            onChange={(e) => {
              const preset = e.target.value as PeriodPreset;
              // A switch to Custom starts from the range on screen.
              setPeriod((p) => preset === "custom"
                ? { preset, from: range.from ?? p.from, to: range.to ?? today }
                : { ...p, preset });
            }}>
            {PERIOD_PRESETS.map((p) => <option key={p} value={p}>{t(`sales.period.${p}` as TranslationKey)}</option>)}
          </select>
          {period.preset === "custom" && (
            <>
              <Input type="date" aria-label={t("sales.period.from")} value={period.from} max={period.to || undefined}
                onChange={(e) => setPeriod((p) => ({ ...p, from: e.target.value }))} className="min-h-11 w-full sm:min-h-8 sm:w-40" />
              <Input type="date" aria-label={t("sales.period.to")} value={period.to} min={period.from || undefined}
                onChange={(e) => setPeriod((p) => ({ ...p, to: e.target.value }))} className="min-h-11 w-full sm:min-h-8 sm:w-40" />
            </>
          )}
          <Input value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder={t("sales.searchPlaceholder")} className="min-h-11 w-full sm:min-h-8 sm:w-56" />
          <Tabs value={leg} onValueChange={(v) => setLeg(String(v) as "all" | "import" | "export")}>
            <TabsList>
              <TabsTrigger value="all">{t("sales.legAll")}</TabsTrigger>
              <TabsTrigger value="import">{t("trips.legImport")}</TabsTrigger>
              <TabsTrigger value="export">{t("trips.legExport")}</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </div>

      {error && <QueryError onRetry={retry} />}

      {data && (
        <PeriodSummaryCard
          title={t("sales.summary.title", { range: rangeLabel })}
          count={allEvents.length}
          gross={periodTotals.gross}
          fees={periodTotals.fees}
          cogs={periodTotals.cogs}
          summary={summary}
          costsFailed={!!costs.error}
          filtered={filtered}
        />
      )}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-24">{t("trips.date")}</TableHead>
            <TableHead>{t("trips.item")}</TableHead>
            <TableHead className="w-20">{t("trips.leg")}</TableHead>
            <TableHead className="w-12">{t("trips.qty")}</TableHead>
            <TableHead className="w-20">{t("sales.colSold")}</TableHead>
            <TableHead className="w-24" title={t("sales.colFeesHint")}>{t("sales.colFees")}</TableHead>
            <TableHead className="w-24" title={t("figures.purchaseCostHint")}>{t("figures.purchaseCost")}</TableHead>
            <TableHead className="w-24" title={t("figures.overheadShareHint")}>{t("figures.overheadShare")}</TableHead>
            <TableHead className="w-32" title={t("figures.realProfitHint")}>{t("figures.realProfit")}</TableHead>
            <TableHead className="w-10" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.map((e) => {
            const isLot = e.items.length > 1;
            const open = expanded.has(e.gid);
            return (
            <Fragment key={e.gid}>
            <TableRow className={isLot ? "cursor-pointer" : ""} onClick={isLot ? () => toggleExpand(e.gid) : undefined}>
              <TableCell>{formatDate(e.sold_at, language)}</TableCell>
              <TableCell className="truncate max-w-[280px]">
                <span className="flex items-center gap-1">
                  {isLot && (open ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />)}
                  {isLot ? t("trips.lotItems", { n: e.items.length }) : e.items[0].name}
                </span>
              </TableCell>
              <TableCell>
                <Badge variant={e.leg === "export" ? "secondary" : "outline"}>
                  {e.leg === "export" ? t("trips.legExport") : t("trips.legImport")}
                </Badge>
              </TableCell>
              <TableCell>{e.qty}</TableCell>
              <TableCell>{formatUsdWhole(e.gross)}</TableCell>
              {figureCells(e.fees, eventFigures(e))}
              <TableCell className="text-right">
                <span className="inline-flex items-center gap-0.5">
                  {e.items[0].kind !== "bulk" && (
                  <Button variant="ghost" size="icon" className="size-7" disabled={saleEdit.saving}
                    title={isLot ? t("trips.editLot") : t("trips.editSale")}
                    onClick={(ev) => { ev.stopPropagation(); if (isLot || e.items[0].lot_status === "finalized") saleEdit.openEditLot(e.items); else saleEdit.openEdit(e.items[0]); }}>
                    <Pencil className="size-4" />
                  </Button>
                  )}
                  {e.sale_group != null && (
                    <ReceiptsDialog ownerType={`sale:${e.game}`} ownerId={e.sale_group} />
                  )}
                </span>
              </TableCell>
            </TableRow>
            {isLot && open && e.items.map((s) => (
              <TableRow key={s.key} className="bg-muted/30 text-xs text-muted-foreground">
                <TableCell />
                <TableCell className="truncate max-w-[280px] pl-6">{s.name} ×{s.quantity}</TableCell>
                <TableCell />
                <TableCell>{s.quantity}</TableCell>
                <TableCell>{formatUsdWhole(Number(s.gross_usd))}</TableCell>
                {figureCells(Number(s.fees_usd), saleRowFigures(s))}
                <TableCell />
              </TableRow>
            ))}
            </Fragment>
            );
          })}
          {events.length === 0 && !error && (
            <TableRow><TableCell colSpan={10} className="text-muted-foreground">{isLoading ? t("common.loading") : t("trips.empty")}</TableCell></TableRow>
          )}
        </TableBody>
      </Table>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {events.length > 0 && (
          <p className="text-sm font-medium">
            {t(shownTotals.figures.overheadKnown ? "sales.totalShown" : "sales.totalShownBeforeTravel", {
              n: events.length,
              gross: formatUsdWhole(shownTotals.gross),
              fees: formatUsdWhole(shownTotals.fees),
              cost: formatUsdWhole(shownTotals.figures.purchaseCost),
              overhead: formatUsdWhole(shownTotals.figures.overheadShare ?? 0),
              profit: formatUsdWhole(shownTotals.figures.realProfit),
              pct: shownTotals.figures.realProfitPct,
            })}
          </p>
        )}
        {events.length > shown && (
          <Button variant="outline" size="sm" onClick={() => setShown((n) => n + PAGE)}>
            {t("common.loadMore")}
          </Button>
        )}
      </div>

      {saleEdit.dialogs}
    </div>
  );
}

// The period's sales, cost by cost, down to the profit the books record. Each
// line is a real payment category, so every "Left" figure is also what the
// books show at that step.
function PeriodSummaryCard({ title, count, gross, fees, cogs, summary, costsFailed, filtered }: {
  title: string; count: number; gross: number; fees: number; cogs: number;
  summary: PeriodSummary | null; costsFailed: boolean; filtered: boolean;
}) {
  const { t } = useTranslation();
  if (count === 0) {
    return (
      <section className="rounded-lg border p-3 text-sm">
        <h2 className="font-semibold">{title}</h2>
        <p className="text-muted-foreground">{t("sales.summary.empty")}</p>
      </section>
    );
  }
  const afterCost = gross - cogs;
  const afterFees = afterCost - fees;
  type Step = { key: string; label: TranslationKey; hint?: TranslationKey; amount: number; left: number };
  const steps: Step[] = [
    { key: "cogs", label: "sales.summary.purchaseCost", hint: "sales.summary.purchaseCostHint", amount: -cogs, left: afterCost },
    { key: "fees", label: "sales.summary.fees", hint: "sales.summary.feesHint", amount: -fees, left: afterFees },
  ];
  if (summary) {
    steps.push(
      { key: "trips", label: "sales.summary.tripCosts", hint: "sales.summary.tripCostsHint", amount: -summary.tripCosts, left: summary.afterTrips },
      { key: "running", label: "sales.summary.runningCosts", hint: "sales.summary.runningCostsHint", amount: -summary.runningCosts, left: summary.afterTrips - summary.runningCosts },
    );
    if (summary.otherIncome !== 0) {
      steps.push({ key: "income", label: "sales.summary.otherIncome", amount: summary.otherIncome, left: summary.profit });
    }
  }
  const pctClass = (n: number) => (n < 0 ? "text-destructive" : "");
  return (
    <section className="space-y-2 rounded-lg border p-3 text-sm" aria-label={title}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-semibold">{title}</h2>
        <span className="text-muted-foreground">{t("sales.summary.count", { n: count })}</span>
      </div>
      {summary && (
        <p className="text-base">
          <span className="text-muted-foreground">{t("sales.summary.profit")}: </span>
          <span className={`font-semibold ${pctClass(summary.profit)}`} data-testid="period-profit">
            {formatUsdWhole(summary.profit)} · {pctOf(summary.profit, summary.gross)}%
          </span>
        </p>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("sales.summary.step")}</TableHead>
            <TableHead className="text-right">{t("sales.summary.amount")}</TableHead>
            <TableHead className="text-right">{t("sales.summary.left")}</TableHead>
            <TableHead className="text-right">{t("sales.summary.ofSales")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell className="whitespace-normal">{t("sales.summary.sold")}</TableCell>
            <TableCell className="text-right whitespace-nowrap">{formatUsdWhole(gross)}</TableCell>
            <TableCell className="text-right whitespace-nowrap">{formatUsdWhole(gross)}</TableCell>
            <TableCell className="text-right whitespace-nowrap">100%</TableCell>
          </TableRow>
          {steps.map((s) => (
            <TableRow key={s.key}>
              <TableCell className="whitespace-normal" title={s.hint ? t(s.hint) : undefined}>{t(s.label)}</TableCell>
              <TableCell className="text-right whitespace-nowrap">{formatUsdWhole(s.amount)}</TableCell>
              <TableCell className={`text-right whitespace-nowrap ${pctClass(s.left)}`}>{formatUsdWhole(s.left)}</TableCell>
              <TableCell className={`text-right whitespace-nowrap ${pctClass(s.left)}`}>{pctOf(s.left, gross)}%</TableCell>
            </TableRow>
          ))}
          {summary && (
            <TableRow className="font-semibold">
              <TableCell className="whitespace-normal">{t("sales.summary.profit")}</TableCell>
              <TableCell />
              <TableCell className={`text-right whitespace-nowrap ${pctClass(summary.profit)}`}>{formatUsdWhole(summary.profit)}</TableCell>
              <TableCell className={`text-right whitespace-nowrap ${pctClass(summary.profit)}`}>{pctOf(summary.profit, gross)}%</TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {costsFailed && <p className="text-destructive">{t("sales.summary.costsFailed")}</p>}
      {summary && summary.realProfit !== null && summary.overhead !== null && (
        <p className="text-muted-foreground">{t("sales.summary.rowsNote", {
          overhead: formatUsdWhole(summary.overhead),
          profit: formatUsdWhole(summary.realProfit),
          pct: pctOf(summary.realProfit, summary.gross),
        })}</p>
      )}
      {summary && summary.overhead === null && <p className="text-muted-foreground">{t("sales.summary.rowsNoteUnknown")}</p>}
      {summary && summary.runningRatePct !== null && (
        <p className="text-muted-foreground">{t("sales.summary.breakEven", { pct: summary.runningRatePct })}</p>
      )}
      {filtered && <p className="text-muted-foreground">{t("sales.summary.filteredNote")}</p>}
    </section>
  );
}
