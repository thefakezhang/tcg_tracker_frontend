"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { formatMutationError } from "@/lib/mutation-error";
import { formatUsd } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useSupabaseQuery } from "./use-query";
import {
  fetchOverheadIncrements, fetchOverheadPool, freezeOverheadPool,
  type OverheadIncrement, type OverheadPool, type PoolRef,
} from "./overhead-pool";

export const overheadPoolKey = (ref: PoolRef) =>
  ["overhead-pool", ref.kind, ref.kind === "trip" ? ref.tripId : ref.shipmentId];
const incrementsKey = (ref: PoolRef) =>
  ["overhead-increments", ref.kind, ref.kind === "trip" ? ref.tripId : ref.shipmentId];

const STATUS_VARIANT = { provisional: "outline", frozen: "secondary", expensed: "outline" } as const;

// A trip's travel or a shipment's costs and where they sit in the books
// (backend 000731, docs/overhead_capitalization.md): provisional (still an
// expense, shown as a live estimate), frozen into the cost of the cards, or
// expensed. Shows the figures, the increments, what blocks a trip's freeze,
// and the one action that applies: a shipment's Costs complete, or Allocate
// late costs on a frozen pool. A trip freezes by being closed, so a trip has
// no freeze button here. Renders nothing before the migration is applied.
// `version` re-reads the pool when the thing it belongs to changed, such as a
// shipment's status or costs.
export default function OverheadPoolPanel({ pool: ref, version, onChanged }: {
  pool: PoolRef;
  version?: string | number | null;
  onChanged?: () => Promise<unknown> | void;
}) {
  const { t, language } = useTranslation();
  const supabase = createClient();
  const pool = useSupabaseQuery<OverheadPool | null>(
    [...overheadPoolKey(ref), version ?? null], () => fetchOverheadPool(supabase, ref), { keepPreviousData: false });
  const data = pool.data;
  const increments = useSupabaseQuery<OverheadIncrement[]>(
    data && data.increments > 0 ? [...incrementsKey(ref), data.increments] : null,
    () => fetchOverheadIncrements(supabase, ref),
    { keepPreviousData: false },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!data) {
    // Before the migration the read answers null and the panel stays out of
    // the way; a real read error says so.
    if (pool.error) return <p role="alert" className="text-xs text-destructive">{t("overhead.readFailed")}</p>;
    return null;
  }

  const isTrip = ref.kind === "trip";
  const prefix = isTrip ? "overhead.trip" : "overhead.shipment";
  const statusText = t(`overhead.status.${data.status}` as TranslationKey);

  async function freeze() {
    setBusy(true);
    setError(null);
    try {
      await freezeOverheadPool(supabase, ref);
      await Promise.all([pool.retry(), onChanged?.()]);
    } catch (e) {
      setError(formatMutationError(e));
    } finally {
      setBusy(false);
    }
  }

  const figure = (key: TranslationKey, value: number, testId: string) => (
    <div className="flex justify-between gap-3" data-testid={testId}>
      <span className="text-muted-foreground">{t(key)}</span>
      <span className="tabular-nums">{formatUsd(value)}</span>
    </div>
  );

  // The action this pool can take now, if any.
  let action: { label: TranslationKey } | null = null;
  if (data.canFreeze && data.status === "frozen") action = { label: "overhead.allocateLateCosts" };
  else if (data.canFreeze && data.status === "provisional" && !isTrip) action = { label: "overhead.shipment.costsComplete" };

  return (
    <section className="space-y-2 rounded-md border p-3 text-sm" data-testid="overhead-pool-panel">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-semibold">{t(`${prefix}.title` as TranslationKey)}</h4>
        <Badge variant={STATUS_VARIANT[data.status]} data-testid="overhead-pool-status">{statusText}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">{t(`${prefix}.${data.status}Help` as TranslationKey)}</p>

      {isTrip && data.status === "provisional" && data.blockingDraftLotIds.length > 0 && (
        <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="overhead-pool-blocking">
          {t("overhead.trip.blockingDrafts", { lots: data.blockingDraftLotIds.map((id) => `#${id}`).join(", ") })}
        </p>
      )}
      {!isTrip && data.status === "provisional" && !data.canFreeze && data.costUsd > 0 && (
        <p className="text-xs text-muted-foreground">{t("overhead.shipment.waitForReceipt")}</p>
      )}

      <div className="space-y-1">
        {figure(`${prefix}.cost` as TranslationKey, data.costUsd, "overhead-pool-cost")}
        {data.status === "frozen" && (
          <>
            {figure("overhead.capitalized", data.capitalizedUsd, "overhead-pool-capitalized")}
            {figure("overhead.relievedToCogs", data.relievedToCogsUsd, "overhead-pool-cogs")}
            {data.relievedToShrinkageUsd !== 0 && figure("overhead.relievedToShrinkage", data.relievedToShrinkageUsd, "overhead-pool-shrinkage")}
            {figure("overhead.inStock", data.inStockUsd, "overhead-pool-in-stock")}
            {data.unallocatedUsd !== 0 && figure("overhead.unallocated", data.unallocatedUsd, "overhead-pool-unallocated")}
          </>
        )}
      </div>

      {(increments.data ?? []).length > 0 && (
        <ul className="space-y-0.5 text-xs text-muted-foreground" data-testid="overhead-pool-increments">
          {(increments.data ?? []).map((inc) => (
            <li key={inc.incrementNo}>
              {t(inc.disposition === "expensed" ? "overhead.incrementExpensed" : "overhead.increment", {
                date: formatDate(inc.frozenOn, language),
                amount: formatUsd(inc.poolUsd),
              })}
              {inc.note ? ` - ${inc.note}` : ""}
            </li>
          ))}
        </ul>
      )}

      {action && (
        <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" disabled={busy} onClick={freeze}>
          {busy && <Loader2 className="mr-1 size-4 animate-spin" />}
          {t(action.label)}
        </Button>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </section>
  );
}
