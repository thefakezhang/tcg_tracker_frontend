"use client";

import { useEffect, useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useTranslation } from "@/lib/i18n";
import { useFxRate, fmtRate } from "@/lib/use-fx-rate";
import { formatMutationError } from "@/lib/mutation-error";
import { formatUsd } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup } from "@/components/ui/field";
import {
  BULK_SALE_CURRENCIES,
  buildBulkSaleRequest,
  bulkSaleGrossUsd,
  type BulkSaleDraft,
} from "./bulk-sale-model";

type CustomerLite = { customer_id: number; name: string };

const today = () => new Date().toISOString().slice(0, 10);

const SELECT_CLASS = "min-h-11 w-full rounded-md border bg-background px-3 text-sm sm:min-h-9";

function emptyDraft(tripId: number | null): BulkSaleDraft {
  return {
    soldAt: today(),
    customerId: null,
    leg: "import",
    currency: "USD",
    proceeds: "",
    fxRate: "",
    fees: "",
    cardCount: "",
    platformLabel: "",
    notes: "",
    tripId,
  };
}

// Records a revenue-only bulk sale through record_bulk_sale (backend 000708):
// money for bulk cards that are not tracked as inventory. It moves no stock and
// books no cost of goods, so it needs no holding selected; the buyer is
// required, as on every sale. Opened from a trip's Sales tab, it counts toward
// that trip's P&L unless the box is unticked.
export default function BulkSaleDialog({
  open,
  onOpenChange,
  tripId,
  customers,
  onRecorded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tripId: number | null;
  customers: CustomerLite[];
  onRecorded: () => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const { rateFor } = useFxRate();
  const id = useId();
  const tripScoped = tripId != null && tripId > 0;
  const [draft, setDraft] = useState<BulkSaleDraft>(() => emptyDraft(tripScoped ? tripId : null));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A fresh form every time it opens.
  useEffect(() => {
    if (!open) return;
    setDraft(emptyDraft(tripScoped ? tripId : null));
    setError(null);
  }, [open, tripId, tripScoped]);

  // Default the rate to the live market rate for the chosen currency; the
  // operator can still type the rate the money actually converted at.
  useEffect(() => {
    if (draft.currency === "USD") return;
    const rate = rateFor(draft.currency);
    if (rate !== null) setDraft((d) => (d.fxRate === "" ? { ...d, fxRate: fmtRate(rate) } : d));
  }, [draft.currency, rateFor]);

  const set = <K extends keyof BulkSaleDraft>(key: K, value: BulkSaleDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const native = draft.currency !== "USD";
  const grossUsd = bulkSaleGrossUsd(draft);

  async function submit() {
    setError(null);
    const request = buildBulkSaleRequest(draft);
    if (!request.ok) {
      setError(t(`trips.bulkProblem.${request.problem}`));
      return;
    }
    setSaving(true);
    try {
      const { error: rpcError } = await createClient().rpc("record_bulk_sale", request.args);
      if (rpcError) {
        setError(formatMutationError(rpcError));
        return;
      }
      onOpenChange(false);
      await onRecorded();
    } catch (e) {
      setError(formatMutationError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("trips.bulkSaleTitle")}</DialogTitle>
          <DialogDescription>{t("trips.bulkSaleHelp")}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <Label htmlFor={`${id}-customer`}>{t("trips.soldTo")}</Label>
            <select id={`${id}-customer`} className={SELECT_CLASS}
              value={draft.customerId ?? ""}
              onChange={(e) => set("customerId", e.target.value ? Number(e.target.value) : null)}>
              <option value="" disabled>{t("trips.bulkCustomerPlaceholder")}</option>
              {customers.map((c) => <option key={c.customer_id} value={c.customer_id}>{c.name}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field>
              <Label htmlFor={`${id}-date`}>{t("trips.date")}</Label>
              <Input id={`${id}-date`} type="date" className="min-h-11 sm:min-h-9"
                value={draft.soldAt} onChange={(e) => set("soldAt", e.target.value)} />
            </Field>
            <Field>
              <Label htmlFor={`${id}-leg`}>{t("trips.leg")}</Label>
              <select id={`${id}-leg`} className={SELECT_CLASS} value={draft.leg}
                onChange={(e) => set("leg", e.target.value as BulkSaleDraft["leg"])}>
                <option value="import">{t("trips.legImport")}</option>
                <option value="export">{t("trips.legExport")}</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field>
              <Label htmlFor={`${id}-currency`}>{t("trips.saleCurrency")}</Label>
              <select id={`${id}-currency`} className={SELECT_CLASS} value={draft.currency}
                onChange={(e) => setDraft((d) => ({ ...d, currency: e.target.value, fxRate: "" }))}>
                {BULK_SALE_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <Field>
              <Label htmlFor={`${id}-proceeds`}>{`${t("trips.bulkProceeds")} (${draft.currency})`}</Label>
              <Input id={`${id}-proceeds`} type="number" inputMode="decimal" min={0} step="0.01"
                className="min-h-11 sm:min-h-9" autoFocus
                value={draft.proceeds} onChange={(e) => set("proceeds", e.target.value)} />
            </Field>
          </div>
          {native && (
            <Field>
              <Label htmlFor={`${id}-fx`}>{t("trips.saleFx")}</Label>
              <Input id={`${id}-fx`} type="number" inputMode="decimal" min={0} step="any"
                className="min-h-11 sm:min-h-9"
                value={draft.fxRate} onChange={(e) => set("fxRate", e.target.value)} />
              <p className="text-xs text-muted-foreground">
                {t("trips.usdComputed", { usd: formatUsd(grossUsd ?? 0) })}
              </p>
            </Field>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Field>
              <Label htmlFor={`${id}-fees`}>{t("trips.saleFees")}</Label>
              <Input id={`${id}-fees`} type="number" inputMode="decimal" min={0} step="0.01"
                className="min-h-11 sm:min-h-9" placeholder="0"
                value={draft.fees} onChange={(e) => set("fees", e.target.value)} />
            </Field>
            <Field>
              <Label htmlFor={`${id}-count`}>{t("trips.bulkCardCount")}</Label>
              <Input id={`${id}-count`} type="number" inputMode="numeric" min={1} step={1}
                className="min-h-11 sm:min-h-9"
                value={draft.cardCount} onChange={(e) => set("cardCount", e.target.value)} />
            </Field>
          </div>
          <Field>
            <Label htmlFor={`${id}-platform`}>{t("trips.bulkPlatform")}</Label>
            <Input id={`${id}-platform`} className="min-h-11 sm:min-h-9"
              value={draft.platformLabel} onChange={(e) => set("platformLabel", e.target.value)} />
          </Field>
          <Field>
            <Label htmlFor={`${id}-notes`}>{t("trips.bulkNotes")}</Label>
            <Input id={`${id}-notes`} className="min-h-11 sm:min-h-9"
              value={draft.notes} onChange={(e) => set("notes", e.target.value)} />
          </Field>
          {tripScoped && (
            <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
              <input type="checkbox" className="size-4" checked={draft.tripId != null}
                onChange={(e) => set("tripId", e.target.checked ? tripId : null)} />
              {t("trips.bulkCountTowardTrip")}
            </label>
          )}
        </FieldGroup>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>{t("trips.cancel")}</Button>
          <Button disabled={saving} onClick={submit}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : t("trips.recordSale")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
