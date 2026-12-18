"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, Plus } from "lucide-react";
import { mutate } from "swr";
import { createClient } from "@/lib/supabase/client";
import { selectAll, selectAllByIds } from "@/lib/supabase/select-all";
import { useTranslation } from "@/lib/i18n";
import { formatMutationError } from "@/lib/mutation-error";
import { formatDate } from "@/lib/dates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getCardDisplayName, cardMeta } from "../use-card-data";
import { useSupabaseQuery, QueryError } from "../use-query";
import { useOptionalSourcingNavigation } from "../SourcingNavigationContext";
import { lotLineGradeLabel } from "../trip/lot-line-model";
import { fetchLineIdentities, type LineIdentity } from "./line-identity";
import {
  availableLines, groupAvailableByLot, lineKey, parseDraftShipmentError,
  type AvailableLine, type AvailableLot, type HeldLine, type ReservedLine,
} from "./lot-location";
import type { ShipmentSummary } from "./shipment-model";

interface CandidateLot { lot_id: number; shop_label: string | null; acquired_at: string; lines_imported: boolean }
interface Candidates {
  available: AvailableLot[];
  drafts: CandidateLot[];
  lots: Map<number, CandidateLot>;
}

const PAGE = 40;
const candidatesKey = (shipmentId: number) => ["shipment-candidates", shipmentId];

// What the shipment's from place can still send: its units of each line
// (lot_line_location_v, state home for home and at_place for a partner's or
// shop's place) less what planned shipments from there already reserve, the
// rule lot_line_place_availability applies. Drafts held there are listed apart,
// because the backend ships finalized lots only.
async function fetchCandidates(shipment: ShipmentSummary): Promise<Candidates> {
  const supabase = createClient();
  const from = shipment.from_place_id;
  const fromHome = shipment.from_place_kind === "home";
  const [heldRows, planned] = await Promise.all([
    selectAll<{ game: string; line_id: number; lot_id: number; qty: number; finalized: boolean }>(
      () => supabase.from("lot_line_location_v")
        .select("game, line_id, lot_id, qty, finalized")
        .eq("place_id", from)
        .eq("state", fromHome ? "home" : "at_place"),
      ["game", "line_id"],
    ),
    selectAll<{ shipment_id: number }>(
      () => supabase.from("shipments").select("shipment_id").eq("status", "planned").eq("from_place_id", from),
      ["shipment_id"],
    ),
  ]);
  const reserved = planned.length === 0 ? [] : await selectAllByIds<ReservedLine & { shipment_item_id: number }>(
    planned.map((p) => Number(p.shipment_id)),
    ["shipment_item_id"],
    (chunk) => supabase.from("shipment_items").select("shipment_item_id, game, line_id, quantity").in("shipment_id", chunk),
  );
  const held: HeldLine[] = heldRows
    .filter((r) => r.finalized)
    .map((r) => ({ game: r.game, line_id: Number(r.line_id), lot_id: Number(r.lot_id), held: Number(r.qty) }));
  const available = groupAvailableByLot(availableLines(held, reserved.map((r) => ({ ...r, line_id: Number(r.line_id) }))));

  // A draft has no units at home until it is finalized, so a home draft is
  // found by its origin; a partner's draft shows up at its place.
  const draftIds = new Set(heldRows.filter((r) => !r.finalized).map((r) => Number(r.lot_id)));
  if (fromHome) {
    const { data, error } = await supabase.from("acquisition_lots")
      .select("lot_id").eq("lines_imported", false).is("origin_place_id", null);
    if (error) throw error;
    for (const row of (data ?? []) as { lot_id: number }[]) draftIds.add(Number(row.lot_id));
  }
  const lotIds = [...new Set([...available.map((a) => a.lotId), ...draftIds])];
  const lots = await selectAllByIds<CandidateLot>(lotIds, ["lot_id"],
    (chunk) => supabase.from("acquisition_lots").select("lot_id, shop_label, acquired_at, lines_imported").in("lot_id", chunk));
  const lotMap = new Map(lots.map((l) => [Number(l.lot_id), { ...l, lot_id: Number(l.lot_id) }]));
  return {
    available,
    drafts: [...draftIds].map((lotId) => lotMap.get(lotId)).filter((l): l is CandidateLot => !!l && !l.lines_imported)
      .sort((a, b) => b.lot_id - a.lot_id),
    lots: lotMap,
  };
}

