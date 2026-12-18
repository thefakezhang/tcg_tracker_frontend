"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { mutate } from "swr";
import { createClient } from "@/lib/supabase/client";
import { selectAll } from "@/lib/supabase/select-all";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { formatUsd } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useSupabaseQuery, QueryError } from "./use-query";
import { useTrips } from "./TripContext";
import { useSourcingNavigation } from "./SourcingNavigationContext";
import { readUrlParam, writeUrlParam } from "./url-params";
import LotManager from "./trip/LotManager";
import LotDialog from "./trip/LotDialog";
import { arrivalOf } from "./trip/lot-arrival";
import LocationConflicts, { LOCATION_CONFLICTS_KEY } from "./shipments/LocationConflicts";
import { placeName, useStockPlaces } from "./shipments/use-stock-places";
import {
  LINE_LOCATION_COLUMNS, LOCATION_FILTERS, summarizeLotLocations,
  type LineLocationRow, type LocationFilter, type LotLocation,
} from "./shipments/lot-location";
import {
  DEFAULT_LOT_FILTERS, LOTS_VIEW_KEY, LOT_LIST_COLUMNS, LOT_PARAM, filterLots, parseLotParam,
  type LotFilters, type LotListRow, type StatusFilter,
} from "./lots-view-model";

const PAGE = 60;

interface LotsData { lots: LotListRow[]; locations: Map<number, LotLocation> }

// Every lot and every line's location: both grow with the data, so both page.
async function fetchLotsData(): Promise<LotsData> {
  const supabase = createClient();
  const [lots, lines] = await Promise.all([
    selectAll<LotListRow>(() => supabase.from("acquisition_lots").select(LOT_LIST_COLUMNS), ["lot_id"]),
    selectAll<LineLocationRow>(
      () => supabase.from("lot_line_location_summary_v").select(LINE_LOCATION_COLUMNS),
      ["game", "line_id"],
    ),
  ]);
  return {
    lots: lots.map((l) => ({ ...l, lot_id: Number(l.lot_id) })),
    locations: summarizeLotLocations(lines),
  };
}

