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
  ARRIVAL_KINDS, LEG_CURRENCY, arrivalColumns, arrivalComplete, arrivalCurrency, arrivalOf, checkLotRate,
  chooseArrival, sameArrival, type Arrival, type ArrivalKind,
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
  /** The lot was saved; refresh whatever shows it. A throw here is a refresh failure, not a save failure. */
  onSaved: (lotId: number, arrival: Arrival) => void | Promise<void>;
}

const today = () => new Date().toISOString().slice(0, 10);

const RATE_ERROR: Record<"currency" | "rate" | "rateOne" | "usdRate", TranslationKey> = {
  currency: "arrival.errorCurrency",
  rate: "arrival.errorRate",
  rateOne: "arrival.errorRateOne",
  usdRate: "arrival.errorUsdRate",
};

// The lot header dialog: date, shop, how the stock arrives, currency, total
// and rate. "How does this arrive" (backend 000723) replaces the trip the
// trip page used to stamp on every lot: carried home on a trip (trip_id), held
// by a partner (origin_place_id) or already here.
//
// Both columns are written in the same insert or update as the rest of the
// lot, so a refused write changes nothing. The dialog only creates lots and
// edits drafts, and set_lot_origin's own checks are for finalized buyer-float
// and POS lots, whose triggers refuse any change anyway; the origin guard
// trigger (home is NULL, no change while a shipment carries the lot) runs on
// the plain write too.
export default function LotDialog({ open, onOpenChange, lot, tripId = null, leg = null, onSaved }: LotDialogProps) {
  const { t } = useTranslation();
  const { trips } = useTrips();
  const { places } = useStockPlaces();
  const { rateFor } = useFxRate();
  // The lot as stored. A create sets it the moment the insert returns, so a
  // second Save edits that lot instead of inserting another.
  const [editing, setEditing] = useState<DialogLot | null>(lot);
  const [date, setDate] = useState(today());
  const [shop, setShop] = useState("");
  const [lotLeg, setLotLeg] = useState<Leg>(leg ?? "import");
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const [currency, setCurrency] = useState(LEG_CURRENCY[leg ?? "import"]);
  const [total, setTotal] = useState("");
  const [taxFree, setTaxFree] = useState(false);
  const [fx, setFx] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The rate that goes with a currency: 1 for dollars, the stored rate when
  // an edit returns to the lot's own currency, else the live market rate, and
  // blank (to be entered) when there is none. Never the previous currency's.
  const rateForCurrency = (next: string, stored: DialogLot | null): string => {
    const ccy = next.trim().toUpperCase();
    if (ccy === "USD") return "1";
    if (stored && ccy === stored.orig_currency.trim().toUpperCase()) return String(stored.fx_rate_used);
    const market = rateFor(ccy);
    return market != null ? fmtRate(market) : "";
  };
  // Only a change of currency resets the rate. Choosing another trip or
  // partner in the same currency keeps whatever rate is already entered.
  const applyCurrency = (next: string) => {
    const unchanged = next.trim().toUpperCase() === currency.trim().toUpperCase();
    setCurrency(next);
    if (unchanged && fx.trim() !== "") return;
    setFx(rateForCurrency(next, editing));
  };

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
      setCurrency(LEG_CURRENCY[startLeg]);
      setFx(rateForCurrency(LEG_CURRENCY[startLeg], null));
      setTotal("");
    }
  }, [open, lot, tripId, leg]); // eslint-disable-line react-hooks/exhaustive-deps

  // The market rates load after the dialog can open: fill a blank rate once
  // they arrive, and only a blank one, so a typed rate is never replaced.
  useEffect(() => {
    if (!open) return;
    const ccy = currency.trim().toUpperCase();
    if (ccy === "USD" || fx.trim() !== "") return;
    const market = rateFor(ccy);
    if (market != null) setFx(fmtRate(market));
  }, [rateFor]); // eslint-disable-line react-hooks/exhaustive-deps

  const creating = editing === null;
  // A new lot's currency follows how it arrives and its leg; an existing lot
  // keeps the currency it was recorded in.
  const follow = (nextArrival: Arrival | null, nextLeg: Leg) => {
    if (creating && nextArrival) applyCurrency(arrivalCurrency(nextArrival, nextLeg, places));
  };
  const choose = (next: Arrival) => { setArrival(next); follow(next, lotLeg); };

  // Partners' places, plus whatever place the lot already starts at.
  const partners = originPlaces(places).filter((p) => p.kind === "partner" || p.place_id === editing?.origin_place_id);
  const chooseKind = (kind: ArrivalKind) => choose(chooseArrival(kind, {
    current: arrival,
    lot: editing,
    pageTripId: tripId,
    openTripId: trips.find((tr) => tr.status !== "closed")?.trip_id ?? null,
    onlyPartnerPlaceId: partners.length === 1 ? partners[0].place_id : null,
  }));

  // The save is done once its write returns; refreshing the page after it is
  // a separate step whose failure leaves the dialog open on the saved lot.
  async function refreshAfter(lotId: number, saved: Arrival) {
    try {
      await onSaved(lotId, saved);
      onOpenChange(false);
    } catch (e) {
      setError(t("arrival.refreshFailed", { id: lotId, error: formatMutationError(e) }));
    }
  }

  async function save() {
    setError(null);
    if (!arrival || !arrivalComplete(arrival)) {
      setError(t("arrival.errorIncomplete"));
      return;
    }
    const rateCheck = checkLotRate(currency, fx);
    if (!rateCheck.ok) {
      setError(t(RATE_ERROR[rateCheck.error], { ccy: currency.trim().toUpperCase() }));
      return;
    }
    const rate = rateCheck.rate;
    // The lot total is optional: a blank stays null (finalize derives it from
    // the priced lines, or blocks if any line is blank). Same 税込 -> 税抜
    // treatment as the per-line prices when the tax-free box is ticked.
    const hasTotal = total.trim() !== "";
    const ccy = currency.trim().toUpperCase();
    const totalOrig = hasTotal
      ? (taxFree && ccy === "JPY" ? Math.round((Number(total) / 1.10) * 100) / 100 : Number(total))
      : null;
    const details = {
      leg: lotLeg,
      acquired_at: date,
      shop_label: shop || null,
      orig_currency: ccy,
      total_cost_orig: totalOrig,
      fx_rate_used: rate,
      total_cost_usd: totalOrig == null ? null : Math.round(totalOrig * rate * 100) / 100,
    };
    const columns = arrivalColumns(arrival);
    const supabase = createClient();
    setSaving(true);
    try {
      if (editing) {
        // An unchanged arrival writes neither column, so editing the shop or
        // the total never rewrites how a lot was recorded as arriving.
        const changes = sameArrival(arrivalOf(editing), arrival) ? details : { ...details, ...columns };
        const { error: updateError } = await supabase.from("acquisition_lots").update(changes).eq("lot_id", editing.lot_id);
        if (updateError) throw updateError;
        setEditing({ ...editing, ...changes });
        await refreshAfter(editing.lot_id, arrival);
        return;
      }
      const { data, error: insertError } = await supabase
        .from("acquisition_lots").insert({ ...details, ...columns }).select("lot_id").single();
      if (insertError) throw insertError;
      const lotId = Number((data as { lot_id: number }).lot_id);
      setEditing({ lot_id: lotId, ...details, ...columns });
      await refreshAfter(lotId, arrival);
    } catch (e) {
      setError(formatMutationError(e));
    } finally {
      setSaving(false);
    }
  }

  // Off this trip page's list once saved: the trip it will carry is another.
  const leavesTrip = tripId != null && arrival != null && arrivalColumns(arrival).trip_id !== tripId;
  const tripName = (id: number | null) => trips.find((tr) => tr.trip_id === id)?.name ?? `#${id}`;
  const ccyNow = currency.trim().toUpperCase();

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
                onChange={(e) => choose({ kind: "trip", tripId: e.target.value ? Number(e.target.value) : null, placeId: null })}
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
                onChange={(e) => choose({ ...arrival, placeId: e.target.value ? Number(e.target.value) : null })}
                className="min-h-11 rounded-md border bg-background px-2 text-sm sm:min-h-9"
              >
                <option value="">{t("arrival.choosePartner")}</option>
                {partners.map((p) => <option key={p.place_id} value={p.place_id}>{p.name}</option>)}
              </select>
            ) : (
              <p className="text-xs text-muted-foreground">{t("arrival.noPartners")}</p>
            ))}
            <p className="text-xs text-muted-foreground">
              {!arrival
                ? t("arrival.help.none")
                : arrival.kind === "partner" && arrival.tripId != null
                  ? t("arrival.help.partnerOnTrip", { trip: tripName(arrival.tripId) })
                  : t(`arrival.help.${arrival.kind}` as TranslationKey)}
            </p>
            {leavesTrip && <p className="text-xs text-amber-600 dark:text-amber-400">{t("arrival.leavesTrip")}</p>}
          </Field>
          {creating && leg == null && (
            <Field>
              <Label htmlFor="lot-leg">{t("lots.leg")}</Label>
              <select
                id="lot-leg"
                value={lotLeg}
                onChange={(e) => {
                  const next = e.target.value === "export" ? "export" : "import";
                  setLotLeg(next);
                  follow(arrival, next);
                }}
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
            <Input id="lot-currency" value={currency} onChange={(e) => applyCurrency(e.target.value)} /></Field>
          <Field><Label htmlFor="lot-total">{t("trips.lotTotalOptional")}</Label>
            <Input id="lot-total" type="number" value={total} onChange={(e) => setTotal(e.target.value)} /></Field>
          {ccyNow === "JPY" && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={taxFree} onChange={(e) => setTaxFree(e.target.checked)} />
              {t("trips.taxFreeTotal")}
            </label>
          )}
          <Field><Label htmlFor="lot-fx">{t("trips.fxRate")}</Label>
            <Input id="lot-fx" type="number" value={fx} onChange={(e) => setFx(e.target.value)} />
            {ccyNow !== "USD" && fx.trim() === "" && (
              <p className="text-xs text-muted-foreground">{t("arrival.rateHint", { ccy: ccyNow })}</p>
            )}
          </Field>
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
