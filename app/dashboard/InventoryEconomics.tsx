"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ImageOff } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { formatUsd } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  inventoryEconomicsTotals,
  overheadShareOf,
  purchaseCostOf,
  soldOverheadOf,
  type InventoryEconomicsRow,
} from "./inventory-economics";
import { fetchJapanSaleKeys, splitLine, type LineSplit } from "./japan-stock";
import { JapanStockChip } from "./SalesTotals";
import { saleKey } from "./sale-trip-overhead";

const STATUS_FILTERS = ["all", "unsold", "partial", "sold"] as const;

// The last figure of a line: the real profit of its sold copies, or, for a
// line with nothing sold, the cost its unsold copies carry. A partly sold line
// shows both, and a line with nothing sold and nothing on hand (written off)
// shows its real profit, $0.00 with no sale. Copies sold in Japan show their
// margin as sold in Japan, apart from the real profit (japan-stock.ts).
// When those sales could not be read and copies have sold, the real profit
// is a dash: the line's profit_usd would include any margin sold in Japan.
// Each figure names its stage.
function ProfitOrCarries({ row, split }: { row: InventoryEconomicsRow; split: LineSplit | null }) {
  const { t } = useTranslation();
  const onHand = Number(row.qty_remaining) > 0;
  const sold = Number(row.qty_sold) > 0;
  const japanQty = split?.japanQty ?? 0;
  const dollarSold = Number(row.qty_sold) - japanQty > 0;
  // Nothing sold: profit_usd holds no sale, so it can be shown as it is.
  const profit = split ? split.dollarProfit : sold ? null : Number(row.profit_usd);
  return (
    <>
      {(dollarSold || (!onHand && japanQty === 0)) && (
        <span className={`block ${profit != null && profit < 0 ? "text-destructive" : ""}`} title={profit == null ? t("figures.japanUnknown") : t("figures.realProfitHint")}>
          {t("figures.realProfit")} {profit == null ? "-" : money(profit)}
        </span>
      )}
      {split && japanQty > 0 && (
        <span className={`block ${split.japanProfit < 0 ? "text-destructive" : "text-sky-700 dark:text-sky-400"}`} title={t("figures.japanStockHint")}>
          {t("figures.japanStock")} {money(split.japanProfit)}
        </span>
      )}
      {onHand && (
        <span className="block text-muted-foreground" title={t("figures.carriesHint")}>
          {t("figures.carries")} {money(row.on_hand_cost_usd)}
        </span>
      )}
    </>
  );
}
type StatusFilter = (typeof STATUS_FILTERS)[number];

function money(value: number): string {
  return formatUsd(Number(value));
}

function itemAxes(row: InventoryEconomicsRow): string {
  if (row.item_type === "sealed") {
    return `${row.sealed_condition}/${row.variant_edition}`;
  }
  return row.psa_grade ? `PSA ${row.psa_grade}` : "Raw";
}

function statusKey(
  status: InventoryEconomicsRow["lifecycle_status"],
): TranslationKey {
  return `inventoryEconomics.status.${status}` as TranslationKey;
}

