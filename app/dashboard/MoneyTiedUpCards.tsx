"use client";

// The money-tied-up cards on Finances -> Business Health: how much of the
// operator's money is still in unsold stock and how fast it comes back. Data
// comes from the backend 000729 views through BusinessHealthSection; these
// components only lay it out. See docs/business_health.md.
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import type { TranslationKey } from "@/lib/i18n";
import { formatUsdWhole } from "@/lib/money";
import {
  OLD_STOCK_TARGET,
  formatAxisUsd,
  formatShare,
  latestTripBands,
  niceAxis,
  num,
  numOrNull,
  oldStockStatus,
  tiedUpState,
  tripsToShow,
  weeksInOrder,
  type PriceBandRow,
  type StockTurnoverRow,
  type TripCapitalRow,
  type WeeklyTurnoverRow,
} from "@/lib/business-health";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";

const usd = (n: number) => formatUsdWhole(n);

// A thin horizontal meter: the filled share on a track one step off the card.
function Meter({ share, className, label }: { share: number | null; className: string; label: string }) {
  const width = Math.max(0, Math.min(1, share ?? 0)) * 100;
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(width)}
    >
      <div className={`h-full rounded-full ${className}`} style={{ width: `${width}%` }} />
    </div>
  );
}

function TiedUpValue({ trip }: { trip: TripCapitalRow }) {
  const { t } = useTranslation();
  const state = tiedUpState(trip);
  if (state === "paid_back") {
    return (
      <span className="text-emerald-600 dark:text-emerald-400">
        {t("finances.healthCapitalPaidBack")} +{usd(-num(trip.tied_up_usd))}
      </span>
    );
  }
  if (state === "loss") {
    return (
      <span className="text-amber-600 dark:text-amber-400">
        {usd(num(trip.tied_up_usd))}
        <span className="block text-[10px]">{t("finances.healthCapitalNoStockLeft")}</span>
      </span>
    );
  }
  return <span className="font-medium">{usd(num(trip.tied_up_usd))}</span>;
}

function StockSold({ trip }: { trip: TripCapitalRow }) {
  const { t } = useTranslation();
  const share = numOrNull(trip.sold_cost_share);
  if (share == null) return <span className="text-muted-foreground">-</span>;
  return (
    <div>
      <div className="flex items-center gap-2">
        <span className="w-10 shrink-0 text-right tabular-nums">{formatShare(share, 0)}</span>
        <Meter share={share} className="bg-primary" label={t("finances.healthCapitalStockSold")} />
      </div>
      <div className="mt-0.5 text-[10px] text-muted-foreground">
        {t("finances.healthCapitalUnsold", { amount: usd(num(trip.on_hand_cost_usd)) })}
        {num(trip.written_off_cost_usd) > 0
          ? ` · ${t("finances.healthCapitalWrittenOff", { amount: usd(num(trip.written_off_cost_usd)) })}`
          : null}
      </div>
    </div>
  );
}

function MoneyInSplit({ trip }: { trip: TripCapitalRow }) {
  const { t } = useTranslation();
  return (
    <span className="block text-[10px] text-muted-foreground">
      {t("finances.healthCapitalInSplit", {
        export: usd(num(trip.export_cost_usd)),
        tripCosts: usd(num(trip.expenses_usd)),
        topup: usd(num(trip.import_topup_usd)),
      })}
    </span>
  );
}

const endedText = (trip: TripCapitalRow, t: ReturnType<typeof useTranslation>["t"]) =>
  trip.days_since_end == null ? "-" : t("finances.healthCapitalDaysAgo", { days: trip.days_since_end });

