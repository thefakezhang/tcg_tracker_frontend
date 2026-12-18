"use client";

import { AlertTriangle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { selectAll } from "@/lib/supabase/select-all";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { getCardDisplayName, cardMeta } from "../use-card-data";
import { useSupabaseQuery } from "../use-query";
import { useOptionalSourcingNavigation } from "../SourcingNavigationContext";
import { lotLineGradeLabel } from "../trip/lot-line-model";
import { fetchLineIdentities, type LineIdentity } from "./line-identity";
import {
  LOCATION_CONFLICT_COLUMNS, conflictReasonKey, lineKey, type LocationConflict,
} from "./lot-location";

export const LOCATION_CONFLICTS_KEY = "lot-location-conflicts";

interface ConflictRows { rows: LocationConflict[]; identities: Map<string, LineIdentity> }

async function fetchConflicts(): Promise<ConflictRows> {
  const supabase = createClient();
  const rows = (await selectAll<LocationConflict>(
    () => supabase.from("lot_line_location_conflicts_v").select(LOCATION_CONFLICT_COLUMNS),
    ["game", "line_id"],
  )).map((r) => ({ ...r, line_id: Number(r.line_id), lot_id: Number(r.lot_id) }));
  const identities = rows.length ? await fetchLineIdentities(rows) : new Map<string, LineIdentity>();
  return { rows, identities };
}

// Lines whose location records disagree with the books
// (lot_line_location_conflicts_v, backend 000723). The backend lists them as
// exceptions rather than blocking the sale or shipment that caused them, and
// the hourly estate alert reports them; this puts each one where the operator
// works, in words, with its lot one tap away. Renders nothing when there are
// none.
export default function LocationConflicts() {
  const { t, language } = useTranslation();
  const nav = useOptionalSourcingNavigation();
  const { data } = useSupabaseQuery<ConflictRows>(LOCATION_CONFLICTS_KEY, fetchConflicts);
  if (!data || data.rows.length === 0) return null;

  return (
    <section
      aria-labelledby="location-conflicts-title"
      className="space-y-2 rounded-md border border-amber-500/50 bg-amber-500/5 p-3"
    >
      <h3 id="location-conflicts-title" className="flex items-center gap-2 text-sm font-semibold">
        <AlertTriangle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        {t("location.conflictsTitle", { n: data.rows.length })}
      </h3>
      <p className="text-xs text-muted-foreground">{t("location.conflictsHelp")}</p>
      <ul className="space-y-2">
        {data.rows.map((row) => {
          const id = data.identities.get(lineKey(row.game, row.line_id));
          const name = id ? getCardDisplayName({ regional_name: id.regionalName, english_name: id.englishName }, language) : `#${row.line_id}`;
          const meta = id
            ? (id.game === "pokemon_sealed"
              ? [id.setCode, id.sealedLabel].filter(Boolean).join(" · ")
              : [cardMeta(id.setCode, id.cardNumber, id.variantLabel), lotLineGradeLabel(id.psaGrade)].filter(Boolean).join(" · "))
            : "";
          return (
            <li key={lineKey(row.game, row.line_id)} className="flex flex-col gap-1 rounded-md bg-background/60 p-2 text-sm sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="truncate font-medium">{name}</div>
                {meta && <div className="truncate text-xs text-muted-foreground">{meta}</div>}
                <div className="text-xs">{t(conflictReasonKey(row.reason))}</div>
                <div className="text-xs text-muted-foreground">
                  {t("location.conflictFigures", {
                    bought: Number(row.quantity),
                    held: row.finalized ? Number(row.qty_remaining) : t("location.draft"),
                    away: Number(row.qty_shipped_away),
                  })}
                </div>
              </div>
              {nav ? (
                <Button variant="outline" size="sm" className="min-h-11 shrink-0 self-start sm:min-h-8" onClick={() => nav.openLot(row.lot_id)}>
                  {t("lots.openLot", { id: row.lot_id })}
                </Button>
              ) : (
                <span className="shrink-0 text-xs text-muted-foreground">{t("lots.lotNumber", { id: row.lot_id })}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
