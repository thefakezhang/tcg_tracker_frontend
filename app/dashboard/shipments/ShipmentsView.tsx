"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, MapPin, Plus } from "lucide-react";
import { mutate } from "swr";
import { createClient } from "@/lib/supabase/client";
import { selectAll } from "@/lib/supabase/select-all";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { formatUsd } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { Button } from "@/components/ui/button";
import { useSupabaseQuery, QueryError } from "../use-query";
import { useSourcingNavigation } from "../SourcingNavigationContext";
import { readUrlParam, writeUrlParam } from "../url-params";
import { LOTS_VIEW_KEY, SHIPMENT_PARAM, parseShipmentParam } from "../lots-view-model";
import LocationConflicts, { LOCATION_CONFLICTS_KEY } from "./LocationConflicts";
import ShipmentDetail from "./ShipmentDetail";
import ShipmentDetailsDialog from "./ShipmentDetailsDialog";
import PlacesDialog from "./PlacesDialog";
import ShipmentStatusBadge from "./ShipmentStatusBadge";
import {
  SHIPMENT_LIST_FILTERS, SHIPMENT_SUMMARY_COLUMNS, filterShipments, parseShipmentSummary,
  type ShipmentListFilter, type ShipmentSummary,
} from "./shipment-model";

export const SHIPMENTS_KEY = "shipments-summary";

async function fetchShipments(): Promise<ShipmentSummary[]> {
  const supabase = createClient();
  const rows = await selectAll<Record<string, unknown>>(
    () => supabase.from("shipment_summary_v").select(SHIPMENT_SUMMARY_COLUMNS),
    ["shipment_id"],
  );
  return rows.map(parseShipmentSummary);
}

// The Shipments page (dual-mode sourcing phase 1, backend #3341,
// docs/shipments.md): parcels between any two stock places, both directions.
// A shipment is created planned, takes finalized lots or lines, is marked
// sent, then received (or lost, or cancelled), and carries the costs the
// operator enters by hand. Only the RPCs write; this page reads
// shipment_summary_v for the list.
export default function ShipmentsView() {
  const { t, language } = useTranslation();
  const nav = useSourcingNavigation();
  const query = useSupabaseQuery<ShipmentSummary[]>(SHIPMENTS_KEY, fetchShipments);
  const [filter, setFilter] = useState<ShipmentListFilter>("open");
  const [selected, setSelected] = useState<number | null>(() => parseShipmentParam(readUrlParam(SHIPMENT_PARAM)));
  const [createOpen, setCreateOpen] = useState(false);
  const [placesOpen, setPlacesOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => { writeUrlParam(SHIPMENT_PARAM, selected == null ? null : String(selected)); }, [selected]);
  useEffect(() => {
    const id = nav.consumeTarget("shipment");
    if (id != null) setSelected(id);
  }, [nav]);

  const all = useMemo(() => query.data ?? [], [query.data]);
  const rows = useMemo(() => filterShipments(all, filter), [all, filter]);
  const current = all.find((s) => s.shipment_id === selected) ?? null;

  // Anything that moves units or costs changes the list, the lots' locations
  // and possibly the conflicts.
  const refresh = async () => {
    await Promise.all([query.retry(), mutate(LOCATION_CONFLICTS_KEY), mutate(LOTS_VIEW_KEY)]);
  };

  const select = (id: number) => {
    setSelected(id);
    if (window.matchMedia?.("(max-width: 767px)").matches) {
      requestAnimationFrame(() => panelRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
    }
  };

  const dates = (s: ShipmentSummary) => {
    const parts: string[] = [];
    if (s.sent_at) parts.push(t("shipments.sentOn", { date: formatDate(s.sent_at, language) }));
    if (s.received_at) parts.push(t("shipments.receivedOn", { date: formatDate(s.received_at, language) }));
    if (!s.sent_at) parts.push(t("shipments.createdOn", { date: formatDate(s.created_at.slice(0, 10), language) }));
    return parts.join(" · ");
  };

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{t("shipments.title")}</h2>
          <p className="text-xs text-muted-foreground">{t("shipments.subtitle")}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setPlacesOpen(true)}>
            <MapPin className="mr-1 size-4" />{t("places.button")}
          </Button>
          <Button size="sm" className="min-h-11 sm:min-h-8" onClick={() => setCreateOpen(true)}>
            <Plus className="mr-1 size-4" />{t("shipments.new")}
          </Button>
        </div>
      </div>

      <LocationConflicts />

      <div role="tablist" aria-label={t("shipments.filterLabel")} className="flex flex-wrap gap-1">
        {SHIPMENT_LIST_FILTERS.map((f) => (
          <Button
            key={f}
            role="tab"
            aria-selected={filter === f}
            variant={filter === f ? "default" : "outline"}
            size="sm"
            className="min-h-11 sm:min-h-8"
            onClick={() => setFilter(f)}
          >
            {t(`shipments.filter.${f}` as TranslationKey)}
          </Button>
        ))}
      </div>

      {query.error && <QueryError error={query.error} onRetry={query.retry} />}
      {query.isLoading && !query.data && <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>}

      {query.data && (rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{all.length === 0 ? t("shipments.none") : t("shipments.noneInFilter")}</p>
      ) : (
        <div className="max-h-[26rem] divide-y overflow-y-auto rounded-md border">
          {rows.map((s) => (
            <button
              key={s.shipment_id}
              type="button"
              aria-pressed={selected === s.shipment_id}
              onClick={() => select(s.shipment_id)}
              className={`block min-h-11 w-full px-3 py-2 text-left text-sm ${selected === s.shipment_id ? "bg-accent" : "hover:bg-accent/50"}`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 font-mono text-xs text-muted-foreground">#{s.shipment_id}</span>
                <span className="flex min-w-0 flex-1 items-center gap-1 font-medium">
                  <span className="truncate">{s.from_place_name}</span>
                  <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-label={t("shipments.to")} />
                  <span className="truncate">{s.to_place_name}</span>
                </span>
                <ShipmentStatusBadge status={s.status} />
              </div>
              <div className="mt-0.5 flex min-w-0 flex-wrap gap-x-2 text-xs text-muted-foreground">
                <span>{t(`shipments.direction.${s.direction}` as TranslationKey)}</span>
                <span>{dates(s)}</span>
                {s.trip_name && <span>{t("shipments.handCarriedOn", { trip: s.trip_name })}</span>}
                {!s.trip_name && s.carrier && <span>{s.carrier}</span>}
              </div>
              <div className="mt-0.5 flex min-w-0 flex-wrap gap-x-2 text-xs">
                <span>{t("shipments.contentsSummary", { lots: s.lot_ids.length, units: s.unit_count })}</span>
                <span className="tabular-nums">
                  {s.cost_count > 0 ? t("shipments.costsSummary", { usd: formatUsd(s.cost_usd), n: s.cost_count }) : t("shipments.noCosts")}
                </span>
              </div>
            </button>
          ))}
        </div>
      ))}

      <div ref={panelRef} className="scroll-mt-4">
        {current ? (
          <ShipmentDetail key={current.shipment_id} shipment={current} onChanged={refresh} />
        ) : selected != null && query.data ? (
          <p className="text-sm text-muted-foreground">{t("shipments.notFound", { id: selected })}</p>
        ) : null}
      </div>

      <ShipmentDetailsDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        shipment={null}
        onSaved={async (id) => { await refresh(); setSelected(id); setFilter((f) => (f === "open" || f === "all" || f === "planned" ? f : "open")); }}
      />
      <PlacesDialog open={placesOpen} onOpenChange={setPlacesOpen} />
    </div>
  );
}
