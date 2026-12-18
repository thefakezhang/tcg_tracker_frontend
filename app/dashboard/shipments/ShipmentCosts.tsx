"use client";

import { useEffect, useState } from "react";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { mutate } from "swr";
import { createClient } from "@/lib/supabase/client";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { formatMutationError } from "@/lib/mutation-error";
import { formatJpy, formatUsd } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { useFxRate, fmtRate } from "@/lib/use-fx-rate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Field, FieldGroup } from "@/components/ui/field";
import ReceiptsDialog from "../Receipts";
import { useSupabaseQuery, QueryError } from "../use-query";
import {
  SHIPMENT_COST_CATEGORIES, SHIPMENT_COST_COLUMNS, checkShipmentCost, costDraftFrom, isShipmentCostCategory,
  type ShipmentCost, type ShipmentCostDraft, type ShipmentSummary,
} from "./shipment-model";

export const shipmentCostsKey = (shipmentId: number) => ["shipment-costs", shipmentId];

async function fetchCosts(shipmentId: number): Promise<ShipmentCost[]> {
  // One shipment's costs: a handful of rows by construction, so one read.
  const { data, error } = await createClient()
    .from("trip_expenses")
    .select(SHIPMENT_COST_COLUMNS)
    .eq("shipment_id", shipmentId)
    .order("incurred_at")
    .order("expense_id");
  if (error) throw error;
  return (data ?? []) as ShipmentCost[];
}

const selectClass = "min-h-11 w-full rounded-md border bg-background px-2 text-sm sm:min-h-9";