// The Lots page (dual-mode sourcing phase 1, backend #3341): every lot,
// including the ones no trip carries (a partner's stock, US buys, found
// stock), filtered by trip, by where its units are (lot_line_location_summary_v)
// and by status. Selecting a lot opens the same lot workspace the trip pages
// use. See docs/shipments.md.
export default function LotsView() {
  const { t, language } = useTranslation();
  const { trips } = useTrips();
  const { places } = useStockPlaces();
  const nav = useSourcingNavigation();
  const query = useSupabaseQuery<LotsData>(LOTS_VIEW_KEY, fetchLotsData);
  const [filters, setFilters] = useState<LotFilters>(DEFAULT_LOT_FILTERS);
  const [shown, setShown] = useState(PAGE);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedLot, setSelectedLot] = useState<number | null>(() => parseLotParam(readUrlParam(LOT_PARAM)));
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => { writeUrlParam(LOT_PARAM, selectedLot == null ? null : String(selectedLot)); }, [selectedLot]);
  // A lot opened from another page (a shipment, a conflict) arrives here once.
  useEffect(() => {
    const id = nav.consumeTarget("lot");
    if (id != null) setSelectedLot(id);
  }, [nav]);
  useEffect(() => { setShown(PAGE); }, [filters]);

  const data = query.data;
  const rows = useMemo(
    () => (data ? filterLots(data.lots, data.locations, filters) : []),
    [data, filters],
  );
  const refresh = () => { void query.retry(); void mutate(LOCATION_CONFLICTS_KEY); };

  const select = (lotId: number) => {
    setSelectedLot(lotId);
    // On a phone the workspace opens below a long list; bring it up.
    if (window.matchMedia?.("(max-width: 767px)").matches) {
      requestAnimationFrame(() => panelRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
    }
  };

  const arrivalText = (row: LotListRow) => {
    const arrival = arrivalOf(row);
    if (arrival.kind === "trip") {
      return t("arrival.label.trip", { name: trips.find((tr) => tr.trip_id === arrival.tripId)?.name ?? `#${arrival.tripId}` });
    }
    if (arrival.kind === "partner") {
      return t("arrival.label.partner", { name: placeName(places, arrival.placeId) ?? `#${arrival.placeId}` });
    }
    return t("arrival.label.here");
  };

  const locationText = (loc: LotLocation | undefined) => {
    if (!loc) return "";
    const parts: string[] = [];
    if (loc.home) parts.push(t("location.unitsHome", { n: loc.home }));
    if (loc.atPlaces) parts.push(t("location.unitsAtPartner", { n: loc.atPlaces }));
    if (loc.inTransit) parts.push(t("location.unitsInTransit", { n: loc.inTransit }));
    if (loc.lost) parts.push(t("location.unitsLost", { n: loc.lost }));
    return parts.join(" · ");
  };

  const setFilter = <K extends keyof LotFilters>(key: K, value: LotFilters[K]) =>
    setFilters((current) => ({ ...current, [key]: value }));
  const selectClass = "min-h-11 w-full rounded-md border bg-background px-2 text-sm sm:min-h-9";

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{t("lots.title")}</h2>
          <p className="text-xs text-muted-foreground">{t("lots.subtitle")}</p>
        </div>
        <Button size="sm" className="min-h-11 sm:min-h-8" onClick={() => setCreateOpen(true)}>
          <Plus className="mr-1 size-4" />{t("trips.newLot")}
        </Button>
      </div>

      <LocationConflicts />

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Input
          value={filters.search}
          onChange={(e) => setFilter("search", e.target.value)}
          placeholder={t("lots.searchPlaceholder")}
          aria-label={t("lots.search")}
          className="min-h-11 sm:min-h-9"
        />
        <select
          aria-label={t("lots.filterTrip")}
          value={String(filters.trip)}
          onChange={(e) => setFilter("trip", e.target.value === "all" || e.target.value === "none" ? e.target.value : Number(e.target.value))}
          className={selectClass}
        >
          <option value="all">{t("lots.tripAll")}</option>
          <option value="none">{t("lots.tripNone")}</option>
          {trips.map((tr) => <option key={tr.trip_id} value={tr.trip_id}>{tr.name}</option>)}
        </select>
        <select
          aria-label={t("lots.filterLocation")}
          value={filters.location}
          onChange={(e) => setFilter("location", e.target.value as LocationFilter)}
          className={selectClass}
        >
          {LOCATION_FILTERS.map((f) => <option key={f} value={f}>{t(`lots.location.${f}` as TranslationKey)}</option>)}
        </select>
        <select
          aria-label={t("lots.filterStatus")}
          value={filters.status}
          onChange={(e) => setFilter("status", e.target.value as StatusFilter)}
          className={selectClass}
        >
          <option value="all">{t("lots.statusAll")}</option>
          <option value="draft">{t("lots.statusDraft")}</option>
          <option value="finalized">{t("lots.statusFinalized")}</option>
        </select>
      </div>

      {query.error && <QueryError error={query.error} onRetry={query.retry} />}
      {query.isLoading && !query.data && <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>}

      {query.data && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t("lots.count", { n: rows.length, total: query.data.lots.length })}</p>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {query.data.lots.length === 0 ? t("trips.noLots") : t("lots.noMatch")}
            </p>
          ) : (
            <div className="max-h-[26rem] divide-y overflow-y-auto rounded-md border">
              {rows.slice(0, shown).map((row) => {
                const loc = locationText(data?.locations.get(row.lot_id));
                return (
                  <button
                    key={row.lot_id}
                    type="button"
                    aria-pressed={selectedLot === row.lot_id}
                    onClick={() => select(row.lot_id)}
                    className={`block min-h-11 w-full px-3 py-2 text-left text-sm ${selectedLot === row.lot_id ? "bg-accent" : "hover:bg-accent/50"}`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">#{row.lot_id}</span>
                      <span className="min-w-0 flex-1 truncate font-medium">{row.shop_label || formatDate(row.acquired_at, language)}</span>
                      <Badge variant={row.lines_imported ? "secondary" : "outline"} className="shrink-0">
                        {row.lines_imported ? t("trips.finalized") : t("lots.draft")}
                      </Badge>
                    </div>
                    <div className="mt-0.5 flex min-w-0 flex-wrap gap-x-2 text-xs text-muted-foreground">
                      <span>{formatDate(row.acquired_at, language)}</span>
                      <span>{arrivalText(row)}</span>
                      <span>{row.leg === "export" ? t("trips.legExport") : t("trips.legImport")}</span>
                      <span className="tabular-nums">
                        {row.total_cost_usd == null ? t("trips.lotTotalFromItems") : formatUsd(Number(row.total_cost_usd))}
                      </span>
                    </div>
                    {loc && <div className="mt-0.5 text-xs">{loc}</div>}
                  </button>
                );
              })}
              {rows.length > shown && (
                <div className="p-2 text-center">
                  <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setShown((n) => n + PAGE)}>
                    {t("lots.showMore", { n: Math.min(PAGE, rows.length - shown) })}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div ref={panelRef} className="scroll-mt-4">
        {selectedLot != null ? (
          <LotManager lotId={selectedLot} onSelectLot={setSelectedLot} onLotsChanged={refresh} />
        ) : (
          query.data && query.data.lots.length > 0 && <p className="text-sm text-muted-foreground">{t("lots.selectHint")}</p>
        )}
      </div>

      <LotDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        lot={null}
        onSaved={(lotId) => { refresh(); setSelectedLot(lotId); }}
      />
    </div>
  );
}
