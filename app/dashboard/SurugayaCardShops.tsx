"use client";

import { ExternalLink } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { useTranslation } from "@/lib/i18n";
import { formatJpy, formatUsd } from "@/lib/money";
import { createClient } from "@/lib/supabase/client";
import {
  ONLINE_SHOP,
  parseCardShop,
  readSettings,
  shopViewHref,
  surugayaUrl,
  type CardShop,
} from "./surugaya-shops";
import { useSupabaseQuery } from "./use-query";

// Card detail: the Suruga-ya shops holding a copy of this card, each with how
// much else at that shop is worth buying, so a buyer looking at one card picks
// the shop whose order it fills out best (backend #3642, surugaya_card_stores).
// Each shop opens the Suruga-ya shops view in a new tab, leaving this card open.
// Renders nothing when no shop holds a copy or the read fails: it is a lead,
// never a price this dialog depends on.
export function SurugayaCardShops({ cardId }: { cardId: number }) {
  const { t } = useTranslation();
  const settings = readSettings();
  const { data } = useSupabaseQuery(
    ["surugaya-card-shops", cardId, settings.feePct, settings.minNetUsd, settings.minRoiPct],
    async () => {
      const { data, error } = await createClient().rpc("surugaya_card_stores", {
        p_card_id: cardId,
        p_agent_fee_pct: settings.feePct,
        p_min_net_usd: settings.minNetUsd,
        p_min_roi_pct: settings.minRoiPct,
      });
      if (error) throw error;
      return ((data ?? []) as unknown[]).map(parseCardShop).filter((s): s is CardShop => s !== null);
    },
    { keepPreviousData: false },
  );
  if (!data || data.length === 0) return null;
  return (
    <section aria-label={t("surugayaShops.cardShopsTitle")} className="flex flex-col gap-2 rounded-md border p-3 text-sm">
      <div>
        <h3 className="font-medium">{t("surugayaShops.cardShopsTitle")}</h3>
        <p className="text-xs text-muted-foreground">{t("surugayaShops.cardShopsNote")}</p>
      </div>
      <ul className="flex flex-col divide-y">
        {data.map((s) => {
          const listing = surugayaUrl(s.listing_url);
          return (
            <li key={`${s.store_code}|${s.product_id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
              <a
                href={shopViewHref(s.store_code)}
                target="_blank"
                rel="noreferrer"
                className="min-w-0 flex-1 truncate font-medium text-primary underline-offset-2 hover:underline"
              >
                {s.store_code === ONLINE_SHOP ? t("surugayaShops.onlineShop") : s.store_name}
              </a>
              <Badge variant="outline" title={s.condition_text}>{s.condition_code}</Badge>
              <span className="tabular-nums">{formatJpy(s.price_jpy)}</span>
              <span className="text-xs text-muted-foreground">
                {t("surugayaShops.cardShopsWorth", { count: s.worth_cards, net: formatUsd(s.worth_net_usd) })}
              </span>
              {listing && (
                <a
                  href={listing}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={t("surugayaShops.openListingAt", { shop: s.store_name })}
                  className="inline-flex size-11 items-center justify-center text-primary sm:size-7"
                >
                  <ExternalLink className="size-4" />
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
