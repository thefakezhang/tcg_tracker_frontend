"use client";

import { useEffect, useState } from "react";
import { Truck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { selectAll } from "@/lib/supabase/select-all";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { useOptionalSourcingNavigation } from "../SourcingNavigationContext";
import {
  LINE_LOCATION_COLUMNS, summarizeLotLocations, type LineLocationRow, type LotLocation,
} from "../shipments/lot-location";
import type { ShipmentStatus } from "../shipments/shipment-model";

interface LotShipment {
  shipment_id: number;
  status: ShipmentStatus;
  from_place_name: string;
  to_place_name: string;
}

// Where one lot's units are and which shipments carry them, under the lot
// header. Read on its own so the lot workspace's line reads stay as they were;
// `version` changes whenever the workspace re-reads the lot's lines (a sale,
// an edit, finalize), and this re-reads with it. A shipment change happens on
// the Shipments page, and coming back remounts it.
export default function LotLocationStrip({ lotId, version = 0 }: { lotId: number; version?: number }) {
  const { t } = useTranslation();
  const nav = useOptionalSourcingNavigation();
  const [loc, setLoc] = useState<LotLocation | null>(null);
  const [shipments, setShipments] = useState<LotShipment[]>([]);

  useEffect(() => {
    let live = true;
    const supabase = createClient();
    (async () => {
      const [lines, carried] = await Promise.all([
        selectAll<LineLocationRow>(
          () => supabase.from("lot_line_location_summary_v").select(LINE_LOCATION_COLUMNS).eq("lot_id", lotId),
          ["game", "line_id"],
        ),
        supabase.from("shipment_summary_v")
          .select("shipment_id, status, from_place_name, to_place_name")
          .contains("lot_ids", [lotId])
          .neq("status", "cancelled")
          .order("shipment_id"),
      ]);
      if (!live) return;
      setLoc(summarizeLotLocations(lines).get(lotId) ?? null);
      setShipments(((carried.data ?? []) as LotShipment[]).map((s) => ({ ...s, shipment_id: Number(s.shipment_id) })));
    })().catch(() => { /* a location read failing leaves the strip empty; the lot itself still works */ });
    return () => { live = false; };
  }, [lotId, version]);

  const parts: string[] = [];
  if (loc?.home) parts.push(t("location.unitsHome", { n: loc.home }));
  if (loc?.atPlaces) parts.push(t("location.unitsAtPartner", { n: loc.atPlaces }));
  if (loc?.inTransit) parts.push(t("location.unitsInTransit", { n: loc.inTransit }));
  if (loc?.lost) parts.push(t("location.unitsLost", { n: loc.lost }));
  if (parts.length === 0 && shipments.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" data-testid="lot-location">
      {parts.length > 0 && <span>{t("location.where")}: {parts.join(" · ")}</span>}
      {shipments.map((s) => {
        const label = t("location.inShipment", {
          id: s.shipment_id, from: s.from_place_name, to: s.to_place_name,
          status: t(`shipments.status.${s.status}` as TranslationKey),
        });
        return nav ? (
          <Button key={s.shipment_id} variant="outline" size="sm" className="min-h-11 sm:min-h-7" onClick={() => nav.openShipment(s.shipment_id)}>
            <Truck className="mr-1 size-3.5" />{label}
          </Button>
        ) : (
          <span key={s.shipment_id} className="inline-flex items-center gap-1"><Truck className="size-3.5" />{label}</span>
        );
      })}
    </div>
  );
}
