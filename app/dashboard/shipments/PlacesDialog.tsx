"use client";

import { useEffect, useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { formatMutationError } from "@/lib/mutation-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useStockPlaces } from "./use-stock-places";
import type { Partner, PlaceRegion } from "./shipment-model";

const selectClass = "min-h-11 rounded-md border bg-background px-2 text-sm sm:min-h-9";

type Form =
  | { kind: "partner"; partner: Partner | null; name: string; region: PlaceRegion; notes: string; active: boolean }
  | { kind: "shop"; name: string; region: PlaceRegion };

// Where stock can sit: home (one, seeded), a partner's place (created with
// the partner, named alike) and shops we ship to directly. Partners and shops
// are added here through create_partner and create_shop_place; a partner can
// be renamed or set inactive with update_partner, which keeps its customer
// link as it is.
export default function PlacesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const { places, partners, refresh } = useStockPlaces();
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (open) { setForm(null); setError(null); } }, [open]);

  const startPartner = (partner: Partner | null) => {
    setError(null);
    setForm({
      kind: "partner", partner, name: partner?.name ?? "", region: partner?.region ?? "JP",
      notes: partner?.notes ?? "", active: partner?.active ?? true,
    });
  };

  async function save() {
    if (!form || !form.name.trim()) return;
    setError(null);
    setSaving(true);
    const supabase = createClient();
    try {
      const { error: rpcError } = form.kind === "shop"
        ? await supabase.rpc("create_shop_place", { p_name: form.name.trim(), p_region: form.region })
        : form.partner
          ? await supabase.rpc("update_partner", {
            p_partner_id: form.partner.partner_id,
            p_name: form.name.trim(),
            p_region: form.region,
            p_active: form.active,
            p_notes: form.notes.trim() || null,
            p_customer_id: form.partner.customer_id,
          })
          : await supabase.rpc("create_partner", {
            p_name: form.name.trim(), p_region: form.region, p_notes: form.notes.trim() || null,
          });
      if (rpcError) throw rpcError;
      await refresh();
      setForm(null);
    } catch (e) {
      setError(formatMutationError(e));
    } finally {
      setSaving(false);
    }
  }

  const partnerOf = (partnerId: number | null) => partners.find((p) => p.partner_id === partnerId) ?? null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto [&>*]:min-w-0 sm:max-w-lg">
        <DialogHeader><DialogTitle>{t("places.title")}</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground">{t("places.help")}</p>
        <ul className="divide-y rounded-md border">
          {places.map((place) => {
            const partner = place.kind === "partner" ? partnerOf(place.partner_id) : null;
            return (
              <li key={place.place_id} className="flex min-h-11 items-center gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{place.name}</span>
                <Badge variant="outline" className="shrink-0">{t(`places.kind.${place.kind}` as TranslationKey)}</Badge>
                <span className="w-7 shrink-0 text-xs text-muted-foreground">{place.region}</span>
                {!place.active && <Badge variant="secondary" className="shrink-0">{t("places.inactive")}</Badge>}
                {partner ? (
                  <Button variant="ghost" size="icon" className="size-11 shrink-0 sm:size-7" aria-label={t("places.editPartner", { name: partner.name })} onClick={() => startPartner(partner)}>
                    <Pencil className="size-4" />
                  </Button>
                ) : (
                  <span aria-hidden className="size-11 shrink-0 sm:size-7" />
                )}
              </li>
            );
          })}
        </ul>

        {form == null ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => startPartner(null)}>{t("places.addPartner")}</Button>
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => { setError(null); setForm({ kind: "shop", name: "", region: "JP" }); }}>
              {t("places.addShop")}
            </Button>
          </div>
        ) : (
          <div className="space-y-2 rounded-md border p-3">
            <div className="text-sm font-medium">
              {form.kind === "shop" ? t("places.addShop") : form.partner ? t("places.editPartner", { name: form.partner.name }) : t("places.addPartner")}
            </div>
            <div className="grid gap-2 sm:grid-cols-[1fr_6rem]">
              <div className="space-y-1">
                <Label htmlFor="place-name">{t("places.name")}</Label>
                <Input id="place-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="place-region">{t("places.region")}</Label>
                <select id="place-region" value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value === "NA" ? "NA" : "JP" })} className={`${selectClass} w-full`}>
                  <option value="JP">JP</option>
                  <option value="NA">NA</option>
                </select>
              </div>
            </div>
            {form.kind === "partner" && (
              <>
                <div className="space-y-1">
                  <Label htmlFor="place-notes">{t("places.notes")}</Label>
                  <Input id="place-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
                </div>
                {form.partner && (
                  <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
                    <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
                    {t("places.active")}
                  </label>
                )}
              </>
            )}
            {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setForm(null)}>{t("trips.cancel")}</Button>
              <Button size="sm" className="min-h-11 sm:min-h-8" disabled={saving || !form.name.trim()} onClick={save}>
                {saving ? <Loader2 className="size-4 animate-spin" /> : t("trips.save")}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
