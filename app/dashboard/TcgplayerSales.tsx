"use client";

import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate } from "@/lib/dates";
import { useLanguage } from "./LanguageContext";
import { formatJpy, formatUsd } from "@/lib/money";
import { useTranslation } from "@/lib/i18n";
import { useCurrency } from "./CurrencyContext";
import {
  SALES_GATE_DAYS,
  SALES_GATE_MIN,
  SALES_WINDOW_DAYS,
  summarizeTcgSales,
  type TcgSaleBucket,
  type TcgSaleRow,
} from "./tcgplayer-sales";

// How many sale buckets show before "Show all".
const RECENT_SHOWN = 6;

// A Pokemon card's TCGplayer sales in every condition (backend
// pokemon_tcgplayer_sales_v). The listing tables show a TCGplayer sold price
// only for a condition with 3 sales in 60 days; this lists the sales
// themselves, marking a condition under that bar as thin, so a card that
// sells a copy a month still shows what it sold for. Reference only: nothing
// here feeds a price or an ROI.
export function TcgplayerSales({ rows }: { rows: TcgSaleRow[] | null }) {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const { displayCurrency, convertPrice } = useCurrency();
  const [showAll, setShowAll] = useState(false);
  // The day the panel opened; a card left open overnight keeps its window.
  const [asOf] = useState(() => new Date());
  const summary = useMemo(() => (rows ? summarizeTcgSales(rows, asOf) : null), [rows, asOf]);

  // null: the read failed or the view is not there yet. Say nothing rather
  // than claim the card never sold.
  if (!summary) return null;

  const money = (usd: number) => {
    if (displayCurrency === "JPY") return formatJpy(convertPrice(usd, "USD").price);
    return formatUsd(usd);
  };
  const range = (low: number, high: number) => (high > low ? `${money(low)} - ${money(high)}` : money(low));
  const day = (iso: string) => formatDate(iso, language);
  const anyThin = summary.conditions.some((c) => c.thin);
  const buckets = showAll ? summary.buckets : summary.buckets.slice(0, RECENT_SHOWN);

  return (
    <section className="min-w-0 pt-4" aria-labelledby="tcgplayer-sales-heading">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h3 id="tcgplayer-sales-heading" className="text-sm font-medium">
          {t("tcgSales.title")}
        </h3>
        <span className="text-xs text-muted-foreground">{t("tcgSales.window", { days: SALES_WINDOW_DAYS })}</span>
      </div>

      {summary.conditions.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("tcgSales.none", { days: SALES_WINDOW_DAYS })}</p>
      ) : (
        <>
          {anyThin && (
            <p className="mb-2 text-xs text-muted-foreground">
              {t("tcgSales.thinNote", { min: SALES_GATE_MIN, days: SALES_GATE_DAYS })}
            </p>
          )}
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("modal.condition")}</TableHead>
                  <TableHead>{t("tcgSales.salesIn", { days: SALES_GATE_DAYS })}</TableHead>
                  <TableHead>{t("tcgSales.lastSale")}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t("tcgSales.range")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summary.conditions.map((c) => (
                  <TableRow key={c.condition}>
                    <TableCell className="font-medium">{conditionLabel(c.condition, t)}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5 tabular-nums">
                        {c.sales60d}
                        {c.thin && (
                          <Badge
                            variant="outline"
                            className="h-auto border-amber-500/60 px-1.5 py-px text-xs font-normal text-amber-700 dark:text-amber-300"
                            title={t("tcgSales.thinTitle", { min: SALES_GATE_MIN, days: SALES_GATE_DAYS })}
                          >
                            {t("tcgSales.thin")}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="tabular-nums">{range(c.last.low, c.last.high)}</div>
                      <div className="text-xs text-muted-foreground">{day(c.last.date)}</div>
                    </TableCell>
                    <TableCell className="hidden tabular-nums sm:table-cell">{range(c.low, c.high)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <h4 className="mb-1 mt-3 text-xs font-medium text-muted-foreground">{t("tcgSales.recent")}</h4>
          <ul className="space-y-0.5 text-sm">
            {buckets.map((b) => (
              <SaleLine key={`${b.date}|${b.condition}`} bucket={b} day={day} range={range} t={t} />
            ))}
          </ul>
          {summary.buckets.length > RECENT_SHOWN && (
            <button
              type="button"
              onClick={() => setShowAll(!showAll)}
              className="mt-1 min-h-11 text-xs font-medium text-primary underline-offset-2 hover:underline sm:min-h-0"
            >
              {showAll ? t("tcgSales.showFewer") : t("tcgSales.showAll", { count: summary.buckets.length })}
            </button>
          )}
          <p className="mt-1 text-xs text-muted-foreground">{t("tcgSales.bucketNote")}</p>
        </>
      )}
    </section>
  );
}

type T = ReturnType<typeof useTranslation>["t"];

function conditionLabel(code: string, t: T): string {
  return code === "DAMAGED" ? t("tcgSales.damaged") : code;
}

function SaleLine({
  bucket,
  day,
  range,
  t,
}: {
  bucket: TcgSaleBucket;
  day: (iso: string) => string;
  range: (low: number, high: number) => string;
  t: T;
}) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-2">
      <span className="w-28 shrink-0 text-xs text-muted-foreground">{day(bucket.date)}</span>
      <span className="w-16 shrink-0 font-medium">{conditionLabel(bucket.condition, t)}</span>
      <span className="tabular-nums">
        {bucket.copies > 1 && `${bucket.copies} × `}
        {range(bucket.low, bucket.high)}
      </span>
    </li>
  );
}
