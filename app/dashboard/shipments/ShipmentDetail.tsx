"use client";

import { useMemo, useState } from "react";
import { ArrowRight, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { mutate } from "swr";
import { createClient } from "@/lib/supabase/client";
import { selectAll, selectAllByIds } from "@/lib/supabase/select-all";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { formatMutationError } from "@/lib/mutation-error";
import { formatDate } from "@/lib/dates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { getCardDisplayName, cardMeta } from "../use-card-data";
import { useSupabaseQuery, QueryError } from "../use-query";
import { useOptionalSourcingNavigation } from "../SourcingNavigationContext";
import { lotLineGradeLabel } from "../trip/lot-line-model";
import { fetchConditionCodes, fetchLineIdentities, type LineIdentity } from "./line-identity";
import { lineKey, parseDraftShipmentError } from "./lot-location";
import {
  HAND_CARRY, actionCall, actionDate, actionNeedsConfirm, canEditContents, shipmentActions,
  type ShipmentAction, type ShipmentSummary,
} from "./shipment-model";
import ShipmentStatusBadge from "./ShipmentStatusBadge";
import ShipmentDetailsDialog from "./ShipmentDetailsDialog";
import ShipmentCosts from "./ShipmentCosts";
import OverheadPoolPanel from "../OverheadPoolPanel";
import AddLotsDialog from "./AddLotsDialog";

interface Item { shipment_item_id: number; game: string; line_id: number; quantity: number }
interface ItemLot { lot_id: number; shop_label: string | null; acquired_at: string; lines_imported: boolean }
export interface ShipmentContents {
  items: Item[];
  identities: Map<string, LineIdentity>;
  lots: Map<number, ItemLot>;
  conditions: Map<number, string>;
}

export const shipmentItemsKey = (shipmentId: number) => ["shipment-items", shipmentId];

async function fetchContents(shipmentId: number): Promise<ShipmentContents> {
  const supabase = createClient();
  const items = (await selectAll<Item>(
    () => supabase.from("shipment_items").select("shipment_item_id, game, line_id, quantity").eq("shipment_id", shipmentId),
    ["shipment_item_id"],
  )).map((i) => ({ ...i, line_id: Number(i.line_id), quantity: Number(i.quantity) }));
  const [identities, conditions] = await Promise.all([fetchLineIdentities(items), fetchConditionCodes()]);
  const lotIds = [...new Set([...identities.values()].map((i) => i.lotId))];
  const lots = await selectAllByIds<ItemLot>(lotIds, ["lot_id"],
    (chunk) => supabase.from("acquisition_lots").select("lot_id, shop_label, acquired_at, lines_imported").in("lot_id", chunk));
  return { items, identities, conditions, lots: new Map(lots.map((l) => [Number(l.lot_id), l])) };
}

const today = () => new Date().toISOString().slice(0, 10);

// One shipment: its details, the status moves the backend allows from where
// it is, what it carries (grouped by lot, quantities editable while the
// backend lets the contents change) and its hand-entered costs.
export default function ShipmentDetail({ shipment, onChanged }: { shipment: ShipmentSummary; onChanged: () => Promise<void> }) {
  const { t, language } = useTranslation();
  const nav = useOptionalSourcingNavigation();
  const id = shipment.shipment_id;
  const contents = useSupabaseQuery<ShipmentContents>(shipmentItemsKey(id), () => fetchContents(id), { keepPreviousData: false });
  const [editOpen, setEditOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [contentsError, setContentsError] = useState<{ message: string; lotId: number | null } | null>(null);
  const [primaryDate, setPrimaryDate] = useState(today());
  const [redate, setRedate] = useState<{ action: ShipmentAction; date: string } | null>(null);
  const [confirming, setConfirming] = useState<ShipmentAction | null>(null);
  const editable = canEditContents(shipment.status);
  const actions = shipmentActions(shipment.status);

  const changed = async () => {
    await Promise.all([mutate(shipmentItemsKey(id)), onChanged()]);
  };

  async function run(action: ShipmentAction, date: string | null) {
    setActionError(null);
    setBusy(action);
    try {
      const call = actionCall(action, id, date);
      const { error } = await createClient().rpc(call.fn, call.args);
      if (error) throw error;
      setRedate(null);
      await onChanged();
    } catch (e) {
      setActionError(formatMutationError(e));
    } finally {
      setBusy(null);
    }
  }

  async function contentsCall(fn: string, args: Record<string, unknown>, key: string) {
    setContentsError(null);
    setBusy(key);
    try {
      const { error } = await createClient().rpc(fn, args);
      if (error) throw error;
      await changed();
    } catch (e) {
      const draftLot = parseDraftShipmentError(e);
      setContentsError(draftLot != null
        ? { message: t("shipments.finalizeFirst", { id: draftLot }), lotId: draftLot }
        : { message: formatMutationError(e), lotId: null });
      await mutate(shipmentItemsKey(id));
    } finally {
      setBusy(null);
    }
  }

  const setItem = (item: Item, quantity: number) => contentsCall("set_shipment_item", {
    p_shipment_id: id, p_game: item.game, p_line_id: item.line_id, p_quantity: quantity,
  }, `item:${lineKey(item.game, item.line_id)}`);
  const removeLot = (lotId: number) => contentsCall("remove_lot_from_shipment", {
    p_shipment_id: id, p_lot_id: lotId,
  }, `lot:${lotId}`);

  // Items grouped by their lot, lots newest first.
  const groups = useMemo(() => {
    const data = contents.data;
    if (!data) return [];
    const byLot = new Map<number, { item: Item; identity: LineIdentity | undefined }[]>();
    for (const item of data.items) {
      const identity = data.identities.get(lineKey(item.game, item.line_id));
      const lotId = identity?.lotId ?? 0;
      byLot.set(lotId, [...(byLot.get(lotId) ?? []), { item, identity }]);
    }
    return [...byLot.entries()].sort((a, b) => b[0] - a[0]);
  }, [contents.data]);

  const primary: ShipmentAction | null = shipment.status === "planned" ? "markSent"
    : shipment.status === "sent" ? "receive"
      : shipment.status === "lost" ? "found"
        : shipment.status === "cancelled" ? "reopen" : null;
  const secondary = actions.filter((a) => a !== primary);
  const actionLabel = (a: ShipmentAction) => t(`shipments.action.${a}` as TranslationKey);
  const empty = shipment.unit_count === 0;

  const startRedate = (action: ShipmentAction) => setRedate({
    action, date: (action === "redateSent" ? shipment.sent_at : shipment.received_at) ?? today(),
  });

  return (
    <div className="space-y-4 rounded-md border p-3" data-testid="shipment-detail">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-muted-foreground">#{id}</span>
            <h3 className="flex min-w-0 items-center gap-1 font-medium">
              <span className="truncate">{shipment.from_place_name}</span>
              <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-label={t("shipments.to")} />
              <span className="truncate">{shipment.to_place_name}</span>
            </h3>
            <ShipmentStatusBadge status={shipment.status} />
          </div>
          <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
            <span>{t(`shipments.direction.${shipment.direction}` as TranslationKey)}</span>
            {shipment.trip_name
              ? <span>{t("shipments.handCarriedOn", { trip: shipment.trip_name })}</span>
              : shipment.carrier && shipment.carrier !== HAND_CARRY && <span>{t("shipments.carrierIs", { carrier: shipment.carrier })}</span>}
            {shipment.tracking && <span className="break-all">{t("shipments.trackingIs", { tracking: shipment.tracking })}</span>}
            {shipment.sent_at && <span>{t("shipments.sentOn", { date: formatDate(shipment.sent_at, language) })}</span>}
            {shipment.received_at && <span>{t("shipments.receivedOn", { date: formatDate(shipment.received_at, language) })}</span>}
          </div>
          {shipment.notes && <p className="whitespace-pre-wrap text-xs">{shipment.notes}</p>}
        </div>
        <Button variant="outline" size="sm" className="min-h-11 shrink-0 sm:min-h-8" onClick={() => setEditOpen(true)}>
          <Pencil className="mr-1 size-4" />{t("shipments.editDetailsButton")}
        </Button>
      </div>

      {/* Status moves */}
      <div className="space-y-2 rounded-md bg-muted/40 p-3">
        <p className="text-xs text-muted-foreground">{t(`shipments.statusHelp.${shipment.status}` as TranslationKey)}</p>
        {primary && (actionDate(primary) ? (
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs">
              {t(actionDate(primary) === "sent" ? "shipments.sentDate" : "shipments.receivedDate")}
              <Input type="date" value={primaryDate} onChange={(e) => setPrimaryDate(e.target.value)} className="min-h-11 w-40 sm:min-h-9" />
            </label>
            <Button className="min-h-11 sm:min-h-9" disabled={busy != null || !primaryDate || (primary === "markSent" && empty)} onClick={() => run(primary, primaryDate)}>
              {busy === primary ? <Loader2 className="size-4 animate-spin" /> : actionLabel(primary)}
            </Button>
            {primary === "markSent" && empty && <p className="text-xs text-muted-foreground">{t("shipments.addBeforeSending")}</p>}
          </div>
        ) : (
          <Button className="min-h-11 sm:min-h-9" disabled={busy != null} onClick={() => run(primary, null)}>
            {busy === primary ? <Loader2 className="size-4 animate-spin" /> : actionLabel(primary)}
          </Button>
        ))}
        {secondary.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {secondary.map((a) => (
              <Button
                key={a}
                variant="outline"
                size="sm"
                className="min-h-11 sm:min-h-8"
                disabled={busy != null}
                onClick={() => (actionDate(a) ? startRedate(a) : actionNeedsConfirm(a) ? setConfirming(a) : run(a, null))}
              >
                {busy === a ? <Loader2 className="size-4 animate-spin" /> : actionLabel(a)}
              </Button>
            ))}
          </div>
        )}
        {redate && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs">
              {t(actionDate(redate.action) === "sent" ? "shipments.sentDate" : "shipments.receivedDate")}
              <Input type="date" value={redate.date} onChange={(e) => setRedate({ ...redate, date: e.target.value })} className="min-h-11 w-40 sm:min-h-9" />
            </label>
            <Button size="sm" className="min-h-11 sm:min-h-9" disabled={busy != null || !redate.date} onClick={() => run(redate.action, redate.date)}>
              {t("shipments.saveDate")}
            </Button>
            <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-9" onClick={() => setRedate(null)}>{t("trips.cancel")}</Button>
          </div>
        )}
        {actionError && <p role="alert" className="text-xs text-destructive">{actionError}</p>}
      </div>

      {/* Contents */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">
            {t("shipments.contents")}{" "}
            <span className="font-normal text-muted-foreground">{t("shipments.contentsSummary", { lots: shipment.lot_ids.length, units: shipment.unit_count })}</span>
          </h4>
          {editable && (
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setAddOpen(true)}>
              <Plus className="mr-1 size-4" />{t("shipments.addLots")}
            </Button>
          )}
        </div>
        {!editable && (
          <p className="text-xs text-muted-foreground">
            {t(shipment.status === "lost" ? "shipments.contentsLockedLost" : "shipments.contentsLocked")}
          </p>
        )}
        {contents.error && <QueryError error={contents.error} onRetry={contents.retry} />}
        {contents.isLoading && <p role="status" className="text-xs text-muted-foreground">{t("common.loading")}</p>}
        {contentsError && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
            <span>{contentsError.message}</span>
            {contentsError.lotId != null && nav && (
              <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => nav.openLot(contentsError.lotId!)}>
                {t("lots.openLot", { id: contentsError.lotId })}
              </Button>
            )}
          </div>
        )}
        {contents.data && contents.data.items.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("shipments.empty")}</p>
        )}
        {groups.map(([lotId, rows]) => {
          const lot = contents.data?.lots.get(lotId);
          return (
            <div key={lotId} className="rounded-md border">
              <div className="flex flex-col gap-1 border-b bg-muted/30 px-3 py-2 text-sm sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">#{lotId}</span>
                  <span className="min-w-0 truncate font-medium">
                    {lot ? lot.shop_label || formatDate(lot.acquired_at, language) : t("lots.lotNumber", { id: lotId })}
                  </span>
                  {lot && !lot.lines_imported && <span className="shrink-0 text-xs text-amber-600 dark:text-amber-400">{t("lots.draft")}</span>}
                </div>
                <div className="flex shrink-0 flex-wrap gap-1">
                {nav && (
                  <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-7" onClick={() => nav.openLot(lotId)}>
                    {t("lots.openLot", { id: lotId })}
                  </Button>
                )}
                {editable && (
                  <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-7" disabled={busy != null} onClick={() => removeLot(lotId)}>
                    {busy === `lot:${lotId}` ? <Loader2 className="size-4 animate-spin" /> : t("shipments.removeLot")}
                  </Button>
                )}
                </div>
              </div>
              <ul className="divide-y">
                {rows.map(({ item, identity }) => {
                  const name = identity ? getCardDisplayName({ regional_name: identity.regionalName, english_name: identity.englishName }, language) : `#${item.line_id}`;
                  const meta = identity
                    ? identity.game === "pokemon_sealed"
                      ? [identity.setCode, identity.sealedLabel].filter(Boolean).join(" · ")
                      : [cardMeta(identity.setCode, identity.cardNumber, identity.variantLabel),
                        identity.conditionId != null ? contents.data?.conditions.get(identity.conditionId) : null,
                        lotLineGradeLabel(identity.psaGrade)].filter(Boolean).join(" · ")
                    : "";
                  const key = `item:${lineKey(item.game, item.line_id)}`;
                  return (
                    <li key={item.shipment_item_id} className="flex items-center gap-2 px-3 py-2 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 break-words">{name}</div>
                        {meta && <div className="break-words text-xs text-muted-foreground">{meta}</div>}
                      </div>
                      {editable ? (
                        <>
                          <Input
                            key={`${item.shipment_item_id}-${item.quantity}`}
                            type="number"
                            min={1}
                            max={identity?.quantity}
                            defaultValue={item.quantity}
                            aria-label={t("shipments.quantityOf", { name })}
                            className="min-h-11 w-16 sm:min-h-8"
                            onBlur={(e) => {
                              const next = Math.floor(Number(e.target.value));
                              if (Number.isFinite(next) && next > 0 && next !== item.quantity) void setItem(item, next);
                              else e.target.value = String(item.quantity);
                            }}
                          />
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {identity ? t("shipments.ofQuantity", { n: identity.quantity }) : ""}
                          </span>
                          <Button variant="ghost" size="icon" className="size-11 shrink-0 sm:size-7" disabled={busy != null} aria-label={t("shipments.removeLine", { name })} onClick={() => setItem(item, 0)}>
                            {busy === key ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
                          </Button>
                        </>
                      ) : (
                        <span className="shrink-0 tabular-nums">×{item.quantity}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>

      <ShipmentCosts shipment={shipment} onChanged={onChanged} />
      {/* Costs complete freezes the costs into the carried cards (backend
          000731); renders nothing before the migration. */}
      <OverheadPoolPanel pool={{ kind: "shipment", shipmentId: shipment.shipment_id }} version={`${shipment.status}:${shipment.cost_count}:${shipment.cost_usd}:${shipment.unit_count}`} onChanged={onChanged} />

      <ShipmentDetailsDialog open={editOpen} onOpenChange={setEditOpen} shipment={shipment} onSaved={() => onChanged()} />
      {editable && (
        <AddLotsDialog
          open={addOpen}
          onOpenChange={setAddOpen}
          shipment={shipment}
          current={contents.data?.items ?? []}
          onChanged={changed}
        />
      )}
      <AlertDialog open={confirming != null} onOpenChange={(open) => { if (!open) setConfirming(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirming ? actionLabel(confirming) : ""}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirming ? t(`shipments.confirm.${confirming}` as TranslationKey, { id }) : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("trips.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { const a = confirming; setConfirming(null); if (a) void run(a, null); }}>
              {confirming ? actionLabel(confirming) : ""}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
