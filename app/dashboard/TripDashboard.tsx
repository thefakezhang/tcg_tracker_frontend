"use client";

import { useEffect, useState } from "react";
import { Pencil, Trash2, Loader2, Flag } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Field, FieldGroup } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { useSaving } from "@/lib/use-saving";
import { formatMutationError } from "@/lib/mutation-error";
import { useTrips } from "./TripContext";
import { tripEditWrites } from "./trip-edit-writes";
import { readUrlParam, writeUrlParam } from "./UrlStateSync";
import ImportTab from "./trip/ImportTab";
import SalesTab from "./trip/SalesTab";
import ExportTab from "./trip/ExportTab";
import ExpensesTab from "./trip/ExpensesTab";
import PnlTab from "./trip/PnlTab";
import TripReachoutTab from "./trip/TripReachoutTab";
import TripWatchlistTab from "./trip/TripWatchlistTab";

const STATUSES = ["planning", "active", "closed"] as const;

export default function TripDashboard({ tripId }: { tripId: number }) {
  const { t } = useTranslation();
  const { saving, save } = useSaving();
  const { trips, updateTrip, closeTrip, deleteTrip, setActiveTripId } = useTrips();
  const trip = trips.find((tr) => tr.trip_id === tripId);

  const [editOpen, setEditOpen] = useState(false);
  const [delOpen, setDelOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // The tab is a leaf URL param (?tab=...) so a trip's Sales/Watchlist/... can
  // be linked and survives reload; UrlStateSync drops it when the trip changes.
  const [tab, setTab] = useState(() => readUrlParam("tab") ?? "import");
  useEffect(() => { writeUrlParam("tab", tab === "import" ? null : tab); }, [tab]);
  const [name, setName] = useState("");
  const [startedAt, setStartedAt] = useState("");
  const [endedAt, setEndedAt] = useState("");
  const [status, setStatus] = useState<string>("active");

  function openEdit() {
    if (!trip) return;
    setName(trip.name);
    setStartedAt(trip.started_at ?? "");
    setEndedAt(trip.ended_at ?? "");
    setStatus(trip.status);
    setEditOpen(true);
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{trip?.name}</h2>
        {trip && <Badge variant="secondary">{t(`trips.status${trip.status[0].toUpperCase()}${trip.status.slice(1)}` as TranslationKey)}</Badge>}
        <div className="ml-auto flex items-center gap-2">
          {trip && trip.status !== "closed" && (
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="outline" size="sm" />}>
                <Flag className="size-4 mr-1" />{t("trips.finishTrip")}
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("trips.finishTrip")}</AlertDialogTitle>
                  <AlertDialogDescription>{t("trips.finishTripConfirm")}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("trips.cancel")}</AlertDialogCancel>
                  <AlertDialogAction disabled={saving} onClick={() => save(() => closeTrip(tripId))}>
                    {t("trips.finishTrip")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
          <Button variant="outline" size="sm" onClick={openEdit}>
            <Pencil className="size-4 mr-1" />{t("trips.edit")}
          </Button>
          <AlertDialog open={delOpen} onOpenChange={setDelOpen}>
            <AlertDialogTrigger render={<Button variant="outline" size="sm" />}>
              <Trash2 className="size-4" />
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("trips.deleteConfirm")}</AlertDialogTitle>
                <AlertDialogDescription>{t("trips.deleteConfirmDesc")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("trips.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={async () => {
                    // Close the dialog first, then delete and navigate on a later
                    // tick — so base-ui has committed the close and released the
                    // body pointer-events lock before this dashboard unmounts.
                    setDelOpen(false);
                    setDeleteError(null);
                    try {
                      await deleteTrip(tripId);
                    } catch (e) {
                      // A hand-carried shipment holds the trip (foreign key
                      // shipments_trip_id_fkey); say so instead of the
                      // constraint's name.
                      const { code, message } = (e ?? {}) as { code?: string; message?: string };
                      setDeleteError(code === "23503" && /shipments_trip_id_fkey/.test(message ?? "")
                        ? t("trips.deleteBlockedByShipment")
                        : formatMutationError(e));
                      return;
                    }
                    setTimeout(() => setActiveTripId(0), 0);
                  }}
                >
                  {t("trips.delete")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
      {deleteError && <p role="alert" className="text-xs text-destructive">{deleteError}</p>}

      {/* Controlled + lazy: only the active tab mounts, so opening a trip
          fires one tab's queries instead of all five at once (which overloaded
          the connection and left sections intermittently blank). */}
      <Tabs value={tab} onValueChange={(v) => setTab(String(v))} className="min-w-0 space-y-4">
        <TabsList className="max-w-full justify-start overflow-x-auto">
          <TabsTrigger className="shrink-0" value="export">{t("trips.tabExport")}</TabsTrigger>
          <TabsTrigger className="shrink-0" value="import">{t("trips.tabImport")}</TabsTrigger>
          <TabsTrigger className="shrink-0" value="watchlist">{t("trips.tabWatchlist")}</TabsTrigger>
          <TabsTrigger className="shrink-0" value="sales">{t("trips.tabSales")}</TabsTrigger>
          <TabsTrigger className="shrink-0" value="expenses">{t("trips.tabExpenses")}</TabsTrigger>
          <TabsTrigger className="shrink-0" value="pnl">{t("trips.tabPnl")}</TabsTrigger>
          <TabsTrigger className="shrink-0" value="reachout">{t("trips.tabReachout")}</TabsTrigger>
        </TabsList>
        <TabsContent value="export">{tab === "export" && <ExportTab tripId={tripId} />}</TabsContent>
        <TabsContent value="import">{tab === "import" && <ImportTab tripId={tripId} />}</TabsContent>
        <TabsContent value="watchlist">{tab === "watchlist" && <TripWatchlistTab tripId={tripId} />}</TabsContent>
        <TabsContent value="sales">{tab === "sales" && <SalesTab tripId={tripId} />}</TabsContent>
        <TabsContent value="expenses">{tab === "expenses" && <ExpensesTab tripId={tripId} />}</TabsContent>
        <TabsContent value="pnl">{tab === "pnl" && <PnlTab tripId={tripId} />}</TabsContent>
        <TabsContent value="reachout">{tab === "reachout" && <TripReachoutTab tripId={tripId} tripEnd={trip?.ended_at ?? null} />}</TabsContent>
      </Tabs>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>{t("trips.editTrip")}</DialogTitle></DialogHeader>
          <FieldGroup>
            <Field><Label>{t("trips.name")}</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
            <Field><Label>{t("trips.startedAt")}</Label>
              <Input type="date" value={startedAt} onChange={(e) => setStartedAt(e.target.value)} /></Field>
            <Field><Label>{t("trips.endedAt")}</Label>
              <Input type="date" value={endedAt} onChange={(e) => setEndedAt(e.target.value)} /></Field>
            <Field><Label>{t("trips.status")}</Label>
              <select value={status} onChange={(e) => setStatus(e.target.value)}
                className="h-9 rounded-md border bg-background px-2 text-sm">
                {STATUSES.map((s) => (
                  <option key={s} value={s}>{t(`trips.status${s[0].toUpperCase()}${s.slice(1)}` as TranslationKey)}</option>
                ))}
              </select>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setEditOpen(false)}>{t("trips.cancel")}</Button>
            <Button disabled={!name.trim() || saving} onClick={async () => {
              const ok = await save(async () => {
                // Closing goes through close_trip alone, which also freezes the
                // trip's travel and refuses while a Japan lot is a draft; see
                // trip-edit-writes.ts.
                const { update, close } = tripEditWrites(trip?.status, {
                  name: name.trim(),
                  started_at: startedAt || null,
                  ended_at: endedAt || null,
                  status,
                });
                await updateTrip(tripId, update);
                // Closing here retires the trip's watchlist too, so the status
                // dropdown and the Watchlist tab's Finish button behave the same.
                if (close) await closeTrip(tripId);
              });
              if (ok) setEditOpen(false);
            }}>{saving ? <Loader2 className="size-4 animate-spin" /> : t("trips.saveChanges")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
