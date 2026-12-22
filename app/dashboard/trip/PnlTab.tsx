"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useTranslation } from "@/lib/i18n";
import { formatUsd } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fetchJapanRelease, japanMarginOfTrip, tripRelease, type LegAmounts, type TripRelease } from "../japan-stock";

interface Pnl {
  import_lot_cost_usd: number;
  import_realized_margin_usd: number;
  import_unrealized_cost_usd: number;
  export_lot_cost_usd: number;
  export_realized_margin_usd: number;
  export_unrealized_cost_usd: number;
  expenses_usd: number;
  realized_net_usd: number;
  net_cash_usd: number;
}
interface TripCapital {
  trip_id: number;
  capital_invested_usd: number;
  cumulative_invested_usd: number;
}

const cents = (n: number) => Math.round(n * 100) / 100;
const percent = (share: number) => `${Math.round(share * 100)}%`;

// One figure. A null value could not be worked out (the sales made in Japan
// could not be read) and shows a dash, never the figure it would replace.
function Stat({ label, value, hint, strong, note }: { label: string; value: number | null; hint?: string; strong?: boolean; note?: string }) {
  const n = value == null ? null : Number(value);
  return (
    <Card size="sm" className={strong ? "ring-1 ring-primary/40" : undefined}>
      <CardHeader className="pb-1">
        <CardTitle className="text-xs font-medium text-muted-foreground" title={hint}>{label}</CardTitle>
      </CardHeader>
      <CardContent title={hint}>
        <div className={`text-lg font-semibold tabular-nums ${n != null && n < 0 ? "text-destructive" : ""}`}>
          {n == null ? "-" : formatUsd(n)}
        </div>
        {note && <div className="mt-0.5 text-[11px] text-muted-foreground" data-testid="trip-pnl-released">{note}</div>}
      </CardContent>
    </Card>
  );
}

// The trip P&L (get_trip_pnl). Its realized margins add every sale of the
// trip's cards. Real profit counts the sales made for dollars, plus the
// margin of the cards sold in Japan released as the Japanese stock its yen
// bought sells for dollars (pro rata by purchase cost); the rest is shown on
// its own line as still in Japanese stock (japan-stock.ts, docs/real_profit.md).
export default function PnlTab({ tripId }: { tripId: number }) {
  const { t } = useTranslation();
  const [pnl, setPnl] = useState<Pnl | null>(null);
  const [capital, setCapital] = useState<TripCapital | null>(null);
  // undefined while loading, null when it could not be read.
  const [japan, setJapan] = useState<{ legs: LegAmounts; release: TripRelease } | null | undefined>(undefined);

  const fetchPnl = useCallback(async () => {
    const supabase = createClient();
    // All three land together, so real profit never shows before the margin
    // of the cards sold in Japan is known.
    const [{ data, error }, { data: caps }, japanMargin] = await Promise.all([
      supabase.rpc("get_trip_pnl", { p_trip_id: tripId }),
      // Per-trip owner capital injected (needs the whole timeline, so it comes
      // back for every trip; pick this one).
      supabase.rpc("get_trip_capital_invested"),
      fetchJapanRelease(supabase, tripId)
        .then(({ stock, sellThrough }) => ({ legs: japanMarginOfTrip(stock, tripId), release: tripRelease(stock, sellThrough, tripId) }))
        .catch(() => null),
    ]);
    if (!error && data && data.length > 0) setPnl(data[0] as Pnl);
    if (caps) setCapital((caps as TripCapital[]).find((c) => c.trip_id === tripId) ?? null);
    setJapan(japanMargin);
  }, [tripId]);

  useEffect(() => { fetchPnl(); }, [fetchPnl]);

  const known = japan != null;
  const importDollars = pnl && known ? cents(Number(pnl.import_realized_margin_usd) - japan.legs.import) : null;
  const exportDollars = pnl && known ? cents(Number(pnl.export_realized_margin_usd) - japan.legs.export) : null;
  const release = known ? japan.release : null;
  // Realized net less the whole margin sold in Japan, plus the part released.
  const realProfit = pnl && release ? cents(Number(pnl.realized_net_usd) - release.japanMargin + release.released) : null;
  // What real profit includes of the margin sold in Japan: a loss at once,
  // a gain in step with the Japanese stock sold.
  const releasedNote = !release || release.released === 0 ? undefined
    : release.japanMargin < 0 ? t("trips.releasedLossNote", { amount: formatUsd(release.released) })
    : release.soldShare != null ? t("trips.releasedNote", { amount: formatUsd(release.released), share: percent(release.soldShare) })
    : undefined;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="mb-1 text-base font-semibold">{t("trips.pnlTitle")}</h2>
        <p className="mb-3 text-xs text-muted-foreground">{t("trips.pnlRule")}</p>
        {pnl && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="trip-pnl-figures">
            <Stat label={t("trips.importCost")} value={pnl.import_lot_cost_usd} />
            <Stat label={t("trips.importMargin")} value={importDollars} hint={known ? undefined : t("figures.japanUnknown")} />
            <Stat label={t("trips.importUnsold")} value={pnl.import_unrealized_cost_usd} />
            <Stat label={t("trips.tripCosts")} value={pnl.expenses_usd} />
            <Stat label={t("trips.exportCost")} value={pnl.export_lot_cost_usd} />
            <Stat label={t("trips.exportMargin")} value={exportDollars} hint={known ? undefined : t("figures.japanUnknown")} />
            <Stat label={t("trips.exportUnsold")} value={pnl.export_unrealized_cost_usd} />
            <Stat label={t("trips.netProfit")} value={realProfit} strong note={releasedNote}
              hint={known ? t("trips.realProfitHint") : t("figures.japanUnknown")} />
          </div>
        )}
        {pnl && (
          <div
            className="mt-3 rounded-lg border border-dashed border-sky-600/60 bg-sky-600/5 p-3"
            data-testid="trip-pnl-japan-stock"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-xs font-medium text-muted-foreground">{t("trips.japanStock")}</span>
              <Badge variant="outline" className="text-[10px]">{t("trips.japanStockNotIn")}</Badge>
            </div>
            <div className={`text-lg font-semibold tabular-nums ${release && release.inStock < 0 ? "text-destructive" : ""}`}>
              {release ? formatUsd(release.inStock) : "-"}
            </div>
            {release && (
              <div className="text-xs tabular-nums text-muted-foreground">
                {release.japanMargin < 0
                  ? t("trips.japanStockLoss", { total: formatUsd(release.japanMargin) })
                  : release.soldShare == null
                  ? t("trips.japanStockNoImport", { total: formatUsd(release.japanMargin) })
                  : t("trips.japanStockOf", {
                      total: formatUsd(release.japanMargin),
                      released: formatUsd(release.released),
                      share: percent(release.soldShare),
                    })}
                {japan && japan.legs.import !== 0 && (
                  <> {t("trips.japanStockSplit", { export: formatUsd(japan.legs.export), import: formatUsd(japan.legs.import) })}</>
                )}
              </div>
            )}
            <p className="mt-1 text-xs text-muted-foreground">{known ? t("trips.japanStockHint") : t("figures.japanUnknown")}</p>
          </div>
        )}
        {(capital || pnl) && (
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {capital && <Stat label={t("trips.capitalInvested")} value={capital.capital_invested_usd} />}
            {pnl && <Stat label={t("trips.netCash")} value={pnl.net_cash_usd} />}
          </div>
        )}
        {(capital || pnl) && (
          <p className="mt-2 text-xs text-muted-foreground">{t("trips.capitalHint")}</p>
        )}
      </div>
    </div>
  );
}