// A shipment's costs: postage, insurance, duties, brokerage, partner fee and
// other, entered by hand from the receipt and never estimated
// (add_shipment_cost, update_shipment_cost, delete_shipment_cost). They are
// trip_expenses rows with the shipment set, so the Expenses tab leaves them
// out and the receipts attach to the expense as anywhere else.
export default function ShipmentCosts({ shipment, onChanged }: { shipment: ShipmentSummary; onChanged: () => Promise<void> }) {
  const { t, language } = useTranslation();
  const id = shipment.shipment_id;
  const costs = useSupabaseQuery<ShipmentCost[]>(shipmentCostsKey(id), () => fetchCosts(id), { keepPreviousData: false });
  const [editing, setEditing] = useState<ShipmentCost | "new" | null>(null);
  const [deleting, setDeleting] = useState<ShipmentCost | null>(null);
  const [error, setError] = useState<string | null>(null);

  const changed = async () => { await Promise.all([mutate(shipmentCostsKey(id)), onChanged()]); };

  async function remove(cost: ShipmentCost) {
    setDeleting(null);
    setError(null);
    const { error: rpcError } = await createClient().rpc("delete_shipment_cost", { p_expense_id: cost.expense_id });
    if (rpcError) { setError(formatMutationError(rpcError)); return; }
    await changed();
  }

  const rows = costs.data ?? [];
  const total = rows.reduce((sum, c) => sum + Number(c.amount_usd), 0);
  const categoryLabel = (c: string | null) => (isShipmentCostCategory(c)
    ? t(`shipments.costCategory.${c!.toLowerCase()}` as TranslationKey) : c ?? "");

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold">{t("shipments.costs")}</h4>
          <p className="text-xs text-muted-foreground">{t("shipments.costsHelp")}</p>
        </div>
        <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setEditing("new")}>
          <Plus className="mr-1 size-4" />{t("shipments.addCost")}
        </Button>
      </div>
      {costs.error && <QueryError error={costs.error} onRetry={costs.retry} />}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {costs.data && rows.length === 0 && <p className="text-sm text-muted-foreground">{t("shipments.noCostsYet")}</p>}
      {rows.length > 0 && (
        <ul className="divide-y rounded-md border">
          {rows.map((c) => (
            <li key={c.expense_id} className="flex flex-col gap-1 px-3 py-2 text-sm sm:flex-row sm:items-center sm:gap-2">
              <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-medium">{categoryLabel(c.category)}</div>
                <div className="break-words text-xs text-muted-foreground">
                  {formatDate(c.incurred_at, language)} · {c.description}
                  {c.notes ? ` · ${c.notes}` : ""}
                </div>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <div>{formatUsd(Number(c.amount_usd))}</div>
                {c.orig_currency !== "USD" && (
                  <div className="text-xs text-muted-foreground">
                    {c.orig_currency === "JPY" ? formatJpy(Number(c.amount_orig)) : `${c.orig_currency} ${Number(c.amount_orig)}`}
                    {" @ "}{Number(c.fx_rate_used)}
                  </div>
                )}
              </div>
              </div>
              <div className="flex shrink-0 items-center justify-end gap-1">
              <ReceiptsDialog ownerType="expense" ownerId={c.expense_id} />
              <Button variant="ghost" size="icon" className="size-11 shrink-0 sm:size-7" aria-label={t("shipments.editCost")} onClick={() => setEditing(c)}>
                <Pencil className="size-4" />
              </Button>
              <Button variant="ghost" size="icon" className="size-11 shrink-0 sm:size-7" aria-label={t("shipments.deleteCost")} onClick={() => setDeleting(c)}>
                <Trash2 className="size-4" />
              </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {rows.length > 0 && (
        <p className="text-sm">
          {t("shipments.costTotal", { usd: formatUsd(total) })}
          {shipment.unallocated_cost_usd > 0 && (
            <span className="text-xs text-muted-foreground"> · {t("shipments.unallocated", { usd: formatUsd(shipment.unallocated_cost_usd) })}</span>
          )}
        </p>
      )}

      <ShipmentCostDialog
        shipmentId={id}
        cost={editing}
        onClose={() => setEditing(null)}
        onSaved={changed}
      />
      <AlertDialog open={deleting != null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("shipments.deleteCost")}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting ? t("shipments.deleteCostConfirm", { category: categoryLabel(deleting.category), usd: formatUsd(Number(deleting.amount_usd)) }) : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("trips.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (deleting) void remove(deleting); }}>{t("shipments.deleteCost")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ShipmentCostDialog({ shipmentId, cost, onClose, onSaved }: {
  shipmentId: number;
  cost: ShipmentCost | "new" | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const { rateFor } = useFxRate();
  const open = cost != null;
  const existing = cost === "new" ? null : cost;
  const [draft, setDraft] = useState<ShipmentCostDraft>(costDraftFrom(null, shipmentId));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(costDraftFrom(existing, shipmentId));
    setError(null);
  }, [open, existing, shipmentId]);

  const set = <K extends keyof ShipmentCostDraft>(key: K, value: ShipmentCostDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const currency = draft.currency.trim().toUpperCase() || "USD";
  const market = currency === "USD" ? null : rateFor(currency);
  const check = checkShipmentCost(draft, existing ? "update" : "add");

  async function save() {
    setError(null);
    if (!check.ok) { setError(t(check.error)); return; }
    setSaving(true);
    try {
      const supabase = createClient();
      const { error: rpcError } = existing
        ? await supabase.rpc("update_shipment_cost", { p_expense_id: existing.expense_id, ...check.args })
        : await supabase.rpc("add_shipment_cost", { p_shipment_id: shipmentId, ...check.args });
      if (rpcError) throw rpcError;
      await onSaved();
      onClose();
    } catch (e) {
      setError(formatMutationError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto [&>*]:min-w-0 sm:max-w-md">
        <DialogHeader><DialogTitle>{existing ? t("shipments.editCost") : t("shipments.addCost")}</DialogTitle></DialogHeader>
        <FieldGroup>
          <Field>
            <Label htmlFor="cost-category">{t("shipments.costCategoryLabel")}</Label>
            <select id="cost-category" value={draft.category} onChange={(e) => set("category", e.target.value)} className={selectClass}>
              {SHIPMENT_COST_CATEGORIES.map((c) => <option key={c} value={c}>{t(`shipments.costCategory.${c}` as TranslationKey)}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <Label htmlFor="cost-amount">{t("shipments.costAmount")}</Label>
              <Input id="cost-amount" type="number" min="0" step="0.01" value={draft.amount} onChange={(e) => set("amount", e.target.value)} />
            </Field>
            <Field>
              <Label htmlFor="cost-currency">{t("trips.lotCurrency")}</Label>
              <Input id="cost-currency" value={draft.currency} onChange={(e) => set("currency", e.target.value)} className="uppercase" />
            </Field>
          </div>
          {currency !== "USD" && (
            <Field>
              <Label htmlFor="cost-rate">{t("shipments.costRate", { ccy: currency })}</Label>
              <Input id="cost-rate" type="number" min="0" step="0.000001" value={draft.fxRate} onChange={(e) => set("fxRate", e.target.value)} />
              {/* The rate it was paid at is the operator's to enter: today's
                  market rate is shown for reference and never filled in. */}
              <p className="text-xs text-muted-foreground">
                {market != null ? t("shipments.costRateHintMarket", { rate: fmtRate(market) }) : t("shipments.costRateHint")}
              </p>
            </Field>
          )}
          <Field>
            <Label htmlFor="cost-date">{t("shipments.costDate")}</Label>
            <Input id="cost-date" type="date" value={draft.incurredAt} onChange={(e) => set("incurredAt", e.target.value)} />
            {!existing && <p className="text-xs text-muted-foreground">{t("shipments.costDateHint")}</p>}
          </Field>
          <Field>
            <Label htmlFor="cost-description">{t("shipments.costDescription")}</Label>
            <Input id="cost-description" value={draft.description} onChange={(e) => set("description", e.target.value)} placeholder={t("shipments.costDescriptionPlaceholder")} />
          </Field>
          <Field>
            <Label htmlFor="cost-notes">{t("shipments.notes")}</Label>
            <Input id="cost-notes" value={draft.notes} onChange={(e) => set("notes", e.target.value)} />
          </Field>
          {check.ok && currency !== "USD" && (
            <p className="text-xs text-muted-foreground">{t("trips.usdComputed", { usd: formatUsd(check.amountUsd) })}</p>
          )}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("trips.cancel")}</Button>
          <Button disabled={saving} onClick={save}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : t("trips.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
