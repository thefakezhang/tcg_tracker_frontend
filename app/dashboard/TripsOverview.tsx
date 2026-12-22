"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useTranslation } from "@/lib/i18n";
import { selectAll } from "@/lib/supabase/select-all";
import { useTrips } from "./TripContext";
import { formatUsd, formatUsdWhole } from "@/lib/money";
import { fetchTravelOnUnsold } from "./trip-travel";
import {
  bothLegs, fetchJapanRelease, japanMarginOfTrip, releaseOfAll, tripRelease,
  type JapanStock, type SellThrough, type TripRelease,
} from "./japan-stock";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";

interface OverviewRow {
  trip_id: number;
  name: string;
  status: string;
  export_profit_usd: number;
  import_realized_margin_usd: number;
  expenses_usd: number;
  realized_net_usd: number;
}

// Global operating position — aggregated across the whole operation, not per
// trip (which the table below shows). Capital-in-inventory is the piece the
// per-trip P&L doesn't roll up; the rest reconciles realized margin vs expenses.
interface Position {
  invImport: number;
  invExport: number;
  invCost: number;
  margin: number;   // realized, non-reverted sales, both legs and every market
  expenses: number; // trip + overhead
}


async function fetchPosition(): Promise<Position> {
  const supabase = createClient();
  // Server-side aggregate (migration 000165). This used to select every row of
  // three views and sum them in the browser - but sales_ledger_v grows
  // unbounded, so once sales passed PostgREST's 1000-row cap the response was
  // silently truncated and the headline margin under-reported with no error.
  // The RPC returns one row, so the transfer is O(1) and truncation is
  // impossible; it also surfaces query errors instead of the old code's silent
  // `?? []` that turned a failed fetch into a $0 sum.
  const { data, error } = await supabase.rpc("trip_position").single();
  if (error) throw error;
  const r = data as {
    inv_import_usd: number; inv_export_usd: number; margin_usd: number; expenses_usd: number;
  };
  const invImport = Number(r.inv_import_usd ?? 0);
  const invExport = Number(r.inv_export_usd ?? 0);
  return {
    invImport, invExport, invCost: invImport + invExport,
    margin: Number(r.margin_usd ?? 0), expenses: Number(r.expenses_usd ?? 0),
  };
}

// What each trip's lots cost, the base of its ROI: the same lots
// trips_overview_v counts (lines imported), summed per trip.
async function fetchLotCostByTrip(): Promise<Map<number, number>> {
  const supabase = createClient();
  const rows = await selectAll<{ lot_id: number; trip_id: number | null; total_cost_usd: number | string | null }>(
    () => supabase.from("acquisition_lots").select("lot_id, trip_id, total_cost_usd").eq("lines_imported", true),
    ["lot_id"],
  );
  const byTrip = new Map<number, number>();
  for (const r of rows) {
    if (r.trip_id == null) continue;
    byTrip.set(r.trip_id, (byTrip.get(r.trip_id) ?? 0) + Number(r.total_cost_usd ?? 0));
  }
  return byTrip;
}

const cents = (n: number) => Math.round(n * 100) / 100;
const percent = (share: number) => `${Math.round(share * 100)}%`;
// A numeric column's header: right-aligned, and allowed to wrap.
const NUMERIC_HEAD = "whitespace-normal text-right align-bottom";

