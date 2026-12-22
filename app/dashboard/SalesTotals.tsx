"use client";

// The total under a sales history (All sales, the trip Sales tab): the sales
// made for dollars, with each figure naming its stage, and apart from them the
// sales made in Japan, never added in: their yen bought Japanese stock, and
// their margin is released per trip as that stock sells, in the trip P&L
// (japan-stock.ts, docs/real_profit.md).
import { useTranslation } from "@/lib/i18n";
import { formatUsdWhole } from "@/lib/money";
import type { SplitTotals } from "./sale-trip-overhead";

/** The mark on a sale made in Japan, where a real profit would otherwise be. */
export function JapanStockChip() {
  const { t } = useTranslation();
  return (
    <span
      className="ml-1 inline-block rounded border border-sky-600/60 px-1 align-middle text-[10px] font-normal leading-4 text-sky-700 dark:text-sky-400"
      title={t("figures.japanStockHint")}
    >
      {t("figures.japanStockShort")}
    </span>
  );
}

export function SalesTotals({ totals }: { totals: SplitTotals }) {
  const { t } = useTranslation();
  const { dollars, japan } = totals;
  return (
    <div className="min-w-0 space-y-0.5" data-testid="sales-totals">
      <p className="text-sm font-medium">
        {t(dollars.figures.overheadKnown ? "sales.totalSummary" : "sales.totalSummaryBeforeTravel", {
          gross: formatUsdWhole(dollars.gross),
          cost: formatUsdWhole(dollars.figures.purchaseCost),
          overhead: formatUsdWhole(dollars.figures.overheadShare ?? 0),
          profit: formatUsdWhole(dollars.figures.realProfit),
        })}
      </p>
      {japan.count > 0 && (
        <p className="text-xs text-muted-foreground" title={t("figures.japanStockHint")} data-testid="sales-totals-japan">
          {t(japan.figures.overheadKnown ? "sales.japanStockSummary" : "sales.japanStockSummaryBeforeTravel", {
            gross: formatUsdWhole(japan.gross),
            profit: formatUsdWhole(japan.figures.realProfit),
          })}
        </p>
      )}
    </div>
  );
}
