"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useTranslation } from "@/lib/i18n";
import { formatMutationError } from "@/lib/mutation-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldGroup } from "@/components/ui/field";
import { useTrips } from "../TripContext";
import { useStockPlaces } from "./use-stock-places";
import { HAND_CARRY, type ShipmentSummary } from "./shipment-model";

interface ShipmentDetailsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The shipment to edit; null creates one. */
  shipment: ShipmentSummary | null;
  onSaved: (shipmentId: number) => void | Promise<void>;
}

const selectClass = "min-h-11 w-full rounded-md border bg-background px-2 text-sm sm:min-h-9";

// Creates a shipment (create_shipment, always planned) or edits its details
// (update_shipment). The places are fixed once it exists: to change them,
// cancel it and create another. Carried on a trip means carrier hand_carry
// with the trip set, which the backend enforces.
export default function ShipmentDetailsDialog({ open, onOpenChange, shipment, onSaved }: ShipmentDetailsDialogProps) {
  const { t } = useTranslation();
  const { trips } = useTrips();
  const { places, home } = useStockPlaces();
  const active = places.filter((p) => p.active);
  const [fromId, setFromId] = useState<number | null>(null);
  const [toId, setToId] = useState<number | null>(null);
  const [onTrip, setOnTrip] = useState(false);
  const [tripId, setTripId] = useState<number | null>(null);
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (shipment) {
      setFromId(shipment.from_place_id);
      setToId(shipment.to_place_id);
      setOnTrip(shipment.trip_id != null);
      setTripId(shipment.trip_id);
      setCarrier(shipment.carrier === HAND_CARRY ? "" : shipment.carrier ?? "");
      setTracking(shipment.tracking ?? "");
      setNotes(shipment.notes ?? "");
    } else {
      // Most parcels come home from a partner: from the first one, to home.
      const firstAway = active.find((p) => p.kind === "partner") ?? active.find((p) => p.kind !== "home") ?? null;
      setFromId(firstAway?.place_id ?? null);
      setToId(home?.place_id ?? null);
      setOnTrip(false);
      setTripId(null);
      setCarrier("");
      setTracking("");
      setNotes("");
    }
    // places.length: the places may arrive after the dialog opens.
  }, [open, shipment, places.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const creating = shipment === null;
  const samePlace = fromId != null && fromId === toId;
  const ready = fromId != null && toId != null && !samePlace && (!onTrip || tripId != null);

  async function save() {
    setError(null);
    if (!ready) return;
    const supabase = createClient();
    const carried = onTrip && tripId != null;
    setSaving(true);
    try {
      if (creating) {
        const { data, error: rpcError } = await supabase.rpc("create_shipment", {
          p_from_place_id: fromId,
          p_to_place_id: toId,
          p_carrier: carried ? HAND_CARRY : carrier.trim() || null,
          p_tracking: tracking.trim() || null,
          p_trip_id: carried ? tripId : null,
          p_notes: notes.trim() || null,
        });
        if (rpcError) throw rpcError;
        await onSaved(Number(data));
      } else {
        const { error: rpcError } = await supabase.rpc("update_shipment", {
          p_shipment_id: shipment.shipment_id,
          p_carrier: carried ? HAND_CARRY : carrier.trim() || null,
          p_tracking: tracking.trim() || null,
          p_trip_id: carried ? tripId : null,
          p_notes: notes.trim() || null,
        });
        if (rpcError) throw rpcError;
        await onSaved(shipment.shipment_id);
      }
      onOpenChange(false);
    } catch (e) {
      setError(formatMutationError(e));
    } finally {
      setSaving(false);
    }
  }

  const placeLabel = (kind: string, name: string) => (kind === "home" ? t("places.homeName", { name }) : name);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto [&>*]:min-w-0 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{creating ? t("shipments.new") : t("shipments.editDetails", { id: shipment.shipment_id })}</DialogTitle>
        </DialogHeader>
        <FieldGroup>
          {creating ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <Label htmlFor="shipment-from">{t("shipments.from")}</Label>
                <select id="shipment-from" value={fromId ?? ""} onChange={(e) => setFromId(e.target.value ? Number(e.target.value) : null)} className={selectClass}>
                  <option value="">{t("shipments.choosePlace")}</option>
                  {active.map((p) => <option key={p.place_id} value={p.place_id}>{placeLabel(p.kind, p.name)}</option>)}
                </select>
              </Field>
              <Field>
                <Label htmlFor="shipment-to">{t("shipments.to")}</Label>
                <select id="shipment-to" value={toId ?? ""} onChange={(e) => setToId(e.target.value ? Number(e.target.value) : null)} className={selectClass}>
                  <option value="">{t("shipments.choosePlace")}</option>
                  {active.map((p) => <option key={p.place_id} value={p.place_id}>{placeLabel(p.kind, p.name)}</option>)}
                </select>
              </Field>
              {samePlace && <p role="alert" className="text-xs text-destructive sm:col-span-2">{t("shipments.samePlace")}</p>}
              {active.filter((p) => p.kind !== "home").length === 0 && (
                <p className="text-xs text-muted-foreground sm:col-span-2">{t("shipments.noPartnersYet")}</p>
              )}
            </div>
          ) : (
            <p className="text-sm">{t("shipments.route", { from: shipment.from_place_name, to: shipment.to_place_name })}</p>
          )}
          <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
            <input type="checkbox" checked={onTrip} onChange={(e) => setOnTrip(e.target.checked)} />
            {t("shipments.carriedOnTrip")}
          </label>
          {onTrip ? (
            <Field>
              <Label htmlFor="shipment-trip">{t("shipments.trip")}</Label>
              <select id="shipment-trip" value={tripId ?? ""} onChange={(e) => setTripId(e.target.value ? Number(e.target.value) : null)} className={selectClass}>
                <option value="">{t("arrival.chooseTrip")}</option>
                {trips.map((tr) => <option key={tr.trip_id} value={tr.trip_id}>{tr.name}</option>)}
              </select>
            </Field>
          ) : (
            <Field>
              <Label htmlFor="shipment-carrier">{t("shipments.carrier")}</Label>
              <Input id="shipment-carrier" value={carrier} onChange={(e) => setCarrier(e.target.value)} placeholder={t("shipments.carrierPlaceholder")} />
            </Field>
          )}
          <Field>
            <Label htmlFor="shipment-tracking">{t("shipments.tracking")}</Label>
            <Input id="shipment-tracking" value={tracking} onChange={(e) => setTracking(e.target.value)} />
          </Field>
          <Field>
            <Label htmlFor="shipment-notes">{t("shipments.notes")}</Label>
            <Textarea id="shipment-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
          </Field>
          {creating && <p className="text-xs text-muted-foreground">{t("shipments.createHint")}</p>}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("trips.cancel")}</Button>
          <Button disabled={saving || !ready} onClick={save}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : creating ? t("shipments.create") : t("trips.saveChanges")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
