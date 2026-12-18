"use client";

import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { Badge } from "@/components/ui/badge";
import type { ShipmentStatus } from "./shipment-model";

const TONE: Record<ShipmentStatus, string> = {
  planned: "border-border text-foreground",
  sent: "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  received: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  lost: "border-destructive/40 bg-destructive/10 text-destructive",
  cancelled: "border-border text-muted-foreground line-through",
};

export default function ShipmentStatusBadge({ status }: { status: ShipmentStatus }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={`shrink-0 ${TONE[status] ?? ""}`}>
      {t(`shipments.status.${status}` as TranslationKey)}
    </Badge>
  );
}