export function TripCapitalCard({ rows }: { rows: TripCapitalRow[] }) {
  const { t } = useTranslation();
  const trips = tripsToShow(rows);
  if (trips.length === 0) return null;
  return (
    <Card data-testid="trip-capital-card">
      <CardHeader className="pb-2"><CardTitle className="text-sm">{t("finances.healthCapitalTitle")}</CardTitle></CardHeader>
      <CardContent>
        {/* Phone: one block per trip, with what is still tied up first. */}
        <ul className="divide-y sm:hidden">
          {trips.map((trip) => (
            <li key={trip.trip_id} className="space-y-1.5 py-2 text-xs" data-testid={`trip-capital-phone-${trip.trip_id}`}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 font-medium">{trip.trip_name}</span>
                <span className="shrink-0 text-muted-foreground">{endedText(trip, t)}</span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-muted-foreground">{t("finances.healthCapitalTiedUp")}</span>
                <span className="text-right text-sm tabular-nums"><TiedUpValue trip={trip} /></span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-muted-foreground">{t("finances.healthCapitalMoneyIn")}</span>
                <span className="text-right tabular-nums">{usd(num(trip.money_in_usd))}<MoneyInSplit trip={trip} /></span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-muted-foreground">{t("finances.healthCapitalBack")}</span>
                <span className="tabular-nums">{usd(num(trip.money_back_usd))}</span>
              </div>
              <div className="grid grid-cols-[auto_1fr] items-baseline gap-2">
                <span className="text-muted-foreground">{t("finances.healthCapitalStockSold")}</span>
                <StockSold trip={trip} />
              </div>
            </li>
          ))}
        </ul>
        {/* From the sm width up: one row per trip. */}
        <div className="hidden overflow-x-auto sm:block">
          <Table>
            <TableHeader><TableRow>
              <TableHead>{t("finances.healthTrip")}</TableHead>
              <TableHead className="text-right">{t("finances.healthCapitalMoneyIn")}</TableHead>
              <TableHead className="text-right">{t("finances.healthCapitalBack")}</TableHead>
              <TableHead className="text-right">{t("finances.healthCapitalTiedUp")}</TableHead>
              <TableHead className="min-w-32">{t("finances.healthCapitalStockSold")}</TableHead>
              <TableHead className="text-right">{t("finances.healthCapitalEnded")}</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {trips.map((trip) => (
                <TableRow key={trip.trip_id} data-testid={`trip-capital-${trip.trip_id}`}>
                  <TableCell className="text-xs">{trip.trip_name}</TableCell>
                  <TableCell className="text-right tabular-nums text-xs">
                    {usd(num(trip.money_in_usd))}
                    <MoneyInSplit trip={trip} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-xs">{usd(num(trip.money_back_usd))}</TableCell>
                  <TableCell className="text-right tabular-nums text-xs"><TiedUpValue trip={trip} /></TableCell>
                  <TableCell className="text-xs"><StockSold trip={trip} /></TableCell>
                  <TableCell className="text-right tabular-nums text-xs">{endedText(trip, t)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{t("finances.healthCapitalNote")}</p>
      </CardContent>
    </Card>
  );
}

function StatTile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="min-w-0 rounded-md border bg-muted/20 p-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      <div className="text-[10px] text-muted-foreground">{note}</div>
    </div>
  );
}

const weekLabel = (isoDate: string) => isoDate.slice(5).replace("-", "/");

export function WeeklyTurnoverCard({ weeks, stock }: { weeks: WeeklyTurnoverRow[]; stock: StockTurnoverRow | null }) {
  const { t } = useTranslation();
  if (weeks.length === 0) return null;
  const ordered = weeksInOrder(weeks);
  const { top, ticks } = niceAxis(Math.max(...ordered.map((week) => num(week.cogs_usd))));
  const weeksText = (value: number | null | undefined) =>
    value == null ? "-" : t("finances.healthWeeksValue", { weeks: num(value).toFixed(1) });

  return (
    <Card data-testid="weekly-turnover-card">
      <CardHeader className="pb-2"><CardTitle className="text-sm">{t("finances.healthTurnoverTitle")}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {stock ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <StatTile
              label={t("finances.healthWeeksOfStock")}
              value={weeksText(numOrNull(stock.weeks_of_stock))}
              note={t("finances.healthWeeksAllNote")}
            />
            <StatTile
              label={t("finances.healthWeeksImport")}
              value={weeksText(numOrNull(stock.import_weeks_of_stock))}
              note={t("finances.healthWeeksImportNote")}
            />
            <StatTile
              label={t("finances.healthWeeklyPace")}
              value={usd(num(stock.weekly_cogs_pace_usd))}
              note={t("finances.healthWeeklyPaceNote")}
            />
          </div>
        ) : null}

        <figure className="min-w-0" aria-label={t("finances.healthTurnoverChartLabel")}>
          <div className="flex gap-1">
            <div className="relative h-40 w-10 shrink-0 text-[10px] tabular-nums text-muted-foreground" aria-hidden="true">
              {ticks.map((value) => (
                <span key={value} className="absolute right-1 translate-y-1/2" style={{ bottom: `${(value / top) * 100}%` }}>
                  {formatAxisUsd(value)}
                </span>
              ))}
            </div>
            <div className="relative h-40 min-w-0 flex-1">
              {ticks.map((value) => (
                <div key={value} className="absolute inset-x-0 border-t border-border" style={{ bottom: `${(value / top) * 100}%` }} aria-hidden="true" />
              ))}
              <ul className="absolute inset-0 flex items-end">
                {ordered.map((week) => {
                  const cogs = num(week.cogs_usd);
                  const imported = num(week.import_cogs_usd);
                  const exported = num(week.export_cogs_usd);
                  const title = t("finances.healthTurnoverBarTitle", {
                    week: week.week_start,
                    cogs: usd(cogs),
                    import: usd(imported),
                    export: usd(exported),
                    net: usd(num(week.net_proceeds_usd)),
                  }) + (week.is_current_week ? ` (${t("finances.healthTurnoverPartial")})` : "");
                  return (
                    <li
                      key={week.week_start}
                      className="flex h-full min-w-0 flex-1 items-end justify-center rounded-sm px-px hover:bg-muted/40"
                      title={title}
                      aria-label={title}
                      data-testid={`turnover-week-${week.week_start}`}
                    >
                      <div
                        className={`flex w-full max-w-6 flex-col justify-end gap-0.5 ${week.is_current_week ? "opacity-50" : ""}`}
                        style={{ height: `${(cogs / top) * 100}%` }}
                      >
                        {exported > 0 ? (
                          <div className="min-h-px rounded-t-[4px] bg-sky-600" style={{ flex: `${exported} 1 0px` }} />
                        ) : null}
                        {imported > 0 ? (
                          <div
                            className={`min-h-px bg-primary ${exported > 0 ? "" : "rounded-t-[4px]"}`}
                            style={{ flex: `${imported} 1 0px` }}
                          />
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
          <div className="ml-11 flex text-[10px] tabular-nums text-muted-foreground" aria-hidden="true">
            {ordered.map((week, index) => (
              <span
                key={week.week_start}
                className={`min-w-0 flex-1 text-center ${(ordered.length - 1 - index) % 2 === 0 ? "" : "invisible sm:visible"}`}
              >
                {weekLabel(week.week_start)}
              </span>
            ))}
          </div>
          <figcaption className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-sm bg-primary" />{t("finances.healthTurnoverImport")}</span>
            <span className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-sm bg-sky-600" />{t("finances.healthTurnoverExport")}</span>
            <span className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-sm bg-primary opacity-50" />{t("finances.healthTurnoverPartial")}</span>
          </figcaption>
        </figure>

        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">{t("finances.healthTurnoverTable")}</summary>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow>
                <TableHead>{t("finances.healthWeek")}</TableHead>
                <TableHead className="text-right">{t("finances.healthCostSold")}</TableHead>
                <TableHead className="text-right">{t("finances.healthTurnoverExport")}</TableHead>
                <TableHead className="text-right">{t("finances.healthNetProceeds")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {[...ordered].reverse().map((week) => (
                  <TableRow key={week.week_start}>
                    <TableCell className="text-xs">
                      {week.week_start}{week.is_current_week ? ` (${t("finances.healthTurnoverPartial")})` : ""}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-xs">{usd(num(week.cogs_usd))}</TableCell>
                    <TableCell className="text-right tabular-nums text-xs">{usd(num(week.export_cogs_usd))}</TableCell>
                    <TableCell className="text-right tabular-nums text-xs">{usd(num(week.net_proceeds_usd))}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </details>
        <p className="text-xs text-muted-foreground">{t("finances.healthTurnoverNote")}</p>
      </CardContent>
    </Card>
  );
}

export function OldStockCard({ stock }: { stock: StockTurnoverRow | null }) {
  const { t } = useTranslation();
  if (!stock) return null;
  const share = numOrNull(stock.old_stock_share);
  const status = oldStockStatus(share);
  // The scale runs to twice the target, so the target sits mid-track and a
  // share well over it fills the bar rather than shrinking the marker away.
  const scaleTop = OLD_STOCK_TARGET * 2;
  const within = status === "within";
  return (
    <Card data-testid="old-stock-card">
      <CardHeader className="pb-2"><CardTitle className="text-sm">{t("finances.healthOldStockTitle")}</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-xl font-semibold tabular-nums">{formatShare(share)}</span>
          <span className="text-xs text-muted-foreground">{t("finances.healthOldStockShare")}</span>
        </div>
        <div className="relative">
          <Meter
            share={share == null ? 0 : share / scaleTop}
            className={within ? "bg-emerald-500" : "bg-amber-500"}
            label={t("finances.healthOldStockTitle")}
          />
          <div
            className="absolute -top-1 h-3.5 w-0.5 rounded-full bg-foreground"
            style={{ left: `calc(${(OLD_STOCK_TARGET / scaleTop) * 100}% - 1px)` }}
            aria-hidden="true"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          {status === "unknown" ? <span className="text-muted-foreground">-</span> : (
            <span className={`flex items-center gap-1 ${within ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>
              {within ? <CheckCircle2 className="size-3.5" aria-hidden="true" /> : <AlertTriangle className="size-3.5" aria-hidden="true" />}
              {t(within ? "finances.healthOldStockWithin" : "finances.healthOldStockOver")}
            </span>
          )}
          <span className="text-muted-foreground">{t("finances.healthOldStockTarget", { target: formatShare(OLD_STOCK_TARGET, 0) })}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("finances.healthOldStockAmounts", {
            old: usd(num(stock.old_stock_cost_usd)),
            total: usd(num(stock.on_hand_cost_usd)),
          })}
        </p>
      </CardContent>
    </Card>
  );
}

const BAND_KEYS: Record<number, TranslationKey> = {
  1: "finances.healthBand1",
  2: "finances.healthBand2",
  3: "finances.healthBand3",
  4: "finances.healthBand4",
  5: "finances.healthBand5",
};

export function PriceBandCard({ rows }: { rows: PriceBandRow[] }) {
  const { t } = useTranslation();
  const latest = latestTripBands(rows);
  if (!latest) return null;
  return (
    <Card data-testid="price-band-card">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">{t("finances.healthBandsTitle")}</CardTitle>
        <p className="text-xs text-muted-foreground">{t("finances.healthBandsTrip", { trip: latest.tripName })}</p>
      </CardHeader>
      <CardContent className="space-y-2">
        <ul className="space-y-2">
          {latest.bands.map((band) => {
            const share = numOrNull(band.sold_cost_share);
            const label = BAND_KEYS[band.band_order] ? t(BAND_KEYS[band.band_order]) : band.band_label;
            return (
              <li key={band.band_order} className="grid grid-cols-[4.5rem_1fr_3rem] items-center gap-2 text-xs" data-testid={`price-band-${band.band_order}`}>
                <span className="tabular-nums">{label}</span>
                <div className="min-w-0">
                  <Meter share={share} className="bg-primary" label={label} />
                  <div className="mt-0.5 text-[10px] text-muted-foreground">
                    {t("finances.healthBandSold", { sold: usd(num(band.cost_sold_usd)), cost: usd(num(band.cost_usd)) })}
                    {num(band.written_off_cost_usd) > 0
                      ? ` · ${t("finances.healthBandWrittenOff", { amount: usd(num(band.written_off_cost_usd)) })}`
                      : null}
                  </div>
                </div>
                <span className="text-right tabular-nums">{formatShare(share, 0)}</span>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted-foreground">{t("finances.healthBandsNote")}</p>
      </CardContent>
    </Card>
  );
}
