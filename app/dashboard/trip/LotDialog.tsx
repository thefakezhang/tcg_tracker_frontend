"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { formatMutationError } from "@/lib/mutation-error";
import { useFxRate, fmtRate } from "@/lib/use-fx-rate";
import { formatUsd } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldGroup } from "@/components/ui/field";
import { useTrips } from "../TripContext";
import { originPlaces, useStockPlaces } from "../shipments/use-stock-places";
import {
  ARRIVAL_KINDS, LEG_DEFAULTS, arrivalColumns, arrivalComplete, arrivalCurrency, arrivalOf, sameArrival,
  type Arrival, type ArrivalKind,
} from "./lot-arrival";

type Leg = "import" | "export";

// The lot fields the header dialog edits.
export interface DialogLot {
  lot_id: number;
  leg: string;
  acquired_at: string;
  shop_label: string | null;
  orig_currency: string;
  total_cost_orig: number | null;
  fx_rate_used: number;
  trip_id: number | null;
  origin_place_id: number | null;
}

interface LotDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The lot to edit; null creates one. */
  lot: DialogLot | null;
  /** The trip page's trip: a new lot defaults to arriving on it. */
  tripId?: number | null;
  /** The trip page's leg. Without one (the Lots page) a new lot picks its leg here. */
  leg?: Leg | null;
  onSaved: (lotId: number, arrival: Arrival) => void | Promise<void>;
}

const today = () => new Date().toISOString().slice(0, 10);

