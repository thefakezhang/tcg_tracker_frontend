"use client";

import { useTranslation } from "@/lib/i18n";

// The marker a travel-and-shipping-loaded figure carries while its share is a
// live estimate: the trip has not closed, or the shipment's costs are not
// marked complete, so the books still carry those costs as expenses and the
// share moves as costs are entered (backend 000731,
// docs/overhead_capitalization.md). Once the pool froze the share is booked
// and the tag goes away.
export default function OverheadProvisionalTag() {
  const { t } = useTranslation();
  return (
    <span
      className="ml-1 rounded border border-dashed px-1 text-[10px] font-normal uppercase tracking-wide text-muted-foreground"
      title={t("trips.overheadProvisionalHint")}
    >
      {t("trips.overheadProvisional")}
    </span>
  );
}