export default function InventoryEconomics({
  tripId,
}: {
  tripId?: number;
}) {
  const { t, language } = useTranslation();
  const [rows, setRows] = useState<InventoryEconomicsRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [selected, setSelected] =
    useState<InventoryEconomicsRow | null>(null);
  // The sales made in Japan (japan-stock.ts); null when they could not be read.
  const [japanKeys, setJapanKeys] = useState<ReadonlySet<string> | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const supabase = createClient();
    let query = supabase
      .from("inventory_economics_v")
      .select(
        "line_key, lot_line_id, lot_id, trip_id, trip_name, leg, acquired_at, finalized_at, game, item_type, card_id, product_id, condition_id, psa_grade, sealed_condition, variant_edition, name, english_name, set_code, card_number, image_url, quantity, qty_remaining, qty_sold, lifecycle_status, direct_purchase_cost_usd, acquisition_cost_alloc_usd, landed_cost_usd, trip_overhead_alloc_usd, shipment_overhead_alloc_usd, on_hand_cost_usd, gross_usd, sale_expenses_usd, net_proceeds_usd, cogs_usd, profit_usd, allocation_snapshot, finalization_snapshot, sale_activity",
      )
      .order("acquired_at", { ascending: false })
      .order("line_key")
      .limit(1000);
    if (tripId != null) query = query.eq("trip_id", tripId);
    const [{ data, error: queryError }, keys] = await Promise.all([
      query,
      fetchJapanSaleKeys(supabase).catch(() => null),
    ]);
    setJapanKeys(keys);
    if (queryError) {
      setRows([]);
      setError(queryError.message);
    } else {
      setRows((data as InventoryEconomicsRow[] | null) ?? []);
    }
    setLoading(false);
  }, [tripId]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase(language);
    return rows.filter((row) => {
      if (status !== "all" && row.lifecycle_status !== status) return false;
      if (!needle) return true;
      return [
        row.name,
        row.english_name,
        row.set_code,
        row.card_number,
        row.trip_name,
      ].some((value) =>
        value?.toLocaleLowerCase(language).includes(needle)
      );
    });
  }, [language, rows, search, status]);
  const totals = useMemo(
    () => inventoryEconomicsTotals(filtered),
    [filtered],
  );
  const splitOf = useCallback(
    (row: InventoryEconomicsRow) => (japanKeys ? splitLine(row, japanKeys) : null),
    [japanKeys],
  );
  // The filtered lines' copies sold in Japan: their net proceeds and margin,
  // kept out of the net proceeds and real profit sold for dollars.
  const japanTotals = useMemo(() => {
    if (!japanKeys) return null;
    let net = 0;
    let profit = 0;
    for (const row of filtered) {
      const split = splitLine(row, japanKeys);
      net += split.japanNet;
      profit += split.japanProfit;
    }
    return { net: Math.round(net * 100) / 100, profit: Math.round(profit * 100) / 100 };
  }, [filtered, japanKeys]);

  // The three figures, for the filtered lines: purchase cost, overhead share
  // (trip travel and shipment costs), and the real profit of what sold; the
  // unsold copies show the cost they carry instead. Net proceeds and real
  // profit count only the copies sold for dollars; the copies sold in Japan
  // have their own tile: their release is per trip (trip P&L), not here.
  // Unknown (a dash) when the sales made
  // in Japan could not be read.
  const summary = [
    ["figures.purchaseCost", totals.purchaseCostUsd, "figures.purchaseCostHint"],
    ["figures.overheadShare", totals.overheadShareUsd, "figures.overheadShareHint"],
    ["figures.carries", totals.onHandCostUsd, "figures.carriesHint"],
    ["inventoryEconomics.netProceedsDollars", japanTotals ? totals.netProceedsUsd - japanTotals.net : null, null],
    ["inventoryEconomics.realProfitDollars", japanTotals ? totals.realProfitUsd - japanTotals.profit : null, "figures.realProfitHint"],
  ] as const;

  const selectedSplit = selected ? splitOf(selected) : null;
  // The detail's real profit: unknown (a dash) when the sales made in Japan
  // could not be read and copies have sold, never profit_usd with them in.
  const selectedProfit = !selected ? null
    : selectedSplit ? selectedSplit.dollarProfit
    : Number(selected.qty_sold) > 0 ? null
    : Number(selected.profit_usd);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-semibold">
          {t("inventoryEconomics.title")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("inventoryEconomics.help")}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6" data-testid="economics-summary">
        {summary.map(([key, value, hint]) => (
          <Card key={key} size="sm">
            <CardContent className="p-3" title={value == null ? t("figures.japanUnknown") : hint ? t(hint) : undefined}>
              <div className="text-[11px] text-muted-foreground">
                {t(key)}
              </div>
              <div className="font-semibold tabular-nums">{value == null ? "-" : money(value)}</div>
            </CardContent>
          </Card>
        ))}
        <Card size="sm" className="border border-dashed border-sky-600/60 bg-sky-600/5 ring-0">
          <CardContent className="p-3" title={japanTotals ? t("figures.japanStockHint") : t("figures.japanUnknown")}>
            <div className="text-[11px] text-muted-foreground">{t("figures.japanStock")}</div>
            <div className="font-semibold tabular-nums">{japanTotals ? money(japanTotals.profit) : "-"}</div>
            {japanTotals && (
              <div className="text-[10px] text-muted-foreground">
                {t("inventoryEconomics.japanStockNote", { net: money(japanTotals.net) })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("inventoryEconomics.search")}
          className="min-h-11 sm:min-h-9 sm:max-w-sm"
        />
        <div className="flex gap-1 overflow-x-auto">
          {STATUS_FILTERS.map((value) => (
            <Button
              key={value}
              variant={status === value ? "default" : "outline"}
              size="sm"
              className="min-h-11 shrink-0 sm:min-h-9"
              onClick={() => setStatus(value)}
            >
              {t(
                value === "all"
                  ? "inventoryEconomics.status.all"
                  : statusKey(value),
              )}
            </Button>
          ))}
        </div>
      </div>

      {error && (
        <p className="text-sm text-destructive">
          {t("cardBrowser.error", { message: error })}
        </p>
      )}

      <div className="hidden overflow-x-auto rounded-md border md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("trips.item")}</TableHead>
              <TableHead>{t("inventoryEconomics.status")}</TableHead>
              <TableHead className="text-right" title={t("figures.purchaseCostHint")}>
                {t("figures.purchaseCost")}
              </TableHead>
              <TableHead className="text-right" title={t("figures.overheadShareHint")}>
                {t("figures.overheadShare")}
              </TableHead>
              <TableHead className="text-right">
                {t("inventoryEconomics.netProceeds")}
              </TableHead>
              <TableHead className="text-right" title={t("inventoryEconomics.profitOrCarriesHint")}>
                {t("inventoryEconomics.profitOrCarries")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((row) => (
              <TableRow
                key={row.line_key}
                className="cursor-pointer"
                onClick={() => setSelected(row)}
              >
                <TableCell>
                  <div className="font-medium">
                    {language === "en" && row.english_name
                      ? row.english_name
                      : row.name}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {[row.set_code, row.card_number, itemAxes(row)]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </TableCell>
                <TableCell>{t(statusKey(row.lifecycle_status))}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {money(purchaseCostOf(row))}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {money(overheadShareOf(row))}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {money(row.net_proceeds_usd)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <ProfitOrCarries row={row} split={splitOf(row)} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="space-y-2 md:hidden">
        {filtered.map((row) => (
          <button
            key={row.line_key}
            onClick={() => setSelected(row)}
            className="flex min-h-11 w-full items-center gap-3 rounded-md border p-2 text-left"
          >
            {row.image_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={row.image_url}
                alt=""
                className="h-14 w-10 shrink-0 rounded object-cover"
              />
            ) : (
              <span className="flex h-14 w-10 shrink-0 items-center justify-center rounded bg-muted">
                <ImageOff className="size-4 text-muted-foreground" />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                {language === "en" && row.english_name
                  ? row.english_name
                  : row.name}
              </span>
              <span className="block text-xs text-muted-foreground">
                {t(statusKey(row.lifecycle_status))}
                {" · "}
                {row.qty_remaining}/{row.quantity} {t("inventoryEconomics.onHandQty")}
              </span>
            </span>
            <span className="max-w-[60%] shrink-0 text-right text-xs tabular-nums">
              <span className="block">{t("figures.purchaseCost")} {money(purchaseCostOf(row))}</span>
              <span className="block text-muted-foreground">{t("figures.overheadShare")} {money(overheadShareOf(row))}</span>
              <ProfitOrCarries row={row} split={splitOf(row)} />
            </span>
          </button>
        ))}
      </div>

      {!loading && filtered.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {t("inventoryEconomics.empty")}
        </p>
      )}
      {loading && (
        <p className="text-sm text-muted-foreground">
          {t("common.loading")}
        </p>
      )}

      <Sheet
        open={selected != null}
        onOpenChange={(open) => !open && setSelected(null)}
      >
        <SheetContent className="data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:w-[36rem] data-[side=right]:sm:max-w-[36rem]">
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle>
                  {language === "en" && selected.english_name
                    ? selected.english_name
                    : selected.name}
                </SheetTitle>
                <SheetDescription>
                  {[
                    selected.set_code,
                    selected.card_number,
                    itemAxes(selected),
                    selected.trip_name,
                  ].filter(Boolean).join(" · ")}
                </SheetDescription>
              </SheetHeader>
              <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-6">
                <section>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {t("inventoryEconomics.lifecycle")}
                  </h3>
                  <div className="grid grid-cols-2 gap-2 rounded-md border p-3 text-sm">
                    <div>{t("inventoryEconomics.status")}</div>
                    <div className="text-right">
                      {t(statusKey(selected.lifecycle_status))}
                    </div>
                    <div>{t("inventoryEconomics.purchasedQty")}</div>
                    <div className="text-right">{selected.quantity}</div>
                    <div>{t("inventoryEconomics.soldQty")}</div>
                    <div className="text-right">{selected.qty_sold}</div>
                    <div>{t("inventoryEconomics.onHand")}</div>
                    <div className="text-right">{selected.qty_remaining}</div>
                  </div>
                </section>

                <section>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {t("inventoryEconomics.basis")}
                  </h3>
                  <div className="space-y-1 rounded-md border p-3 text-sm">
                    <div className="grid grid-cols-[1rem_minmax(0,1fr)_auto] gap-x-2">
                      <span aria-hidden="true" />
                      <span>{t("inventoryEconomics.direct")}</span>
                      <span className="tabular-nums">
                        {money(selected.direct_purchase_cost_usd)}
                      </span>
                      <span aria-hidden="true">+</span>
                      <span>{t("inventoryEconomics.acquisition")}</span>
                      <span className="tabular-nums">
                        {money(selected.acquisition_cost_alloc_usd)}
                      </span>
                      <span aria-hidden="true">=</span>
                      <span className="font-semibold" title={t("figures.purchaseCostHint")}>
                        {t("figures.purchaseCost")}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {money(purchaseCostOf(selected))}
                      </span>
                    </div>
                    <div className="mt-2 flex justify-between border-t pt-2" title={t("figures.overheadShareHint")}>
                      <span>{t("figures.overheadShare")}</span>
                      <span className="tabular-nums">
                        {money(overheadShareOf(selected))}
                      </span>
                    </div>
                    <div className="flex justify-between text-muted-foreground" title={t("figures.carriesHint")}>
                      <span>{t("figures.carries")} ({selected.qty_remaining} {t("inventoryEconomics.onHandQty")})</span>
                      <span className="tabular-nums">
                        {money(selected.on_hand_cost_usd)}
                      </span>
                    </div>
                  </div>
                </section>

                <section>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {t("inventoryEconomics.realized")}
                  </h3>
                  <div className="space-y-1 rounded-md border p-3 text-sm">
                    <div className="grid grid-cols-[1rem_minmax(0,1fr)_auto] gap-x-2">
                      <span aria-hidden="true" />
                      <span>{t("inventoryEconomics.gross")}</span>
                      <span className="tabular-nums">
                        {money(selected.gross_usd)}
                      </span>
                      <span aria-hidden="true">-</span>
                      <span>{t("inventoryEconomics.saleExpenses")}</span>
                      <span className="tabular-nums">
                        {money(selected.sale_expenses_usd)}
                      </span>
                      <span aria-hidden="true">=</span>
                      <span className="font-semibold">
                        {t("inventoryEconomics.netProceeds")}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {money(selected.net_proceeds_usd)}
                      </span>
                      <span aria-hidden="true">-</span>
                      <span>{t("inventoryEconomics.soldPurchaseCost")}</span>
                      <span className="tabular-nums">
                        {money(Number(selected.cogs_usd) - soldOverheadOf(selected))}
                      </span>
                      <span aria-hidden="true">-</span>
                      <span>{t("inventoryEconomics.soldOverheadShare")}</span>
                      <span className="tabular-nums">
                        {money(soldOverheadOf(selected))}
                      </span>
                      <span aria-hidden="true">=</span>
                      {selectedSplit && selectedSplit.japanQty > 0 ? (
                        <>
                          <span className="font-semibold">
                            {t("inventoryEconomics.afterCosts")}
                          </span>
                          <span className="font-semibold tabular-nums">
                            {money(selected.profit_usd)}
                          </span>
                          <span aria-hidden="true">-</span>
                          <span title={t("figures.japanStockHint")}>
                            {t("figures.japanStock")}
                          </span>
                          <span className="tabular-nums">
                            {money(selectedSplit.japanProfit)}
                          </span>
                          <span aria-hidden="true">=</span>
                        </>
                      ) : null}
                      <span className="font-semibold" title={selectedProfit == null ? t("figures.japanUnknown") : t("figures.realProfitHint")}>
                        {selectedSplit && selectedSplit.japanQty > 0 ? t("inventoryEconomics.realProfitDollars") : t("figures.realProfit")}
                      </span>
                      <span className={`font-semibold tabular-nums ${
                        selectedProfit != null && selectedProfit < 0
                          ? "text-destructive"
                          : ""
                      }`} title={selectedProfit == null ? t("figures.japanUnknown") : undefined}>
                        {selectedProfit == null ? "-" : money(selectedProfit)}
                      </span>
                    </div>
                    {selected.sale_activity.some(
                      (activity) => activity.sale_group != null,
                    ) && (
                      <p className="mt-2 border-t pt-2 text-xs text-muted-foreground">
                        {t("inventoryEconomics.allocatedEstimate")}
                      </p>
                    )}
                  </div>
                </section>

                {selected.sale_activity.length > 0 && (
                  <section>
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {t("inventoryEconomics.saleActivity")}
                    </h3>
                    <div className="space-y-2">
                      {selected.sale_activity.map((activity, index) => (
                        <div
                          key={`${activity.sale_id}-${index}`}
                          className="rounded-md border p-3 text-xs"
                        >
                          <div className="flex justify-between">
                            <span>{activity.sold_at} · ×{activity.quantity}</span>
                            <span className="tabular-nums" title={t("inventoryEconomics.afterPurchaseCostHint")}>
                              {t("inventoryEconomics.afterPurchaseCost")} {money(activity.profit_usd)}
                              {japanKeys?.has(saleKey(selected.game, Number(activity.sale_id))) && <JapanStockChip />}
                            </span>
                          </div>
                          <div className="mt-1 text-muted-foreground">
                            {t("inventoryEconomics.gross")} {money(activity.gross_usd)}
                            {" · "}
                            {t("inventoryEconomics.saleExpenses")} {money(activity.expenses_usd)}
                            {" · "}
                            {t("figures.purchaseCost")} {money(activity.cogs_usd)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