// The lot header dialog: date, shop, how the stock arrives, currency, total
// and rate. "How does this arrive" (backend 000723) replaces the trip the
// trip page used to stamp on every lot: carried home on a trip (trip_id), held
// by a partner (origin_place_id, through set_lot_origin) or already here.
export default function LotDialog({ open, onOpenChange, lot, tripId = null, leg = null, onSaved }: LotDialogProps) {
  const { t } = useTranslation();
  const { trips } = useTrips();
  const { places } = useStockPlaces();
  const { rateFor } = useFxRate();
  // A create whose origin could not be set leaves a lot behind; the dialog
  // then edits that lot, so Save retries the origin instead of a second lot.
  const [editing, setEditing] = useState<DialogLot | null>(lot);
  const [date, setDate] = useState(today());
  const [shop, setShop] = useState("");
  const [lotLeg, setLotLeg] = useState<Leg>(leg ?? "import");
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const [currency, setCurrency] = useState(LEG_DEFAULTS[leg ?? "import"].currency);
  const [total, setTotal] = useState("");
  const [taxFree, setTaxFree] = useState(false);
  const [fx, setFx] = useState(LEG_DEFAULTS[leg ?? "import"].fx);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setEditing(lot);
    setError(null);
    setTaxFree(false);
    if (lot) {
      setDate(lot.acquired_at);
      setShop(lot.shop_label ?? "");
      setLotLeg(lot.leg === "export" ? "export" : "import");
      setArrival(arrivalOf(lot));
      setCurrency(lot.orig_currency);
      setTotal(lot.total_cost_orig == null ? "" : String(lot.total_cost_orig));
      setFx(String(lot.fx_rate_used));
    } else {
      const startLeg = leg ?? "import";
      setDate(today());
      setShop("");
      setLotLeg(startLeg);
      // The trip page means this trip; elsewhere the choice is the operator's
      // to make, so nothing is preselected.
      setArrival(tripId != null ? { kind: "trip", tripId, placeId: null } : null);
      setCurrency(LEG_DEFAULTS[startLeg].currency);
      setTotal("");
      setFx(LEG_DEFAULTS[startLeg].fx);
    }
  }, [open, lot, tripId, leg]);

  // A new lot's currency follows how it arrives and its leg; an existing lot
  // keeps the currency it was recorded in.
  const creating = editing === null;
  useEffect(() => {
    if (!open || !creating || !arrival) return;
    setCurrency(arrivalCurrency(arrival, lotLeg, places));
  }, [open, creating, arrival?.kind, arrival?.placeId, lotLeg, places]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new lot's rate defaults to the live market rate for its currency.
  useEffect(() => {
    if (!creating) return;
    const r = rateFor(currency);
    if (r !== null) setFx(fmtRate(r));
  }, [currency, creating, rateFor]);

  // Partners' places, plus whatever place the lot already starts at.
  const partners = originPlaces(places).filter((p) => p.kind === "partner" || p.place_id === editing?.origin_place_id);
  const chooseKind = (kind: ArrivalKind) => {
    if (kind === "trip") {
      const keep = arrival?.kind === "trip" ? arrival.tripId : null;
      setArrival({ kind, tripId: keep ?? tripId ?? trips.find((tr) => tr.status !== "closed")?.trip_id ?? null, placeId: null });
    } else if (kind === "partner") {
      const keep = arrival?.kind === "partner" ? arrival.placeId : null;
      setArrival({ kind, tripId: null, placeId: keep ?? (partners.length === 1 ? partners[0].place_id : null) });
    } else {
      setArrival({ kind, tripId: null, placeId: null });
    }
  };

  async function save() {
    setError(null);
    if (!arrival || !arrivalComplete(arrival)) {
      setError(t("arrival.errorIncomplete"));
      return;
    }
    const rate = Number(fx) || 1;
    // The lot total is optional: a blank stays null (finalize derives it from
    // the priced lines, or blocks if any line is blank). Same 税込 -> 税抜
    // treatment as the per-line prices when the tax-free box is ticked.
    const hasTotal = total.trim() !== "";
    const ccy = currency.trim().toUpperCase();
    const totalOrig = hasTotal
      ? (taxFree && ccy === "JPY" ? Math.round((Number(total) / 1.10) * 100) / 100 : Number(total))
      : null;
    const columns = arrivalColumns(arrival);
    const payload = {
      leg: lotLeg,
      acquired_at: date,
      shop_label: shop || null,
      orig_currency: ccy,
      total_cost_orig: totalOrig,
      fx_rate_used: rate,
      total_cost_usd: totalOrig == null ? null : Math.round(totalOrig * rate * 100) / 100,
      trip_id: columns.trip_id,
    };
    const supabase = createClient();
    setSaving(true);
    try {
      if (editing) {
        // An unchanged arrival leaves trip_id as it is, so editing the shop or
        // the total never rewrites how a lot was recorded as arriving.
        const { trip_id: _keep, ...details } = payload;
        const changes = sameArrival(arrivalOf(editing), arrival) ? details : payload;
        // The origin first: set_lot_origin refuses a lot whose lines a
        // shipment carries, and then nothing else should change either.
        if ((editing.origin_place_id ?? null) !== columns.origin_place_id) {
          const { error: originError } = await supabase.rpc("set_lot_origin", {
            p_lot_id: editing.lot_id, p_place_id: columns.origin_place_id,
          });
          if (originError) throw originError;
        }
        const { error: updateError } = await supabase.from("acquisition_lots").update(changes).eq("lot_id", editing.lot_id);
        if (updateError) throw updateError;
        await onSaved(editing.lot_id, arrival);
        onOpenChange(false);
        return;
      }
      const { data, error: insertError } = await supabase
        .from("acquisition_lots").insert(payload).select("lot_id").single();
      if (insertError) throw insertError;
      const lotId = Number((data as { lot_id: number }).lot_id);
      if (columns.origin_place_id != null) {
        const { error: originError } = await supabase.rpc("set_lot_origin", {
          p_lot_id: lotId, p_place_id: columns.origin_place_id,
        });
        if (originError) {
          // The lot exists at home. Keep the dialog open on it so Save
          // retries the origin rather than creating a second lot.
          const created: DialogLot = { lot_id: lotId, ...payload, origin_place_id: null };
          setEditing(created);
          await onSaved(lotId, arrivalOf(created));
          setError(t("arrival.originFailed", { error: formatMutationError(originError) }));
          return;
        }
      }
      await onSaved(lotId, arrival);
      onOpenChange(false);
    } catch (e) {
      setError(formatMutationError(e));
    } finally {
      setSaving(false);
    }
  }

  const leavesTrip = tripId != null && arrival != null && !(arrival.kind === "trip" && arrival.tripId === tripId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto [&>*]:min-w-0 sm:max-w-md">
        <DialogHeader><DialogTitle>{editing ? t("trips.editLot") : t("trips.newLot")}</DialogTitle></DialogHeader>
        <FieldGroup>
          <Field>
            <Label id="lot-arrival-label">{t("arrival.question")}</Label>
            <div role="radiogroup" aria-labelledby="lot-arrival-label" className="grid grid-cols-3 gap-1 rounded-md border p-1">
              {ARRIVAL_KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  role="radio"
                  aria-checked={arrival?.kind === kind}
                  onClick={() => chooseKind(kind)}
                  className={`min-h-11 rounded-sm px-1 text-xs font-medium sm:min-h-9 ${arrival?.kind === kind ? "bg-primary text-primary-foreground" : "hover:bg-accent"}`}
                >
                  {t(`arrival.kind.${kind}` as TranslationKey)}
                </button>
              ))}
            </div>
            {arrival?.kind === "trip" && (
              <select
                value={arrival.tripId ?? ""}
                aria-label={t("arrival.trip")}
                onChange={(e) => setArrival({ kind: "trip", tripId: e.target.value ? Number(e.target.value) : null, placeId: null })}
                className="min-h-11 rounded-md border bg-background px-2 text-sm sm:min-h-9"
              >
                <option value="">{t("arrival.chooseTrip")}</option>
                {trips.map((tr) => (
                  <option key={tr.trip_id} value={tr.trip_id}>
                    {tr.status === "closed" ? t("arrival.closedTrip", { name: tr.name }) : tr.name}
                  </option>
                ))}
              </select>
            )}
            {arrival?.kind === "partner" && (partners.length > 0 ? (
              <select
                value={arrival.placeId ?? ""}
                aria-label={t("arrival.partner")}
                onChange={(e) => setArrival({ kind: "partner", tripId: null, placeId: e.target.value ? Number(e.target.value) : null })}
                className="min-h-11 rounded-md border bg-background px-2 text-sm sm:min-h-9"
              >
                <option value="">{t("arrival.choosePartner")}</option>
                {partners.map((p) => <option key={p.place_id} value={p.place_id}>{p.name}</option>)}
              </select>
            ) : (
              <p className="text-xs text-muted-foreground">{t("arrival.noPartners")}</p>
            ))}
            <p className="text-xs text-muted-foreground">
              {arrival ? t(`arrival.help.${arrival.kind}` as TranslationKey) : t("arrival.help.none")}
            </p>
            {leavesTrip && <p className="text-xs text-amber-600 dark:text-amber-400">{t("arrival.leavesTrip")}</p>}
          </Field>
          {creating && leg == null && (
            <Field>
              <Label htmlFor="lot-leg">{t("lots.leg")}</Label>
              <select
                id="lot-leg"
                value={lotLeg}
                onChange={(e) => setLotLeg(e.target.value === "export" ? "export" : "import")}
                className="min-h-11 rounded-md border bg-background px-2 text-sm sm:min-h-9"
              >
                <option value="import">{t("trips.legImport")}</option>
                <option value="export">{t("trips.legExport")}</option>
              </select>
            </Field>
          )}
          <Field><Label htmlFor="lot-date">{t("trips.lotDate")}</Label>
            <Input id="lot-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field><Label htmlFor="lot-shop">{t("trips.lotShop")}</Label>
            <Input id="lot-shop" value={shop} onChange={(e) => setShop(e.target.value)} /></Field>
          <Field><Label htmlFor="lot-currency">{t("trips.lotCurrency")}</Label>
            <Input id="lot-currency" value={currency} onChange={(e) => setCurrency(e.target.value)} /></Field>
          <Field><Label htmlFor="lot-total">{t("trips.lotTotalOptional")}</Label>
            <Input id="lot-total" type="number" value={total} onChange={(e) => setTotal(e.target.value)} /></Field>
          {currency.trim().toUpperCase() === "JPY" && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={taxFree} onChange={(e) => setTaxFree(e.target.checked)} />
              {t("trips.taxFreeTotal")}
            </label>
          )}
          <Field><Label htmlFor="lot-fx">{t("trips.fxRate")}</Label>
            <Input id="lot-fx" type="number" value={fx} onChange={(e) => setFx(e.target.value)} /></Field>
          <p className="text-xs text-muted-foreground">
            {total.trim() === ""
              ? t("trips.lotTotalOptionalHint")
              : t("trips.usdComputed", { usd: formatUsd(Number(total) * Number(fx) || 0) })}
          </p>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("trips.cancel")}</Button>
          <Button disabled={saving || !arrival || !arrivalComplete(arrival)} onClick={save}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : (editing ? t("trips.saveChanges") : t("trips.save"))}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