function Stat({ label, value, sub, valueClassName, hint }: { label: string; value: string; sub?: string; valueClassName?: string; hint?: string }) {
  return (
    <div className="rounded-md border p-3" title={hint}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-lg font-semibold tabular-nums ${valueClassName ?? ""}`}>{value}</div>
      {sub && <div className="text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

// Each trip's figures with the cards sold in Japan taken out of the sales for
// dollars: their yen bought the trip's Japanese stock, so their margin is
// released into real profit only as that stock sells for dollars, pro rata by
// purchase cost (japan-stock.ts). Real profit and ROI include the released
// part; the rest has its own column.
type TripFigures = {
  importDollars: number;
  exportDollars: number;
  release: TripRelease;
  realProfit: number;
  roiPct: number | null;
};

type JapanRelease = { stock: JapanStock; sellThrough: Map<number, SellThrough> };

function tripFigures(row: OverviewRow, japan: JapanRelease, lotCost: number | undefined): TripFigures {
  const legs = japanMarginOfTrip(japan.stock, row.trip_id);
  const release = tripRelease(japan.stock, japan.sellThrough, row.trip_id);
  const realProfit = cents(Number(row.realized_net_usd) - bothLegs(legs) + release.released);
  const base = lotCost == null ? null : lotCost + Number(row.expenses_usd);
  return {
    importDollars: cents(Number(row.import_realized_margin_usd) - legs.import),
    exportDollars: cents(Number(row.export_profit_usd) - legs.export),
    release,
    realProfit,
    roiPct: base != null && base > 0 ? Math.round((1000 * realProfit) / base) / 10 : null,
  };
}

export default function TripsOverview() {
  const { t } = useTranslation();
  const { setActiveTripId } = useTrips();
  const [rows, setRows] = useState<OverviewRow[]>([]);
  const [pos, setPos] = useState<Position | null>(null);
  const [travelUnsold, setTravelUnsold] = useState<Map<number, number> | null>(null);
  // undefined while loading, null when it could not be read.
  const [japan, setJapan] = useState<JapanRelease | null | undefined>(undefined);
  const [lotCost, setLotCost] = useState<Map<number, number> | null>(null);

  const fetchRows = useCallback(async () => {
    const supabase = createClient();
    // Everything lands together, so a trip's real profit never shows before
    // the margin of its cards sold in Japan is known.
    // A failed position read leaves the trips listed and the position
    // figures as dashes.
    const [{ data }, position, travel, stock, costs] = await Promise.all([
      supabase
        .from("trips_overview_v")
        .select("trip_id, name, status, export_profit_usd, import_realized_margin_usd, expenses_usd, realized_net_usd"),
      fetchPosition().catch(() => null),
      fetchTravelOnUnsold(supabase),
      fetchJapanRelease(supabase).catch(() => null),
      fetchLotCostByTrip().catch(() => null),
    ]);
    setRows((data as OverviewRow[]) ?? []);
    setPos(position);
    setTravelUnsold(travel);
    setJapan(stock);
    setLotCost(costs);
  }, []);

  useEffect(() => { fetchRows(); }, [fetchRows]);

  const known = japan != null;
  // The position: every sale made for dollars, plus what each trip has
  // released of its margin sold in Japan; the rest is still in Japanese stock.
  const all = known ? releaseOfAll(japan.stock, japan.sellThrough) : null;
  const margin = pos && known && all ? cents(pos.margin - bothLegs(japan.stock.margin) + all.released) : null;
  const realProfit = margin != null && pos ? cents(margin - pos.expenses) : null;
  const dash = <span title={t("figures.japanUnknown")}>-</span>;
  const colSpan = 7 + (travelUnsold ? 1 : 0) + (known ? 1 : 0);

  return (
    <div className="space-y-4">
      <h2 className="text-base font-semibold">{t("trips.overviewTitle")}</h2>
      <p className="text-xs text-muted-foreground">{t("trips.pnlRule")}</p>

      {japan !== undefined && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat
              label={t("trips.capitalInInventory")}
              value={pos ? formatUsdWhole(pos.invCost) : "-"}
              sub={pos ? `${t("trips.legImport")} ${formatUsdWhole(pos.invImport)} · ${t("trips.legExport")} ${formatUsdWhole(pos.invExport)}` : undefined}
            />
            <Stat
              label={t("trips.realizedMargin")}
              value={margin == null ? "-" : formatUsdWhole(margin)}
              sub={margin != null && all && all.released !== 0 ? t("trips.releasedAllNote", { amount: formatUsdWhole(all.released) }) : undefined}
              hint={known ? undefined : t("figures.japanUnknown")}
            />
            <Stat label={t("trips.colExpenses")} value={pos ? formatUsdWhole(pos.expenses) : "-"} />
            <Stat
              label={t("trips.colNet")}
              value={realProfit == null ? "-" : formatUsdWhole(realProfit)}
              valueClassName={realProfit != null && realProfit < 0 ? "text-destructive" : ""}
              hint={known ? t("trips.realProfitHint") : t("figures.japanUnknown")}
            />
          </div>
          <div
            className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-md border border-dashed border-sky-600/60 bg-sky-600/5 p-3"
            data-testid="trips-japan-stock"
          >
            <div className="min-w-0">
              <div className="text-xs text-muted-foreground">{t("trips.japanStock")} · {t("trips.japanStockNotIn")}</div>
              <div className="text-[11px] text-muted-foreground">{known ? t("trips.japanStockAllHint") : t("figures.japanUnknown")}</div>
            </div>
            <div className="text-lg font-semibold tabular-nums">
              {all ? formatUsdWhole(all.inStock) : "-"}
            </div>
          </div>
        </>
      )}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("trips.colTrip")}</TableHead>
            <TableHead>{t("trips.colStatus")}</TableHead>
            {/* Short headers that wrap, with the full wording in the title,
                so every column fits a desktop screen. */}
            <TableHead className={NUMERIC_HEAD} title={t("trips.colImportMargin")}>{t("trips.colImportShort")}</TableHead>
            <TableHead className={NUMERIC_HEAD} title={t("trips.colExportProfit")}>{t("trips.colExportShort")}</TableHead>
            <TableHead className={NUMERIC_HEAD}>{t("trips.colExpenses")}</TableHead>
            {travelUnsold && (
              <TableHead className={NUMERIC_HEAD} title={t("trips.colTravelUnsoldHint")}>{t("trips.colTravelUnsold")}</TableHead>
            )}
            <TableHead className={NUMERIC_HEAD} title={t("trips.realProfitHint")}>{t("trips.colNet")}</TableHead>
            <TableHead className={NUMERIC_HEAD} title={t("trips.colRoiHint")}>{t("trips.colRoi")}</TableHead>
            {known && (
              <TableHead className={NUMERIC_HEAD} title={`${t("trips.colJapanStock")}. ${t("trips.japanStockHint")}`}>{t("trips.colJapanStockShort")}</TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const f = known ? tripFigures(r, japan, lotCost?.get(r.trip_id) ?? (lotCost ? 0 : undefined)) : null;
            return (
              <TableRow
                key={r.trip_id}
                className="cursor-pointer hover:bg-accent/50"
                onClick={() => setActiveTripId(r.trip_id)}
              >
                <TableCell className="font-medium">{r.name}</TableCell>
                <TableCell>{r.status}</TableCell>
                <TableCell className="text-right">{f ? formatUsd(f.importDollars) : dash}</TableCell>
                <TableCell className="text-right">{f ? formatUsd(f.exportDollars) : dash}</TableCell>
                <TableCell className="text-right">{formatUsd(Number(r.expenses_usd))}</TableCell>
                {travelUnsold && (
                  <TableCell className="text-right text-muted-foreground" title={t("trips.colTravelUnsoldHint")}>
                    {formatUsd(travelUnsold.get(r.trip_id) ?? 0)}
                  </TableCell>
                )}
                <TableCell className={`text-right font-medium ${f && f.realProfit < 0 ? "text-destructive" : ""}`}>
                  {f ? formatUsd(f.realProfit) : dash}
                  {f && f.release.released !== 0 && (f.release.japanMargin < 0 || f.release.soldShare != null) && (
                    <span
                      className="block whitespace-normal text-[10px] font-normal text-muted-foreground"
                      title={f.release.japanMargin < 0
                        ? t("trips.releasedLossNote", { amount: formatUsd(f.release.released) })
                        : t("trips.releasedNote", { amount: formatUsd(f.release.released), share: percent(f.release.soldShare ?? 0) })}
                    >
                      {f.release.japanMargin < 0
                        ? t("trips.releasedLossShort", { amount: formatUsd(f.release.released) })
                        : t("trips.releasedShort", { amount: formatUsd(f.release.released), share: percent(f.release.soldShare ?? 0) })}
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-right">{f?.roiPct == null ? "-" : `${f.roiPct}%`}</TableCell>
                {f && (
                  <TableCell className="text-right text-muted-foreground" title={t("trips.japanStockHint")}>
                    {formatUsd(f.release.inStock)}
                  </TableCell>
                )}
              </TableRow>
            );
          })}
          {rows.length === 0 && (
            <TableRow><TableCell colSpan={colSpan} className="text-muted-foreground">{t("trips.noTrips")}</TableCell></TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}