// Adds a whole lot (add_lot_to_shipment: every line, everything still free at
// the from place) or single lines with a quantity (set_shipment_item).
export default function AddLotsDialog({ open, onOpenChange, shipment, current, onChanged }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shipment: ShipmentSummary;
  current: { game: string; line_id: number; quantity: number }[];
  onChanged: () => Promise<void>;
}) {
  const { t, language } = useTranslation();
  const nav = useOptionalSourcingNavigation();
  const id = shipment.shipment_id;
  const query = useSupabaseQuery<Candidates>(open ? candidatesKey(id) : null, () => fetchCandidates(shipment), { keepPreviousData: false });
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; lotId: number | null } | null>(null);

  useEffect(() => { if (open) { setSearch(""); setShown(PAGE); setExpanded(null); setError(null); } }, [open]);

  const matches = (lotId: number) => {
    const term = search.trim().toLowerCase();
    if (!term) return true;
    if (/^#?\d+$/.test(term)) return lotId === Number(term.replace("#", ""));
    return (query.data?.lots.get(lotId)?.shop_label ?? "").toLowerCase().includes(term);
  };
  const available = (query.data?.available ?? []).filter((a) => matches(a.lotId));
  const drafts = (query.data?.drafts ?? []).filter((d) => matches(d.lot_id));
  const inShipment = useMemo(() => new Map(current.map((c) => [lineKey(c.game, c.line_id), c.quantity])), [current]);

  async function call(fn: string, args: Record<string, unknown>, key: string) {
    setError(null);
    setBusy(key);
    try {
      const { error: rpcError } = await createClient().rpc(fn, args);
      if (rpcError) throw rpcError;
      await Promise.all([onChanged(), mutate(candidatesKey(id))]);
    } catch (e) {
      const draftLot = parseDraftShipmentError(e);
      setError(draftLot != null
        ? { message: t("shipments.finalizeFirst", { id: draftLot }), lotId: draftLot }
        : { message: formatMutationError(e), lotId: null });
    } finally {
      setBusy(null);
    }
  }

  const lotLabel = (lotId: number) => {
    const lot = query.data?.lots.get(lotId);
    return lot ? lot.shop_label || formatDate(lot.acquired_at, language) : t("lots.lotNumber", { id: lotId });
  };
  const openLot = (lotId: number) => { onOpenChange(false); nav?.openLot(lotId); };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto [&>*]:min-w-0 sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("shipments.addLotsTitle", { place: shipment.from_place_name })}</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">{t("shipments.addLotsHelp")}</p>
        <Input
          value={search}
          onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }}
          placeholder={t("lots.searchPlaceholder")}
          aria-label={t("lots.search")}
          className="min-h-11 sm:min-h-9"
        />
        {query.error && <QueryError error={query.error} onRetry={query.retry} />}
        {query.isLoading && <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>}
        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
            <span>{error.message}</span>
            {error.lotId != null && nav && (
              <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => openLot(error.lotId!)}>
                {t("lots.openLot", { id: error.lotId })}
              </Button>
            )}
          </div>
        )}
        {query.data && available.length === 0 && drafts.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("shipments.nothingToAdd", { place: shipment.from_place_name })}</p>
        )}
        {available.length > 0 && (
          <ul className="divide-y rounded-md border">
            {available.slice(0, shown).map((lot) => (
              <li key={lot.lotId} className="text-sm">
                <div className="flex items-center gap-2 px-2 py-1.5">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0 sm:size-8"
                    aria-expanded={expanded === lot.lotId}
                    aria-label={t("shipments.showLines", { id: lot.lotId })}
                    onClick={() => setExpanded((cur) => (cur === lot.lotId ? null : lot.lotId))}
                  >
                    {expanded === lot.lotId ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                  </Button>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 gap-2">
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">#{lot.lotId}</span>
                      <span className="truncate">{lotLabel(lot.lotId)}</span>
                    </div>
                    <div className="text-xs text-muted-foreground">{t("shipments.unitsAvailable", { n: lot.units, lines: lot.lines.length })}</div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11 shrink-0 sm:min-h-8"
                    disabled={busy != null}
                    onClick={() => call("add_lot_to_shipment", { p_shipment_id: id, p_lot_id: lot.lotId }, `lot:${lot.lotId}`)}
                  >
                    {busy === `lot:${lot.lotId}` ? <Loader2 className="size-4 animate-spin" /> : <><Plus className="mr-1 size-4" />{t("shipments.addWholeLot")}</>}
                  </Button>
                </div>
                {expanded === lot.lotId && (
                  <LotLines
                    lines={lot.lines}
                    inShipment={inShipment}
                    busy={busy}
                    onAdd={(line, qty) => call("set_shipment_item", {
                      p_shipment_id: id, p_game: line.game, p_line_id: line.line_id,
                      p_quantity: (inShipment.get(lineKey(line.game, line.line_id)) ?? 0) + qty,
                    }, `line:${lineKey(line.game, line.line_id)}`)}
                  />
                )}
              </li>
            ))}
            {available.length > shown && (
              <li className="p-2 text-center">
                <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setShown((n) => n + PAGE)}>
                  {t("lots.showMore", { n: Math.min(PAGE, available.length - shown) })}
                </Button>
              </li>
            )}
          </ul>
        )}
        {drafts.length > 0 && (
          <div className="space-y-1">
            <h4 className="text-sm font-semibold">{t("shipments.draftsTitle")}</h4>
            <p className="text-xs text-muted-foreground">{t("shipments.draftsHelp")}</p>
            <ul className="divide-y rounded-md border">
              {drafts.map((d) => (
                <li key={d.lot_id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">#{d.lot_id}</span>
                  <span className="min-w-0 flex-1 truncate">{lotLabel(d.lot_id)}</span>
                  {nav && (
                    <Button variant="outline" size="sm" className="min-h-11 shrink-0 sm:min-h-8" onClick={() => openLot(d.lot_id)}>
                      {t("shipments.finalizeFirstButton")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// One lot's lines that can still be sent, each with a quantity to add.
function LotLines({ lines, inShipment, busy, onAdd }: {
  lines: AvailableLine[];
  inShipment: Map<string, number>;
  busy: string | null;
  onAdd: (line: AvailableLine, qty: number) => void;
}) {
  const { t, language } = useTranslation();
  const [identities, setIdentities] = useState<Map<string, LineIdentity> | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    fetchLineIdentities(lines).then((map) => { if (live) setIdentities(map); }).catch(() => { if (live) setIdentities(new Map()); });
    return () => { live = false; };
  }, [lines]);

  if (!identities) return <p role="status" className="px-3 pb-2 text-xs text-muted-foreground">{t("common.loading")}</p>;
  return (
    <ul className="space-y-1 px-3 pb-2">
      {lines.map((line) => {
        const key = lineKey(line.game, line.line_id);
        const identity = identities.get(key);
        const name = identity ? getCardDisplayName({ regional_name: identity.regionalName, english_name: identity.englishName }, language) : `#${line.line_id}`;
        const meta = identity
          ? identity.game === "pokemon_sealed"
            ? [identity.setCode, identity.sealedLabel].filter(Boolean).join(" · ")
            : [cardMeta(identity.setCode, identity.cardNumber, identity.variantLabel), lotLineGradeLabel(identity.psaGrade)].filter(Boolean).join(" · ")
          : "";
        const value = qty[key] ?? String(line.available);
        const n = Math.floor(Number(value));
        const valid = Number.isFinite(n) && n > 0 && n <= line.available;
        const already = inShipment.get(key) ?? 0;
        return (
          <li key={key} className="flex items-center gap-2 rounded-md bg-muted/40 px-2 py-1.5 text-sm">
            <div className="min-w-0 flex-1">
              <div className="line-clamp-2 break-words">{name}</div>
              <div className="break-words text-xs text-muted-foreground">
                {[meta, t("shipments.lineAvailable", { n: line.available }), already ? t("shipments.alreadyIn", { n: already }) : ""].filter(Boolean).join(" · ")}
              </div>
            </div>
            <Input
              type="number"
              min={1}
              max={line.available}
              value={value}
              onChange={(e) => setQty((q) => ({ ...q, [key]: e.target.value }))}
              aria-label={t("shipments.quantityOf", { name })}
              className="min-h-11 w-16 sm:min-h-8"
            />
            <Button size="sm" className="min-h-11 shrink-0 sm:min-h-8" disabled={busy != null || !valid} onClick={() => onAdd(line, n)}>
              {busy === `line:${key}` ? <Loader2 className="size-4 animate-spin" /> : t("shipments.addLine")}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
