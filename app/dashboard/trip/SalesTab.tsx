"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  clearSellLotDraft,
  draftHasContent,
  loadSellLotDraft,
  saveSellLotDraft,
} from "./sell-lot-draft";
import { Undo2, ImageOff, ChevronUp, ChevronDown, ChevronsUpDown, Loader2, Pencil, Package } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { selectAll, selectAllByIds } from "@/lib/supabase/select-all";
import { formatUsd, formatUsdWhole } from "@/lib/money";
import { useTranslation } from "@/lib/i18n";
import { useSaving } from "@/lib/use-saving";
import { useFxRate, fmtRate } from "@/lib/use-fx-rate";
import { useLanguage } from "../LanguageContext";
import { getCardDisplayName, cardMeta, viewVariantLabel } from "../use-card-data";
import { conditionLabel as sealedConditionLabel, editionLabel } from "../use-sealed-data";
import {
  defaultLegOf,
  groupHoldings,
  variantKeyFromStored,
  type ConditionInfo,
  type HoldingRow,
  type SaleCard,
  type SaleVariant,
} from "./sale-holdings";
import {
  buildSaleLotRequestShape,
  explicitGrossMatches,
  saleEventGroupKey,
  type SaleAllocationMethod,
  type SaleExpenseCategory,
} from "./sale-lot-model";
import { parseSaleQuantity } from "./sale-input";
import ReceiptsDialog from "../Receipts";
import { useSaleEditDialogs } from "../SaleEditDialogs";
import TcgplayerImportDialog, { type TcgImportEntry } from "./TcgplayerImportDialog";
import BulkSaleDialog from "./BulkSaleDialog";
import { bulkSaleLabel, type BulkSaleDetails } from "./bulk-sale-model";
import {
  fetchAllSaleTripOverhead, figureMark, overheadOf, saleFigures, splitTotals, sumOverhead, type SaleFigures,
} from "../sale-trip-overhead";
import { japanBuyersOf, soldInJapan } from "../japan-stock";
import { JapanStockChip, SalesTotals } from "../SalesTotals";
import { type MatchableHolding } from "./tcgplayer-collection-match";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Field, FieldGroup } from "@/components/ui/field";
import { formatDate } from "@/lib/dates";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";


// inventory_holdings_v rows: one per (card, condition or grade, leg). The tab
// shows them folded into one entry per card (sale-holdings.ts).
type Holding = HoldingRow;

// Sales-history sort keys. "cost" is the purchase cost, "overhead" the
// overhead share (trip travel and shipment costs) and "margin" the real profit
// after both (sale-trip-overhead.ts).
type HCol = "name" | "date" | "qty" | "gross" | "cost" | "overhead" | "margin" | "marginPct";

interface SaleRow {
  key: string;
  // "bulk" is a revenue-only bulk sale (backend 000708): no card, no stock
  // movement, zero COGS, corrected only by reverse_bulk_sale.
  kind: "single" | "sealed" | "bulk";
  game: string;
  sale_id: number;
  card_id: number | null;
  product_id: number | null;
  condition_id: number | null;
  psa_grade: number | null;
  sealed_condition: string | null;
  variant_edition: string | null;
  name: string;
  sold_at: string;
  quantity: number;
  gross_usd: number;
  cogs_usd: number;
  margin_usd: number;
  // The sale's share of its trip's travel and its shipments' costs (backend
  // 000710, 000723): 0 when it drew nothing from a trip's JP lots or a
  // shipment, null when the read failed.
  overhead_usd: number | null;
  // What the history shows: purchase cost, overhead share and real profit,
  // or the profit after purchase cost only, flagged, when the read failed.
  shown: SaleFigures;
  imageUrl: string | null;
  sale_group: number | null; // shared id for cards sold together as a lot
  reverted: boolean;         // an undo (negative) row already references this sale
  fees_usd: number;
  orig_currency: string;     // 'USD' (import) or native e.g. 'JPY' (export)
  proceeds_orig: number;
  fx_rate_used: number;
  customer_id: number | null; // buyer (CRM), null = unattributed
  sourceFactLot: boolean;
  lot_status: string | null; // sale_lots.status: finalized lots edit via edit_lot_sale
  bulk: BulkSaleDetails | null; // bulk_sales count and platform, for a bulk row
  // Made in Japan (japan-stock.ts): its yen bought Japanese stock, so it
  // is marked and kept out of the total. Set from the buyers' locations.
  japan: boolean;
}

// A row of sales_ledger_v (migration 085).
type LedgerSaleRow = {
  sale_id: number; kind: "single" | "sealed" | "bulk"; game: string; sale_group: number | null;
  card_id: number | null; product_id: number | null; condition_id: number | null; psa_grade: number | null;
  sealed_condition: string | null; variant_edition: string | null;
  regional_name: string; set_code: string; card_number: string | null; misc_info: string | null; variant_label: string | null; image_url: string | null;
  sold_at: string; quantity: number; gross_usd: number; fees_usd: number; cogs_usd: number; margin_usd: number;
  orig_currency: string; proceeds_orig: number; fx_rate_used: number; is_reverted: boolean; customer_id: number | null;
  lot_status: string | null;
};

type CustomerLite = { customer_id: number; name: string; location: string | null };
const SALE_EXPENSE_CATEGORIES: SaleExpenseCategory[] = [
  "platform_fee",
  "shipping",
  "handling",
  "insurance",
  "tax_duty",
  "travel",
  "discount_refund",
];

type TFn = Parameters<typeof sealedConditionLabel>[0];

// What a condition reads as: the condition code of a raw copy (NM, LP, ...),
// the grade of a slab, or the sealed condition and edition.
function variantLabelOf(t: TFn, card: SaleCard, v: SaleVariant): string {
  if (card.item_type === "sealed") {
    // "standard" is the absence of a variant, so it is named only when it is
    // all there is: "Shrink / 1st Ed", "Shrink", "Standard".
    const parts = [
      v.sealedCondition && v.sealedCondition !== "standard" ? sealedConditionLabel(t, v.sealedCondition) : null,
      v.variantEdition && v.variantEdition !== "standard" ? editionLabel(t, v.variantEdition) : null,
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(" / ") : sealedConditionLabel(t, "standard");
  }
  if ((v.psaGrade ?? 0) > 0) return `PSA ${v.psaGrade}`;
  return v.conditionCode ?? (v.conditionId != null ? `#${v.conditionId}` : "?");
}

// Saved sell-lot drafts key their per-line fields by the old per-leg key.
function rekeyStored<V>(rec: Record<string, V> | undefined): Record<string, V> {
  return Object.fromEntries(Object.entries(rec ?? {}).map(([k, v]) => [variantKeyFromStored(k), v]));
}

// Move one line's field to a new key when a lot line switches condition.
function moveKey<V>(rec: Record<string, V>, from: string, to: string, value?: V): Record<string, V> {
  const { [from]: old, ...rest } = rec;
  const next = value !== undefined ? value : old;
  return next === undefined ? rest : { ...rest, [to]: next };
}


export default function SalesTab({ tripId }: { tripId: number }) {
  const { t } = useTranslation();
  const { saving, save } = useSaving();
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [sales, setSales] = useState<SaleRow[]>([]);
  // The single-sale dialog: the card, the condition picked in it, and the leg
  // the sale is filed under.
  const [sel, setSel] = useState<SaleCard | null>(null);
  const [selVariantKey, setSelVariantKey] = useState<string | null>(null);
  const [saleLeg, setSaleLeg] = useState("import");
  const [conditions, setConditions] = useState<ReadonlyMap<number, ConditionInfo>>(new Map());
  const [qty, setQty] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [proceeds, setProceeds] = useState("");
  const [fx, setFx] = useState("0.0067");
  const [fees, setFees] = useState("0");
  const [soldAt, setSoldAt] = useState(new Date().toISOString().slice(0, 10));
  const [customers, setCustomers] = useState<CustomerLite[]>([]);
  // Whether the buyers were read: null while loading, false when the read
  // failed. Until they are, a sale to a buyer in Japan cannot be told apart,
  // so the history shows no total.
  const [customersRead, setCustomersRead] = useState<boolean | null>(null);
  const [saleCustomerId, setSaleCustomerId] = useState<number | null>(null);
  const [lotCustomerId, setLotCustomerId] = useState<number | null>(null);
  // Edit a committed sale / lot in place - dialogs + RPC logic shared with the
  // global sales ledger (SaleEditDialogs).
  const saleEdit = useSaleEditDialogs(async () => { await fetchHoldings(); await fetchSales(); });
  // Lot sale: pick several holdings, enter one total.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [lotOpen, setLotOpen] = useState(false);
  const [tcgImportOpen, setTcgImportOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [lotGross, setLotGross] = useState("");
  const [lotFees, setLotFees] = useState("0");
  const [lotCurrency, setLotCurrency] = useState("USD");
  const [lotFx, setLotFx] = useState("0.0067");
  const [lotDate, setLotDate] = useState(new Date().toISOString().slice(0, 10));
  const [lotQty, setLotQty] = useState<Record<string, string>>({});
  const [lotAllocationMethod, setLotAllocationMethod] =
    useState<SaleAllocationMethod>("market_value");
  const [lotExpenseCategory, setLotExpenseCategory] =
    useState<SaleExpenseCategory>("platform_fee");
  const [lotItemExpenses, setLotItemExpenses] =
    useState<Record<string, string>>({});
  const [lotItemExpenseCategories, setLotItemExpenseCategories] =
    useState<Record<string, SaleExpenseCategory>>({});
  const [lotExplicitGross, setLotExplicitGross] =
    useState<Record<string, string>>({});
  // Draft persistence gate: stays false until any saved draft has been applied,
  // so the persist effect below can't clobber the stored draft with empty
  // mount-time state before it is restored.
  const [draftRehydrated, setDraftRehydrated] = useState(false);
  const { rateFor } = useFxRate();
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) {
      setViewMode("grid");
    }
  }, []);
  const [sortCol, setSortCol] = useState<"name" | "leg" | "qty" | "avg" | null>(null);
  const [hSearch, setHSearch] = useState("");
  const [hSortCol, setHSortCol] = useState<HCol | null>("date");
  const [sortAsc, setSortAsc] = useState(true);
  const [hSortAsc, setHSortAsc] = useState(false);
  const [groupBy, setGroupBy] = useState<"sale" | "card">("sale");

  // Default the FX fields (single-sale and lot-sale add forms) to the live market
  // rate for the chosen currency; the user can still override. Edit dialogs use
  // their own state (eFx/eLotFx) seeded from the stored row, so they're untouched.
  useEffect(() => {
    const r = rateFor(currency);
    if (r !== null) setFx(fmtRate(r));
  }, [currency, rateFor]);
  useEffect(() => {
    const r = rateFor(lotCurrency);
    if (r !== null) setLotFx(fmtRate(r));
  }, [lotCurrency, rateFor]);
  const { language } = useLanguage();

  const fetchHoldings = useCallback(async () => {
    const supabase = createClient();
    // Whole-inventory read: row count is a function of the business, not of a
    // page size we control, so page past the PostgREST cap (selectAll) instead
    // of silently losing every holding past row 1000. InventoryView reads the
    // same view the same way; the value-desc order is applied client-side
    // because selectAll needs a stable key order to page correctly.
    const holdingsData = await selectAll<Omit<Holding, "imageUrl" | "englishName">>(
      () => supabase
        .from("inventory_holdings_v")
        .select("game, item_type, leg, card_id, product_id, name, set_code, card_number, misc_info, variant_label, condition_id, psa_grade, sealed_condition, variant_edition, qty_on_hand, avg_cost_usd, total_cost_usd"),
      ["game", "item_type", "leg", "card_id", "product_id", "condition_id", "psa_grade", "sealed_condition", "variant_edition"],
    );
    const rows = holdingsData
      .map((h) => ({ ...h, imageUrl: null as string | null, englishName: null as string | null }))
      .sort((a, b) => Number(b.total_cost_usd) - Number(a.total_cost_usd));
    // batch-fetch image_url (+ english_name for pokemon) for grid view
    const ids = (g: string, key: "card_id" | "product_id") => rows.filter((r) => r.game === g).map((r) => r[key]!).filter(Boolean);
    const fetchDefs = async (table: string, idCol: string, list: number[], cols: string) => {
      const m = new Map<number, { image_url: string | null; english_name?: string | null }>();
      if (list.length === 0) return m;
      const defs = await selectAllByIds<Record<string, unknown>>(
        list, [idCol], (chunk) => supabase.from(table).select(cols).in(idCol, chunk),
      );
      for (const d of defs) m.set(d[idCol] as number, { image_url: (d.image_url as string) ?? null, english_name: (d.english_name as string) ?? null });
      return m;
    };
    const [pkm, mtg, sealed] = await Promise.all([
      fetchDefs("pokemon_card_definitions", "card_id", ids("pokemon", "card_id"), "card_id, image_url, english_name"),
      fetchDefs("mtg_card_definitions_v", "card_id", ids("mtg", "card_id"), "card_id, image_url"),
      fetchDefs("pokemon_sealed_products", "product_id", ids("pokemon_sealed", "product_id"), "product_id, image_url"),
    ]);
    for (const r of rows) {
      const hit = r.game === "pokemon" ? pkm.get(r.card_id!) : r.game === "mtg" ? mtg.get(r.card_id!) : sealed.get(r.product_id!);
      if (hit) { r.imageUrl = hit.image_url; r.englishName = hit.english_name ?? null; }
    }
    setHoldings(rows);
  }, []);

  // History reads from sales_ledger_v (085) — one query that resolves name, the
  // real leg, the reverted flag, and exposes card_id/product_id. Replaces the
  // old 3-table + joins assembly. Reverted sales are dropped (revert undoes them).
  const fetchSales = useCallback(async () => {
    const supabase = createClient();
    // The full ledger, paged: the history search box searches this list, so a
    // silent cap (this used to be .limit(300)) made older sales unfindable.
    // Newest-first is applied client-side; selectAll pages on a stable key.
    let rows: LedgerSaleRow[];
    try {
      rows = await selectAll<LedgerSaleRow>(
        () => supabase
          .from("sales_ledger_v")
          .select("sale_id, kind, game, sale_group, card_id, product_id, condition_id, psa_grade, sealed_condition, variant_edition, regional_name, set_code, card_number, misc_info, variant_label, image_url, sold_at, quantity, gross_usd, fees_usd, cogs_usd, margin_usd, orig_currency, proceeds_orig, fx_rate_used, is_reverted, customer_id, lot_status"),
        ["game", "sale_id"],
      );
    } catch { setSales([]); return; }
    rows.sort((a, b) => (a.sold_at < b.sold_at ? 1 : a.sold_at > b.sold_at ? -1 : 0));
    // Each sale's travel share, read beside the ledger rather than from it
    // (backend 000710 says why). A failed read shows the figures before
    // travel, marked, rather than a blank cost.
    const overheadRead = fetchAllSaleTripOverhead(supabase);
    const grouped = [...new Set(
      rows
        .map((row) => row.sale_group)
        .filter((group): group is number => group != null),
    )];
    const sourceFactGroups = new Set<number>();
    if (grouped.length > 0) {
      const headers = await selectAllByIds<{ sale_group: number }>(
        grouped, ["sale_group"], (chunk) => supabase.from("sale_lots").select("sale_group").in("sale_group", chunk),
      );
      for (const header of headers) sourceFactGroups.add(Number(header.sale_group));
    }
    // A bulk row's label (card count, platform) lives on bulk_sales, not in
    // the ledger, which keeps its card-shaped columns.
    const bulkIds = rows.filter((row) => row.kind === "bulk").map((row) => row.sale_id);
    const bulkDetails = new Map<number, BulkSaleDetails>();
    if (bulkIds.length > 0) {
      const details = await selectAllByIds<BulkSaleDetails>(
        bulkIds, ["sale_id"], (chunk) => supabase.from("bulk_sales").select("sale_id, card_count, platform_label").in("sale_id", chunk),
      );
      for (const detail of details) bulkDetails.set(Number(detail.sale_id), detail);
    }
    const overhead = await overheadRead;
    const live: SaleRow[] = rows
      .filter((r) => !r.is_reverted)
      .map((r) => {
        const share = overheadOf(overhead, r.game, r.sale_id);
        return {
        key: `${r.game}-${r.sale_id}`, kind: r.kind, game: r.game, sale_id: r.sale_id,
        card_id: r.card_id, product_id: r.product_id, condition_id: r.condition_id, psa_grade: r.psa_grade,
        sealed_condition: r.sealed_condition, variant_edition: r.variant_edition,
        name: `${r.regional_name} · ${cardMeta(r.set_code, r.card_number, viewVariantLabel(r))}`.trim(),
        sold_at: r.sold_at, quantity: r.quantity,
        gross_usd: r.gross_usd, cogs_usd: r.cogs_usd, margin_usd: r.margin_usd,
        imageUrl: r.image_url, sale_group: r.sale_group, reverted: false,
        fees_usd: r.fees_usd, orig_currency: r.orig_currency, proceeds_orig: r.proceeds_orig, fx_rate_used: r.fx_rate_used,
        customer_id: r.customer_id,
        sourceFactLot: r.sale_group != null && sourceFactGroups.has(Number(r.sale_group)),
        lot_status: r.lot_status,
        bulk: r.kind === "bulk" ? bulkDetails.get(r.sale_id) ?? { sale_id: r.sale_id, card_count: null, platform_label: null } : null,
        overhead_usd: share,
        shown: saleFigures({ gross: Number(r.gross_usd), cogs: Number(r.cogs_usd), margin: Number(r.margin_usd) }, share),
        japan: false, // set against the buyers when the history renders
      };
      });
    live.sort((a, b) => (a.sold_at < b.sold_at ? 1 : -1));
    setSales(live);
  }, []);

  const fetchCustomers = useCallback(async () => {
    const supabase = createClient();
    const { data, error } = await supabase.from("customers").select("customer_id, name, location").order("name");
    setCustomers((data as CustomerLite[]) ?? []);
    setCustomersRead(!error);
  }, []);

  // Condition codes and tiers, to name each condition and order them best first.
  const fetchConditions = useCallback(async () => {
    const supabase = createClient();
    try {
      const rows = await selectAll<{ condition_id: number; code: string; tier: number }>(
        () => supabase.from("conditions").select("condition_id, code, tier"),
        ["condition_id"],
      );
      setConditions(new Map(rows.map((c) => [c.condition_id, { code: c.code, tier: c.tier }])));
    } catch {
      // Without them a condition reads as its id; the sale itself is unaffected.
    }
  }, []);

  useEffect(() => { fetchHoldings(); fetchSales(); fetchCustomers(); fetchConditions(); }, [fetchHoldings, fetchSales, fetchCustomers, fetchConditions]);

  // Restore an in-progress lot sale after an accidental refresh (once, on mount).
  // Selections are holdingKey strings that re-resolve against holdings whenever
  // they finish loading, so this does not need to wait for fetchHoldings.
  useEffect(() => {
    const draft = loadSellLotDraft(tripId);
    if (draft) {
      setSelected(new Set(draft.selected.map(variantKeyFromStored)));
      setLotQty(rekeyStored(draft.lotQty));
      setLotGross(draft.lotGross ?? "");
      setLotFees(draft.lotFees ?? "0");
      setLotCurrency(draft.lotCurrency ?? "USD");
      setLotFx(draft.lotFx ?? "0.0067");
      if (draft.lotDate) setLotDate(draft.lotDate);
      setLotAllocationMethod(draft.lotAllocationMethod ?? "market_value");
      setLotExpenseCategory(draft.lotExpenseCategory ?? "platform_fee");
      setLotItemExpenses(rekeyStored(draft.lotItemExpenses));
      setLotItemExpenseCategories(rekeyStored(draft.lotItemExpenseCategories));
      setLotExplicitGross(rekeyStored(draft.lotExplicitGross));
      setLotCustomerId(draft.lotCustomerId ?? null);
      setLotOpen(!!draft.lotOpen);
    }
    setDraftRehydrated(true);
  }, [tripId]);

  // Persist the lot-sale draft on every change once restored. Empty state clears
  // it so a completed or abandoned lot does not linger.
  useEffect(() => {
    if (!draftRehydrated) return;
    const draft = {
      selected: [...selected],
      lotQty, lotGross, lotFees, lotCurrency, lotFx, lotDate,
      lotAllocationMethod, lotExpenseCategory,
      lotItemExpenses, lotItemExpenseCategories, lotExplicitGross,
      lotCustomerId, lotOpen, savedAt: Date.now(),
    };
    if (draftHasContent(draft)) saveSellLotDraft(tripId, draft);
    else clearSellLotDraft(tripId);
  }, [draftRehydrated, tripId, selected, lotQty, lotGross, lotFees, lotCurrency, lotFx, lotDate, lotAllocationMethod, lotExpenseCategory, lotItemExpenses, lotItemExpenseCategories, lotExplicitGross, lotCustomerId, lotOpen]);


  // A small buyer <select> reused by the sale dialog, the lot dialog, and each
  // history row (retroactive attribution). Matches the sort-select styling.
  const customerSelect = (value: number | null, onChange: (id: number | null) => void, cls?: string) => (
    <select value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      className={cls ?? "h-9 w-full rounded-md border bg-background px-2 text-sm"}>
      <option value="">{t("trips.soldToNone")}</option>
      {customers.map((c) => <option key={c.customer_id} value={c.customer_id}>{c.name}</option>)}
    </select>
  );

  // The leg labels the sale and picks the default currency (export sells in yen).
  function pickLeg(leg: string) {
    setSaleLeg(leg);
    setCurrency(leg === "export" ? "JPY" : "USD");
  }

  // The dialog opens on the card's best condition, so the best copy is the
  // default sale (operator rule: sell the near-mint copy first).
  function openSale(card: SaleCard) {
    const best = card.variants[0];
    setSel(card);
    setSelVariantKey(best.key);
    pickLeg(defaultLegOf(best));
    // Quantity is intentionally blank. A silent default of one made a
    // multi-copy physical sale easy to under-record in the inventory ledger.
    setQty(""); setProceeds(""); setFees("0"); setSaleCustomerId(null);
  }

  function pickVariant(v: SaleVariant) {
    setSelVariantKey(v.key);
    const leg = defaultLegOf(v);
    if (leg !== saleLeg) pickLeg(leg);
  }

  const selVariant = sel ? sel.variants.find((v) => v.key === selVariantKey) ?? sel.variants[0] : null;

  async function recordSale() {
    if (!sel || !selVariant) return;
    const saleQuantity = parseSaleQuantity(qty, selVariant.qty);
    if (saleQuantity == null) return;
    const supabase = createClient();
    const isExport = saleLeg === "export";
    const native = isExport && currency.toUpperCase() !== "USD";
    const grossUsd = native ? Math.round(Number(proceeds) * Number(fx) * 100) / 100 : Number(proceeds);
    const common = {
      p_quantity: saleQuantity, p_gross_usd: native ? 0 : grossUsd, p_fees_usd: Number(fees) || 0,
      p_sold_at: soldAt, p_leg: saleLeg,
      p_orig_currency: native ? currency.toUpperCase() : null,
      p_proceeds_orig: native ? Number(proceeds) : null,
      p_fx_rate: native ? Number(fx) : 1,
    };
    const ok = await save(async () => {
      const res = await (sel.item_type === "sealed"
        ? supabase.rpc("record_sealed_sale", {
            p_product_id: sel.product_id, p_sealed_condition: selVariant.sealedCondition,
            p_variant_edition: selVariant.variantEdition, ...common,
          })
        : supabase.rpc("record_sale", {
            p_game: sel.game, p_card_id: sel.card_id, p_condition_id: selVariant.conditionId,
            p_psa_grade: selVariant.psaGrade ?? 0, ...common,
          }));
      if (res.error) return res;
      // Attribute the fresh sale to the picked buyer (best-effort second step).
      const saleId = (res.data as { sale_id: number }[] | null)?.[0]?.sale_id;
      if (saleCustomerId && saleId) {
        const r2 = await supabase.rpc("set_sale_customer", { p_game: sel.game, p_sale_id: saleId, p_customer_id: saleCustomerId });
        if (r2.error) return r2;
      }
      return res;
    });
    if (!ok) return;
    setSel(null);
    await fetchHoldings(); await fetchSales();
  }

  // Retroactively (or from the record dialogs) attribute an already-recorded sale
  // event to a buyer: a lot updates every line via its shared group; a single by id.
  async function attributeEvent(ev: SaleEvent, customerId: number | null) {
    if (saving) return;
    const supabase = createClient();
    const ok = await save(async () => {
      if (ev.isLot && ev.sale_group != null) {
        for (const g of new Set(ev.items.map((i) => i.game))) {
          const { error } = await supabase.rpc("set_lot_customer", { p_game: g, p_sale_group: ev.sale_group, p_customer_id: customerId });
          if (error) return { error };
        }
        return { error: null };
      }
      return supabase.rpc("set_sale_customer", { p_game: ev.items[0].game, p_sale_id: ev.items[0].sale_id, p_customer_id: customerId });
    });
    if (!ok) return;
    await fetchSales();
  }

  // One reversal RPC. Caller is responsible for skipping already-reverted
  // sales; the backend (unique index on reverses_sale_id) is the hard guard.
  function reverseOne(s: SaleRow) {
    const supabase = createClient();
    if (s.kind === "bulk") {
      return supabase.rpc("reverse_bulk_sale", {
        p_sale_id: s.sale_id, p_reversed_at: new Date().toISOString().slice(0, 10),
      });
    }
    const common = {
      p_quantity: -Math.abs(s.quantity), p_gross_usd: 0, p_fees_usd: 0,
      p_sold_at: new Date().toISOString().slice(0, 10), p_reverses_sale_id: s.sale_id,
    };
    return s.kind === "sealed"
      ? supabase.rpc("record_sealed_sale", {
          p_product_id: s.product_id, p_sealed_condition: s.sealed_condition, p_variant_edition: s.variant_edition, ...common,
        })
      : supabase.rpc("record_sale", {
          p_game: s.game, p_card_id: s.card_id, p_condition_id: s.condition_id, p_psa_grade: s.psa_grade ?? 0, ...common,
        });
  }

  async function voidSale(s: SaleRow) {
    if (s.reverted || saving) return;
    const ok = await save(() =>
      s.sourceFactLot && s.sale_group != null
        ? createClient().rpc("reverse_lot_sale", {
            p_sale_group: s.sale_group,
            p_reversed_at: new Date().toISOString().slice(0, 10),
          })
        : reverseOne(s)
    );
    if (!ok) return;
    await fetchHoldings(); await fetchSales();
  }

  // Revert every not-yet-reverted line of a lot in one click (sequentially, in
  // a single saving session so the button stays disabled the whole time).
  async function revertGroup(items: SaleRow[]) {
    if (saving) return;
    const todo = items.filter((i) => !i.reverted);
    if (todo.length === 0) return;
    const sourceFact = todo.find(
      (item) => item.sourceFactLot && item.sale_group != null,
    );
    const ok = await save(async () => {
      if (sourceFact?.sale_group != null) {
        return createClient().rpc("reverse_lot_sale", {
          p_sale_group: sourceFact.sale_group,
          p_reversed_at: new Date().toISOString().slice(0, 10),
        });
      }
      for (const it of todo) {
        const { error } = await reverseOne(it);
        if (error) return { error };
      }
      return { error: null };
    });
    if (!ok) return;
    await fetchHoldings(); await fetchSales();
  }

  const native = !!sel && saleLeg === "export" && currency.toUpperCase() !== "USD";

  // ---- what can be sold: one entry per card, its conditions inside ----
  const cards = useMemo(() => groupHoldings(holdings, conditions), [holdings, conditions]);
  type LotEntry = { card: SaleCard; variant: SaleVariant };
  const variantIndex = useMemo(() => {
    const m = new Map<string, LotEntry>();
    for (const card of cards) for (const variant of card.variants) m.set(variant.key, { card, variant });
    return m;
  }, [cards]);
  // ---- lot sale ----
  // `selected` holds condition (variant) keys, so one lot can carry two
  // conditions of one card; ticking a card adds its best condition.
  const selectedEntries = useMemo<LotEntry[]>(
    () => cards.flatMap((card) => card.variants.filter((v) => selected.has(v.key)).map((variant) => ({ card, variant }))),
    [cards, selected],
  );
  // Conditions in the shape the TCGplayer-CSV matcher needs (keyed by variant).
  const matchableHoldings: MatchableHolding[] = useMemo(
    () => cards.flatMap((card) => card.variants.map((v) => ({
      key: v.key,
      cardKey: card.key,
      card_id: card.card_id,
      set_code: card.set_code,
      card_number: card.card_number,
      name: card.name,
      englishName: card.englishName,
      leg: defaultLegOf(v),
      qty_on_hand: v.qty,
      conditionCode: v.conditionCode,
      conditionLabel: variantLabelOf(t, card, v),
    }))),
    [cards, t],
  );
  // The label this sale is filed under, and the default currency. It no longer
  // constrains what may be selected: with 000501 a lot sale may span both legs,
  // and FIFO consumes by acquisition date across all of them.
  const selectedLeg = selectedEntries.length > 0 ? defaultLegOf(selectedEntries[0].variant) : null;
  const mixedLegs = new Set(selectedEntries.flatMap((e) => e.variant.legs.map((l) => l.leg))).size > 1;
  const label = (c: { name: string; englishName: string | null }) => getCardDisplayName({ regional_name: c.name, english_name: c.englishName }, language);
  // The disambiguating identity for a card: set code + card number (singles)
  // or set code (sealed). Two same-name printings are only told apart by
  // this, so the sell dialogs must show it, not the name alone.
  const cardMetaOf = (card: SaleCard) =>
    card.item_type === "sealed" ? card.set_code : cardMeta(card.set_code, card.card_number, viewVariantLabel(card));
  const legName = (leg: string) => t(leg === "export" ? "trips.legExport" : "trips.legImport");
  // One badge per condition held; the count only when there is more than one.
  const conditionBadges = (card: SaleCard) => card.variants.map((v) => (
    <Badge key={v.key} variant="outline" className="text-[10px]">
      {variantLabelOf(t, card, v)}{card.variants.length > 1 ? ` ×${v.qty}` : ""}
    </Badge>
  ));
  const qtyOf = (v: SaleVariant) => Math.max(1, Math.min(v.qty, Math.floor(Number(lotQty[v.key]) || v.qty)));

  function setSort(col: "name" | "leg" | "qty" | "avg") {
    if (sortCol === col) setSortAsc((a) => !a);
    else { setSortCol(col); setSortAsc(true); }
  }
  const sortHead = (col: "name" | "leg" | "qty" | "avg", lbl: string, className?: string) => (
    <TableHead className={className}>
      <button className="flex items-center gap-1 hover:text-foreground" onClick={() => setSort(col)}>
        {lbl}
        {sortCol === col
          ? (sortAsc ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />)
          : <ChevronsUpDown className="size-3.5 opacity-40" />}
      </button>
    </TableHead>
  );
  const sorted = useMemo(() => {
    if (!sortCol) return cards;
    const dir = sortAsc ? 1 : -1;
    const val = (c: SaleCard): string | number =>
      sortCol === "name" ? getCardDisplayName({ regional_name: c.name, english_name: c.englishName }, language).toLowerCase()
      : sortCol === "leg" ? c.legs[0] ?? ""
      : sortCol === "qty" ? c.qty
      : c.avgCost;
    return [...cards].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
  }, [cards, sortCol, sortAsc, language]);

  function setHSort(col: HCol) {
    if (hSortCol === col) setHSortAsc((a) => !a);
    else { setHSortCol(col); setHSortAsc(true); }
  }
  const hHead = (col: HCol, lbl: string, className?: string, hint?: string) => (
    <TableHead className={className}>
      <button className="flex items-center gap-1 hover:text-foreground" onClick={() => setHSort(col)} title={hint}>
        {lbl}
        {hSortCol === col
          ? (hSortAsc ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />)
          : <ChevronsUpDown className="size-3.5 opacity-40" />}
      </button>
    </TableHead>
  );
  // Purchase cost, overhead share and the real profit after both. When the
  // overhead read failed, the share reads "*" and the profit is the one after
  // purchase cost only, with a "*" and a title saying so.
  const mark = figureMark;
  const costText = (f: SaleFigures, fmt: (n: number) => string = formatUsd) => fmt(f.purchaseCost);
  const overheadText = (f: SaleFigures, fmt: (n: number) => string = formatUsd) =>
    (f.overheadShare === null ? "*" : fmt(f.overheadShare));
  const marginText = (f: SaleFigures, fmt: (n: number) => string = formatUsd) => `${fmt(f.realProfit)} · ${f.realProfitPct}%${mark(f)}`;
  const costTitle = () => t("figures.purchaseCostHint");
  const overheadTitle = (f: SaleFigures) => (f.overheadKnown ? t("figures.overheadShareHint") : t("figures.overheadShareUnknown"));
  const marginTitle = (f: SaleFigures, japan = false) => (japan ? t("figures.japanStockHint") : f.overheadKnown ? t("figures.realProfitHint") : t("figures.overheadUnknown"));
  // A sale made in Japan names its last figure for where it is: in Japanese
  // stock, not real profit.
  const profitLabel = (japan: boolean) => t(japan ? "figures.japanStock" : "figures.realProfit");
  const negative = (f: SaleFigures) => (f.realProfit < 0 ? "text-destructive" : "");
  // One labelled line for the cards: each figure names its stage.
  const figuresLine = (f: SaleFigures, fmt: (n: number) => string = formatUsd) => (
    <span className="flex flex-wrap gap-x-2 tabular-nums">
      <span title={costTitle()}>{t("figures.purchaseCost")} {costText(f, fmt)}</span>
      <span title={overheadTitle(f)}>{t("figures.overheadShare")} {overheadText(f, fmt)}</span>
    </span>
  );
  // A bulk row has no card to name; it reads "Bulk · 251 cards · <platform>".
  // Each sale is checked against the buyers in Japan here, so attributing a
  // sale to a buyer moves it at once.
  const japanBuyers = useMemo(() => japanBuyersOf(customers), [customers]);
  const namedSales = useMemo(() => sales.map((s) => {
    const japan = soldInJapan(s, japanBuyers);
    return s.kind === "bulk"
      ? { ...s, japan, name: bulkSaleLabel(s.bulk ?? undefined, { bulk: t("sales.bulkName"), cards: (n) => t("sales.bulkCards", { n }) }) }
      : { ...s, japan };
  }), [sales, t, japanBuyers]);
  const sortedSales = useMemo(() => {
    const qy = hSearch.trim().toLowerCase();
    // s.name already embeds set code + card number via cardMeta, so one
    // substring match covers name/set/number lookups.
    const base = qy ? namedSales.filter((s) => s.name.toLowerCase().includes(qy)) : namedSales;
    if (!hSortCol) return base;
    const dir = hSortAsc ? 1 : -1;
    const val = (s: SaleRow): string | number =>
      hSortCol === "name" ? s.name.toLowerCase()
      : hSortCol === "date" ? s.sold_at
      : hSortCol === "qty" ? s.quantity
      : hSortCol === "gross" ? Number(s.gross_usd)
      : hSortCol === "cost" ? s.shown.purchaseCost
      : hSortCol === "overhead" ? s.shown.overheadShare ?? 0
      : hSortCol === "margin" ? s.shown.realProfit
      : s.shown.realProfitPct;
    return [...base].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
  }, [namedSales, hSortCol, hSortAsc, hSearch]);

  // Group sales into events: a lot (shared sale_group) collapses to one row;
  // singles are their own event. Preserves the sorted order via first-seen.
  type SaleEvent = {
    gid: string; items: SaleRow[]; game: string; sale_group: number | null; sold_at: string;
    qty: number; gross: number;
    shown: SaleFigures; // before overhead, flagged, if any sale's overhead share is unknown
    reverted: boolean; isLot: boolean; customer_id: number | null;
    sourceFactLot: boolean;
    bulk: boolean; // a revenue-only bulk sale: no edit, no receipts, buyer fixed
    japan: boolean; // made in Japan (a lot is one buyer and one currency)
  };
  const saleEvents = useMemo<SaleEvent[]>(() => {
    const map = new Map<string, SaleRow[]>();
    for (const s of sortedSales) {
      const gid = saleEventGroupKey({
        key: s.key,
        game: s.game,
        saleGroup: s.sale_group,
        sourceFactLot: s.sourceFactLot,
      });
      const arr = map.get(gid);
      if (arr) arr.push(s); else map.set(gid, [s]);
    }
    return [...map.entries()].map(([gid, items]) => {
      const gross = items.reduce((a, i) => a + Number(i.gross_usd), 0);
      const margin = items.reduce((a, i) => a + Number(i.margin_usd), 0);
      const cogs = items.reduce((a, i) => a + Number(i.cogs_usd), 0);
      return {
        gid, items, game: items[0].game, sale_group: items[0].sale_group, sold_at: items[0].sold_at,
        qty: items.reduce((a, i) => a + i.quantity, 0),
        gross,
        shown: saleFigures({ gross, cogs, margin }, sumOverhead(items.map((i) => i.overhead_usd))),
        reverted: items.every((i) => i.reverted),
        isLot: items.length > 1,
        customer_id: items[0].customer_id,
        sourceFactLot: items.some((item) => item.sourceFactLot),
        bulk: items[0].kind === "bulk",
        japan: items.some((item) => item.japan),
      };
    });
  }, [sortedSales]);
  // The history's total: the sales made for dollars, and apart from them the
  // sales made in Japan, over what the search shows.
  const historyTotals = useMemo(() => splitTotals(sortedSales.map((s) => ({
    gross: Number(s.gross_usd), cogs: Number(s.cogs_usd), margin: Number(s.margin_usd),
    overhead: s.overhead_usd, japan: s.japan,
  }))), [sortedSales]);

  // One batch lookup of attachment counts for the visible sales, so each
  // paperclip shows how many receipts are on that sale without opening it
  // (the dialog only counts once opened). Keyed "<owner_type>:<owner_id>".
  const [receiptCounts, setReceiptCounts] = useState<ReadonlyMap<string, number>>(new Map());
  useEffect(() => {
    const groups = saleEvents.filter((e) => e.sale_group != null);
    if (groups.length === 0) { setReceiptCounts(new Map()); return; }
    let cancelled = false;
    const supabase = createClient();
    void supabase
      .from("receipts")
      .select("owner_type, owner_id")
      .in("owner_type", [...new Set(groups.map((e) => `sale:${e.game}`))])
      .in("owner_id", [...new Set(groups.map((e) => Number(e.sale_group)))])
      .then(({ data }) => {
        if (cancelled) return;
        const m = new Map<string, number>();
        for (const r of (data as { owner_type: string; owner_id: number }[] | null) ?? []) {
          const k = `${r.owner_type}:${r.owner_id}`;
          m.set(k, (m.get(k) ?? 0) + 1);
        }
        setReceiptCounts(m);
      });
    return () => { cancelled = true; };
  }, [saleEvents]);

  const voidButton = (s: SaleRow) => {
    if (s.reverted) return <span className="text-xs text-muted-foreground">{t("trips.reverted")}</span>;
    if (s.quantity <= 0) return null;
    const bulk = s.kind === "bulk";
    return (
      <span className="flex items-center gap-0.5">
      {!bulk && (
      <Button variant="ghost" size="icon" className="size-7" disabled={saving}
        onClick={() => s.lot_status === "finalized" && s.sale_group != null
          ? saleEdit.openEditLot(sales.filter((x) => x.sale_group === s.sale_group && x.game === s.game && !x.reverted))
          : saleEdit.openEdit(s)}
        title={s.lot_status === "finalized" ? t("trips.editLot") : t("trips.editSale")}>
        <Pencil className="size-4" />
      </Button>
      )}
      <AlertDialog>
        <AlertDialogTrigger render={<Button variant="ghost" size="icon" className="size-7" disabled={saving}
          aria-label={bulk ? t("trips.bulkReverse") : t("trips.void")} title={bulk ? t("trips.bulkNoEdit") : undefined} />}><Undo2 className="size-4" /></AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{bulk ? t("trips.bulkReverse") : t("trips.void")}</AlertDialogTitle>
            <AlertDialogDescription>{bulk ? t("trips.bulkReverseConfirm") : t("trips.voidConfirm")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("trips.cancel")}</AlertDialogCancel>
            <AlertDialogAction disabled={saving} onClick={() => voidSale(s)}>{bulk ? t("trips.bulkReverse") : t("trips.void")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </span>
    );
  };

  const cardSelected = (card: SaleCard) => card.variants.some((v) => selected.has(v.key));
  // Ticking a card adds its best condition; unticking drops every condition of it.
  function toggle(card: SaleCard) {
    setSelected((prev) => {
      const n = new Set(prev);
      if (card.variants.some((v) => n.has(v.key))) for (const v of card.variants) n.delete(v.key);
      else n.add(card.variants[0].key);
      return n;
    });
  }
  // A lot line switches condition: re-key the line and carry its fields over,
  // capping the quantity at what the new condition holds.
  function switchLotVariant(from: string, to: string) {
    if (from === to) return;
    const target = variantIndex.get(to)?.variant;
    setSelected((prev) => { const n = new Set(prev); n.delete(from); n.add(to); return n; });
    setLotQty((p) => moveKey(p, from, to, target ? String(Math.min(Number(p[from]) || target.qty, target.qty)) : undefined));
    setLotExplicitGross((p) => moveKey(p, from, to));
    setLotItemExpenses((p) => moveKey(p, from, to));
    setLotItemExpenseCategories((p) => moveKey(p, from, to));
  }
  // Stage a sell lot from a TCGplayer collection CSV: match rows to holdings,
  // preselect them with the CSV quantities/prices, and open the lot dialog for
  // review. It never records the sale directly - the operator confirms.
  function importFromTcg(entries: TcgImportEntry[]) {
    if (entries.length === 0) return;
    const keys = new Set(entries.map((e) => e.holdingKey));
    const q: Record<string, string> = {};
    const explicitGross: Record<string, string> = {};
    const itemExpense: Record<string, string> = {};
    const itemCategory: Record<string, SaleExpenseCategory> = {};
    const hasAllPrices = entries.every((e) => e.priceUsd != null && e.priceUsd > 0);
    let grossCents = 0;
    for (const e of entries) {
      q[e.holdingKey] = String(e.qty);
      itemExpense[e.holdingKey] = "";
      itemCategory[e.holdingKey] = "shipping";
      const lineGross = (e.priceUsd ?? 0) * e.qty;
      explicitGross[e.holdingKey] = hasAllPrices ? lineGross.toFixed(2) : "";
      // Sum the exact displayed line amounts. Weighted prices capped to stock
      // can contain fractional cents; rounding only the total breaks equality.
      grossCents += Math.round(Number(explicitGross[e.holdingKey]) * 100);
    }
    setSelected(keys);
    setLotQty(q);
    setLotItemExpenses(itemExpense);
    setLotItemExpenseCategories(itemCategory);
    setLotExplicitGross(explicitGross);
    setLotExpenseCategory("platform_fee");
    setLotFees("0");
    setLotDate(new Date().toISOString().slice(0, 10));
    setLotCustomerId(null);
    // CSV prices are USD regardless of where the holdings originated. Unpriced
    // imports keep the manual sale's leg-based currency default for review.
    const legs = new Set(entries.flatMap((e) => {
      const hit = variantIndex.get(e.holdingKey);
      return hit ? [defaultLegOf(hit.variant)] : [];
    }));
    const oneLeg = legs.size === 1 ? [...legs][0] : null;
    setLotCurrency(hasAllPrices ? "USD" : oneLeg === "export" ? "JPY" : "USD");
    if (hasAllPrices) {
      setLotAllocationMethod("explicit_prices");
      setLotGross((grossCents / 100).toFixed(2));
    } else {
      setLotAllocationMethod("market_value");
      setLotGross("");
    }
    setLotOpen(true);
  }

  function openLot() {
    const q: Record<string, string> = {};
    const itemExpense: Record<string, string> = {};
    const itemCategory: Record<string, SaleExpenseCategory> = {};
    const explicitGross: Record<string, string> = {};
    for (const { variant } of selectedEntries) {
      const key = variant.key;
      q[key] = String(variant.qty);
      itemExpense[key] = "";
      itemCategory[key] = "shipping";
      explicitGross[key] = "";
    }
    setLotQty(q);
    setLotGross(""); setLotFees("0"); setLotDate(new Date().toISOString().slice(0, 10)); setLotCustomerId(null);
    setLotAllocationMethod("market_value");
    setLotExpenseCategory("platform_fee");
    setLotItemExpenses(itemExpense);
    setLotItemExpenseCategories(itemCategory);
    setLotExplicitGross(explicitGross);
    setLotCurrency(selectedLeg === "export" ? "JPY" : "USD"); // setLotFx driven by live-rate effect
    setLotOpen(true);
  }


  async function recordLotSale() {
    const items = selectedEntries;
    if (items.length === 0) return;
    const supabase = createClient();
    const isNative = selectedLeg === "export" && lotCurrency.toUpperCase() !== "USD";
    const request = buildSaleLotRequestShape({
      items: items.map(({ card, variant }) => ({
        key: variant.key,
        kind: card.item_type,
        game: card.game,
        cardId: card.card_id,
        productId: card.product_id,
        conditionId: variant.conditionId,
        psaGrade: variant.psaGrade,
        sealedCondition: variant.sealedCondition,
        variantEdition: variant.variantEdition,
        quantity: qtyOf(variant),
      })),
      allocationMethod: lotAllocationMethod,
      explicitGrossByKey: lotExplicitGross,
      sharedExpense: {
        category: lotExpenseCategory,
        amount: lotFees,
      },
      itemExpensesByKey: Object.fromEntries(
        items.map(({ variant }) => {
          const key = variant.key;
          return [
            key,
            {
              category: lotItemExpenseCategories[key] ?? "shipping",
              amount: lotItemExpenses[key] ?? "",
            },
          ];
        }),
      ),
    });
    const ok = await save(async () => {
      const res = await supabase.rpc("record_lot_sale", {
        p_items: request.items, p_sold_at: lotDate, p_leg: selectedLeg,
        p_orig_currency: isNative ? lotCurrency.toUpperCase() : null,
        p_fx_rate: isNative ? Number(lotFx) : 1,
        p_gross_total: Number(lotGross),
        p_sale_expenses: request.expenses,
        p_allocation_method: lotAllocationMethod,
      });
      if (res.error) return res;
      const grp = (res.data as { sale_group: number }[] | null)?.[0]?.sale_group;
      if (lotCustomerId && grp != null) {
        for (const g of new Set(items.map((e) => e.card.game))) {
          const r2 = await supabase.rpc("set_lot_customer", { p_game: g, p_sale_group: grp, p_customer_id: lotCustomerId });
          if (r2.error) return r2;
        }
      }
      return res;
    });
    if (!ok) return;
    // Reset the per-lot entry (keep currency/fx/date/method as session prefs) so
    // the draft effect sees empty content and clears the stored draft.
    setLotOpen(false); setSelected(new Set());
    setLotGross(""); setLotFees("0"); setLotQty({});
    setLotItemExpenses({}); setLotItemExpenseCategories({}); setLotExplicitGross({});
    setLotCustomerId(null);
    clearSellLotDraft(tripId);
    await fetchHoldings(); await fetchSales();
  }
  const lotNative = selectedLeg === "export" && lotCurrency.toUpperCase() !== "USD";
  const lotExplicitMatches =
    lotAllocationMethod !== "explicit_prices" ||
    explicitGrossMatches(
      lotGross,
      selectedEntries.map(({ variant }) =>
        lotExplicitGross[variant.key]),
    );
  const lotExplicitTotal = selectedEntries.reduce(
    (sum, { variant }) =>
      sum + Math.round((Number(lotExplicitGross[variant.key]) || 0) * 100),
    0,
  ) / 100;

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-base font-semibold">{t("trips.recordSale")}</h2>
        <div className="flex flex-wrap items-center gap-2">
          {selectedEntries.length > 0 && (
            <Button size="sm" onClick={openLot}>{t("trips.sellLot", { n: selectedEntries.length })}</Button>
          )}
          <Button size="sm" variant="outline" onClick={() => setTcgImportOpen(true)}>{t("trips.tcgCsvImport")}</Button>
          <Button size="sm" variant="outline" onClick={() => setBulkOpen(true)}>{t("trips.bulkSale")}</Button>
          <div className="flex items-center gap-1">
            <select value={sortCol ?? ""} onChange={(e) => setSortCol((e.target.value || null) as typeof sortCol)}
              className="min-h-11 rounded-md border bg-background px-2 text-xs sm:min-h-8" aria-label={t("trips.sortBy")}>
              <option value="">{t("trips.sortBy")}…</option>
              <option value="name">{t("trips.item")}</option>
              <option value="leg">{t("trips.leg")}</option>
              <option value="qty">{t("trips.qty")}</option>
              <option value="avg">{t("trips.avgCost")}</option>
            </select>
            <Button variant="outline" size="icon" className="size-11 sm:size-8" onClick={() => setSortAsc((a) => !a)} aria-label={t("trips.sortBy")}>
              {sortAsc ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            </Button>
          </div>
          <Tabs value={viewMode} onValueChange={(v) => setViewMode(String(v) as "list" | "grid")}>
            <TabsList>
              <TabsTrigger value="list">{t("cardBrowser.list")}</TabsTrigger>
              <TabsTrigger value="grid">{t("cardBrowser.grid")}</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </div>

      {viewMode === "grid" ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {sorted.map((card) => {
            // One tile per card; its conditions are badges, and the sale
            // dialog picks between them. Leg is a sourcing label, not a pool
            // boundary (backend 000501), so it never splits or disables a tile.
            const on = cardSelected(card);
            return (
              <Card key={card.key} size="sm" className={`gap-0 overflow-hidden !py-0 ${on ? "ring-2 ring-primary" : ""}`}>
                <div className="relative">
                  {card.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={card.imageUrl} alt={label(card)} loading="lazy" className="aspect-[5/7] w-full object-cover" />
                  ) : (
                    <div className="flex aspect-[5/7] w-full items-center justify-center bg-muted"><ImageOff className="size-8 text-muted-foreground" /></div>
                  )}
                  <label
                    className="absolute left-0 top-0 flex size-11 cursor-pointer items-start justify-start p-2"
                    title={t("trips.sellLotHint")}
                  >
                    <input type="checkbox" checked={on} onChange={() => toggle(card)} className="size-4" />
                    <span className="sr-only">{t("trips.sellLotHint")}</span>
                  </label>
                </div>
                <CardContent className="space-y-1 p-2">
                  <div className="truncate text-xs font-medium">{label(card)}</div>
                  {card.item_type !== "sealed" && <div className="truncate text-[10px] text-muted-foreground">{cardMetaOf(card)}</div>}
                  <div className="flex flex-wrap items-center gap-1">
                    {card.legs.map((leg) => <Badge key={leg} variant="secondary" className="text-[10px]">{legName(leg)}</Badge>)}
                    {conditionBadges(card)}
                  </div>
                  <div className="flex items-center justify-between text-xs"><span>×{card.qty}</span><span>{formatUsd(card.avgCost)}</span></div>
                  <Button size="sm" variant="outline" className="min-h-11 w-full sm:min-h-7" onClick={() => openSale(card)}>{t("trips.recordSale")}</Button>
                </CardContent>
              </Card>
            );
          })}
          {cards.length === 0 && <p className="col-span-full text-sm text-muted-foreground">{t("trips.empty")}</p>}
        </div>
      ) : (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-8" />
            {sortHead("name", t("trips.item"))}
            {sortHead("leg", t("trips.leg"), "w-16")}
            {sortHead("qty", t("trips.qty"), "w-20")}
            {sortHead("avg", t("trips.avgCost"), "w-24")}
            <TableHead className="w-24" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((card) => (
            <TableRow key={card.key}>
              <TableCell className="p-0">
                <label className="flex size-11 cursor-pointer items-center justify-center sm:size-8" title={t("trips.sellLotHint")}>
                  <input type="checkbox" checked={cardSelected(card)}
                    onChange={() => toggle(card)} />
                  <span className="sr-only">{t("trips.sellLotHint")}</span>
                </label>
              </TableCell>
              <TableCell className="max-w-[320px]">
                <div className="truncate">
                  {label(card)} <span className="text-muted-foreground">· {cardMetaOf(card)}</span>
                </div>
                <div className="mt-0.5 flex flex-wrap gap-1">{conditionBadges(card)}</div>
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-1">
                  {card.legs.map((leg) => <Badge key={leg} variant="secondary" className="text-[10px]">{legName(leg)}</Badge>)}
                </div>
              </TableCell>
              <TableCell>{card.qty}</TableCell>
              <TableCell>{formatUsd(card.avgCost)}</TableCell>
              <TableCell>
                <Button size="sm" variant="outline" onClick={() => openSale(card)}>{t("trips.recordSale")}</Button>
              </TableCell>
            </TableRow>
          ))}
          {cards.length === 0 && (
            <TableRow><TableCell colSpan={6} className="text-muted-foreground">{t("trips.empty")}</TableCell></TableRow>
          )}
        </TableBody>
      </Table>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t("trips.salesHistory")}</h3>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Input value={hSearch} onChange={(e) => setHSearch(e.target.value)}
            placeholder={t("sales.searchPlaceholder")} className="min-h-11 w-full sm:min-h-8 sm:w-44" />
          <Tabs value={groupBy} onValueChange={(v) => setGroupBy(String(v) as "sale" | "card")}>
            <TabsList>
              <TabsTrigger value="sale">{t("trips.bySale")}</TabsTrigger>
              <TabsTrigger value="card">{t("trips.byCard")}</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex items-center gap-1">
            <select value={hSortCol ?? "date"} onChange={(e) => setHSortCol(e.target.value as HCol)}
              className="min-h-11 rounded-md border bg-background px-2 text-xs sm:min-h-8" aria-label={t("trips.sortBy")}>
              <option value="date">{t("trips.date")}</option>
              <option value="name">{t("trips.item")}</option>
              <option value="qty">{t("trips.qty")}</option>
              <option value="gross">{t("trips.saleGross")}</option>
              <option value="cost">{t("figures.purchaseCost")}</option>
              <option value="overhead">{t("figures.overheadShare")}</option>
              <option value="margin">{t("figures.realProfit")}</option>
              <option value="marginPct">{t("figures.realProfitPct")}</option>
            </select>
            <Button variant="outline" size="icon" className="size-11 sm:size-8" onClick={() => setHSortAsc((a) => !a)} aria-label={t("trips.sortBy")}>
              {hSortAsc ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            </Button>
          </div>
          <Tabs value={viewMode} onValueChange={(v) => setViewMode(String(v) as "list" | "grid")}>
            <TabsList>
              <TabsTrigger value="list">{t("cardBrowser.list")}</TabsTrigger>
              <TabsTrigger value="grid">{t("cardBrowser.grid")}</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </div>
      {groupBy === "sale" && viewMode === "grid" ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {saleEvents.map((ev) => (
            <Card key={ev.gid} size="sm" className={`gap-0 overflow-hidden ${ev.reverted ? "opacity-50" : ""}`}>
              <div className="flex gap-2 p-2">
                {ev.items[0].imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={ev.items[0].imageUrl} alt="" loading="lazy" className="aspect-[5/7] w-14 shrink-0 rounded object-cover" />
                ) : (
                  <div className="flex aspect-[5/7] w-14 shrink-0 items-center justify-center rounded bg-muted">
                    {ev.bulk ? <Package className="size-6 text-muted-foreground" aria-label={t("sales.bulkName")} /> : <ImageOff className="size-6 text-muted-foreground" />}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1 truncate text-sm font-medium">
                    {ev.isLot ? <Badge variant="secondary" className="text-[10px]">{t("trips.lotItems", { n: ev.items.length })}</Badge> : <span className="truncate">{ev.items[0].name}</span>}
                  </div>
                  <div className="text-xs text-muted-foreground">{formatDate(ev.sold_at, language)} · ×{ev.qty}</div>
                  <div className="mt-1 space-y-0.5 text-xs tabular-nums">
                    <div className="flex flex-wrap gap-x-2">
                      <span title={t("trips.saleGross")}>{formatUsdWhole(ev.gross)}</span>
                      <span className={negative(ev.shown)} title={marginTitle(ev.shown, ev.japan)}>{profitLabel(ev.japan)} {marginText(ev.shown, formatUsdWhole)}</span>
                    </div>
                    <div className="text-muted-foreground">{figuresLine(ev.shown, formatUsdWhole)}</div>
                  </div>
                  <div className="mt-1 flex items-center gap-1">
                    {!ev.reverted && !ev.bulk && (
                      <Button variant="ghost" size="sm" className="min-h-11 px-1 text-xs sm:min-h-7" disabled={saving}
                        onClick={() => (ev.isLot || ev.items[0].lot_status === "finalized") ? saleEdit.openEditLot(ev.items) : saleEdit.openEdit(ev.items[0])}>
                        <Pencil className="size-3 mr-1" />{ev.isLot ? t("trips.editLot") : t("trips.editSale")}
                      </Button>
                    )}
                    {!ev.reverted && ev.bulk && (
                      // A bulk sale has no edit; its correction is a reversal,
                      // offered here so the phone grid can reach it too.
                      <AlertDialog>
                        <AlertDialogTrigger render={<Button variant="ghost" size="sm" className="min-h-11 px-1 text-xs sm:min-h-7" disabled={saving} title={t("trips.bulkNoEdit")} />}>
                          <Undo2 className="size-3 mr-1" />{t("trips.bulkReverse")}
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>{t("trips.bulkReverse")}</AlertDialogTitle>
                            <AlertDialogDescription>{t("trips.bulkReverseConfirm")}</AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>{t("trips.cancel")}</AlertDialogCancel>
                            <AlertDialogAction disabled={saving} onClick={() => voidSale(ev.items[0])}>{t("trips.bulkReverse")}</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                    {ev.sale_group != null && (
                      <ReceiptsDialog ownerType={`sale:${ev.game}`} ownerId={ev.sale_group} initialCount={receiptCounts.get(`sale:${ev.game}:${ev.sale_group}`) ?? 0} />
                    )}
                  </div>
                </div>
              </div>
              {ev.isLot && (
                <div className="max-h-28 space-y-0.5 overflow-auto border-t px-2 py-1">
                  {ev.items.map((s) => (
                    <div key={s.key} className="space-y-0.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-muted-foreground">{s.name} ×{s.quantity}</span>
                        <span className="shrink-0 tabular-nums" title={t("trips.saleGross")}>{formatUsd(s.gross_usd)}</span>
                      </div>
                      <div className="flex flex-wrap justify-end gap-x-2 tabular-nums">
                        <span className="text-muted-foreground" title={costTitle()}>{t("figures.purchaseShort")} {costText(s.shown)}</span>
                        <span className="text-muted-foreground" title={overheadTitle(s.shown)}>{t("figures.overheadShort")} {overheadText(s.shown)}</span>
                        <span className={negative(s.shown)} title={marginTitle(s.shown, s.japan)}>{profitLabel(s.japan)} {formatUsd(s.shown.realProfit)}{mark(s.shown)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          ))}
          {saleEvents.length === 0 && <p className="col-span-full text-sm text-muted-foreground">{t("trips.empty")}</p>}
        </div>
      ) : groupBy === "sale" ? (
        <div className="space-y-2">
          {saleEvents.map((ev) => (
            <Card key={ev.gid} size="sm">
              <CardContent className="space-y-2 p-3">
                {/* Phones stack the figures and actions under the name, which
                    they otherwise squeezed to a sliver. */}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">
                      {ev.isLot ? t("trips.lotItems", { n: ev.items.length }) : ev.items[0].name}
                    </div>
                    <div className="text-xs text-muted-foreground">{formatDate(ev.sold_at, language)} · ×{ev.qty}</div>
                    <div className="text-xs text-muted-foreground">{figuresLine(ev.shown, formatUsdWhole)}</div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-3 text-sm">
                    <span className="tabular-nums">{formatUsdWhole(ev.gross)}</span>
                    <span className={`tabular-nums ${negative(ev.shown)}`} title={marginTitle(ev.shown, ev.japan)}>{profitLabel(ev.japan)} {marginText(ev.shown, formatUsdWhole)}</span>
                    {ev.reverted ? (
                      <span className="text-xs text-muted-foreground">{t("trips.reverted")}</span>
                    ) : (
                      <>
                      {!ev.bulk && (
                      <Button variant="ghost" size="icon" className="size-7" disabled={saving}
                        onClick={() => (ev.isLot || ev.items[0].lot_status === "finalized") ? saleEdit.openEditLot(ev.items) : saleEdit.openEdit(ev.items[0])}
                        title={ev.isLot ? t("trips.editLot") : t("trips.editSale")}>
                        <Pencil className="size-4" />
                      </Button>
                      )}
                      <AlertDialog>
                        <AlertDialogTrigger render={<Button variant="ghost" size="sm" disabled={saving} title={ev.bulk ? t("trips.bulkNoEdit") : undefined} />}>
                          <Undo2 className="size-4 mr-1" />{ev.bulk ? t("trips.bulkReverse") : t("trips.revertLot")}
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>{ev.bulk ? t("trips.bulkReverse") : t("trips.revertLot")}</AlertDialogTitle>
                            <AlertDialogDescription>{ev.bulk ? t("trips.bulkReverseConfirm") : t("trips.revertLotConfirm")}</AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>{t("trips.cancel")}</AlertDialogCancel>
                            <AlertDialogAction disabled={saving} onClick={() => revertGroup(ev.items)}>{ev.bulk ? t("trips.bulkReverse") : t("trips.revertLot")}</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                      </>
                    )}
                    {ev.sale_group != null && (
                      <ReceiptsDialog ownerType={`sale:${ev.game}`} ownerId={ev.sale_group} initialCount={receiptCounts.get(`sale:${ev.game}:${ev.sale_group}`) ?? 0} />
                    )}
                  </div>
                </div>
                {!ev.reverted && (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="shrink-0">{t("trips.soldTo")}:</span>
                    {ev.bulk
                      // The buyer is part of a booked bulk sale; a wrong one is
                      // corrected by reversing and recording it again.
                      ? <span className="truncate" title={t("trips.bulkNoEdit")}>{customers.find((c) => c.customer_id === ev.customer_id)?.name ?? t("trips.soldToNone")}</span>
                      : customerSelect(ev.customer_id, (id) => attributeEvent(ev, id), "h-7 max-w-[220px] rounded-md border bg-background px-1.5 text-xs")}
                  </div>
                )}
                {ev.isLot && (
                  <div className="space-y-1 border-t pt-2">
                    {/* Column labels from sm up; a phone stacks each item's name over
                        its gross and margin, which the card's own totals label. */}
                    <div className="hidden items-center justify-between gap-2 text-[10px] uppercase tracking-wide text-muted-foreground sm:flex">
                      <span>{t("trips.item")}</span>
                      <span className="flex shrink-0 items-center gap-3">
                        <span className="w-16 text-right">{t("trips.saleGross")}</span>
                        <span className="w-20 text-right">{t("figures.purchaseCost")}</span>
                        <span className="w-20 text-right">{t("figures.overheadShare")}</span>
                        <span className="w-28 text-right">{t("figures.realProfit")}</span>
                        {/* The width of a row's two 28px actions and their gap. */}
                        <span className="w-[3.625rem]" />
                      </span>
                    </div>
                    {ev.items.map((s) => (
                      <div key={s.key} className="flex flex-col gap-0.5 text-xs sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                        <span className="truncate text-muted-foreground">{s.name} ×{s.quantity}</span>
                        <span className="flex shrink-0 items-center gap-3 self-end tabular-nums sm:self-auto">
                          <span className="w-16 whitespace-nowrap text-right">{formatUsd(s.gross_usd)}</span>
                          <span className="hidden w-20 whitespace-nowrap text-right text-muted-foreground sm:inline-block" title={costTitle()}>{costText(s.shown)}</span>
                          <span className="hidden w-20 whitespace-nowrap text-right text-muted-foreground sm:inline-block" title={overheadTitle(s.shown)}>{overheadText(s.shown)}</span>
                          {/* A phone labels the figure and lets it wrap; from sm up it
                              keeps the column's fixed width under its header. */}
                          <span className={`text-right sm:w-28 sm:whitespace-nowrap ${negative(s.shown)}`} title={marginTitle(s.shown, s.japan)}>
                            <span className="sm:hidden">{profitLabel(s.japan)} </span>{marginText(s.shown)}
                            {s.japan && <span className="hidden sm:inline"><JapanStockChip /></span>}
                          </span>
                          {voidButton(s)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
          {saleEvents.length === 0 && <p className="text-sm text-muted-foreground">{t("trips.empty")}</p>}
        </div>
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {sortedSales.map((s) => (
            <Card key={s.key} size="sm" className="gap-0 overflow-hidden !py-0">
              {s.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={s.imageUrl} alt={s.name} loading="lazy" className="aspect-[5/7] w-full object-cover" />
              ) : (
                <div className="flex aspect-[5/7] w-full items-center justify-center bg-muted">
                  {s.kind === "bulk" ? <Package className="size-8 text-muted-foreground" aria-label={t("sales.bulkName")} /> : <ImageOff className="size-8 text-muted-foreground" />}
                </div>
              )}
              <CardContent className="space-y-1 p-2">
                <div className="truncate text-xs font-medium">{s.name}</div>
                <div className="text-xs text-muted-foreground">{formatDate(s.sold_at, language)} · ×{s.quantity}</div>
                <div className="flex justify-between text-[11px] tabular-nums text-muted-foreground">
                  <span>{t("trips.saleGross")}</span>
                  <span>{formatUsd(s.gross_usd)}</span>
                </div>
                <div className="flex justify-between text-[11px] tabular-nums text-muted-foreground" title={costTitle()}>
                  <span>{t("figures.purchaseShort")}</span>
                  <span>−{costText(s.shown)}</span>
                </div>
                <div className="flex justify-between text-[11px] tabular-nums text-muted-foreground" title={overheadTitle(s.shown)}>
                  <span>{t("figures.overheadShort")}</span>
                  <span>−{overheadText(s.shown)}</span>
                </div>
                <div className="flex items-center justify-between gap-1 text-xs">
                  <span className={negative(s.shown)} title={marginTitle(s.shown, s.japan)}>{profitLabel(s.japan)} {marginText(s.shown)}</span>
                  {voidButton(s)}
                </div>
              </CardContent>
            </Card>
          ))}
          {sortedSales.length === 0 && <p className="col-span-full text-sm text-muted-foreground">{t("trips.empty")}</p>}
        </div>
      ) : (
      <Table>
        <TableHeader>
          <TableRow>
            {hHead("name", t("trips.item"))}
            {hHead("date", t("trips.date"), "w-24")}
            {hHead("qty", t("trips.qty"), "w-12")}
            {hHead("gross", t("trips.saleGross"), "w-20")}
            {hHead("cost", t("figures.purchaseCost"), "w-24", t("figures.purchaseCostHint"))}
            {hHead("overhead", t("figures.overheadShare"), "w-24", t("figures.overheadShareHint"))}
            {hHead("margin", t("figures.realProfit"), "w-20", t("figures.realProfitHint"))}
            {hHead("marginPct", t("figures.realProfitPct"), "w-20")}
            <TableHead className="w-12" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortedSales.map((s) => (
            <TableRow key={s.key}>
              <TableCell className="truncate max-w-[240px]">{s.name}</TableCell>
              <TableCell className="whitespace-nowrap">{formatDate(s.sold_at, language)}</TableCell>
              <TableCell>{s.quantity}</TableCell>
              <TableCell>{formatUsd(s.gross_usd)}</TableCell>
              <TableCell title={costTitle()}>{costText(s.shown)}</TableCell>
              <TableCell title={overheadTitle(s.shown)}>{overheadText(s.shown)}</TableCell>
              <TableCell className={`whitespace-nowrap ${negative(s.shown)}`} title={marginTitle(s.shown, s.japan)}>
                {formatUsd(s.shown.realProfit)}{mark(s.shown)}{s.japan && <JapanStockChip />}
              </TableCell>
              <TableCell className={negative(s.shown)}>{s.shown.realProfitPct}%{mark(s.shown)}</TableCell>
              <TableCell>{voidButton(s)}</TableCell>
            </TableRow>
          ))}
          {sortedSales.length === 0 && (
            <TableRow><TableCell colSpan={9} className="text-muted-foreground">{t("trips.empty")}</TableCell></TableRow>
          )}
        </TableBody>
      </Table>
      )}
      {sortedSales.length > 0 && customersRead === true && <SalesTotals totals={historyTotals} />}
      {sortedSales.length > 0 && customersRead === false && (
        <p className="text-xs text-muted-foreground">{t("figures.japanUnknown")}</p>
      )}

      <Dialog open={!!sel} onOpenChange={(o) => !o && setSel(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{sel ? label(sel) : ""}</DialogTitle>
            {sel && selVariant && (
              <DialogDescription>
                {[
                  cardMetaOf(sel),
                  // One condition: name it here, with its count and cost; no picker.
                  sel.variants.length === 1
                    ? `${variantLabelOf(t, sel, selVariant)} ×${selVariant.qty} · ${t("trips.saleAvgCost", { cost: formatUsd(selVariant.avgCost) })}`
                    : null,
                ].filter(Boolean).join(" · ")}
              </DialogDescription>
            )}
          </DialogHeader>
          {sel && selVariant && sel.variants.length > 1 && (
            <div role="radiogroup" aria-label={t("trips.saleCondition")} className="space-y-1">
              <div className="flex justify-between px-1 text-xs text-muted-foreground">
                <span>{t("trips.saleCondition")}</span>
                <span>{t("trips.avgCost")}</span>
              </div>
              {sel.variants.map((v) => {
                const on = v.key === selVariant.key;
                return (
                  <label key={v.key} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 text-sm sm:min-h-9 ${on ? "border-primary bg-primary/10" : ""}`}>
                    <input type="radio" name="sale-condition" value={v.key} checked={on} onChange={() => pickVariant(v)} className="size-4" />
                    <span className="min-w-12 font-medium">{variantLabelOf(t, sel, v)}</span>
                    <span className="text-muted-foreground">×{v.qty}</span>
                    <span className="ml-auto tabular-nums">{formatUsd(v.avgCost)}</span>
                  </label>
                );
              })}
            </div>
          )}
          <FieldGroup>
            {selVariant && selVariant.legs.length > 1 && (
              <Field><Label>{t("trips.saleFiledUnder")}</Label>
                <select value={saleLeg} onChange={(e) => pickLeg(e.target.value)}
                  className="min-h-11 w-full rounded-md border bg-background px-3 text-sm sm:min-h-9">
                  {selVariant.legs.map((l) => <option key={l.leg} value={l.leg}>{legName(l.leg)} ({l.qty})</option>)}
                </select></Field>
            )}
            <Field><Label>{t("trips.saleQty")} · {t("trips.sellRemaining", { n: selVariant?.qty ?? 0 })}</Label>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={selVariant?.qty}
                step={1}
                placeholder="1"
                value={qty}
                aria-invalid={(qty !== "" && parseSaleQuantity(qty, selVariant?.qty ?? 0) == null) || undefined}
                onChange={(e) => setQty(e.target.value)}
              /></Field>
            {saleLeg === "export" && (
              <Field><Label>{t("trips.saleCurrency")}</Label>
                <Input value={currency} onChange={(e) => setCurrency(e.target.value)} /></Field>
            )}
            <Field><Label>{native ? t("trips.saleProceedsOrig") : t("trips.saleGross")}</Label>
              <Input type="number" value={proceeds} onChange={(e) => setProceeds(e.target.value)} autoFocus /></Field>
            {native && (
              <>
                <Field><Label>{t("trips.saleFx")}</Label>
                  <Input type="number" value={fx} onChange={(e) => setFx(e.target.value)} /></Field>
                <p className="text-xs text-muted-foreground">
                  {t("trips.usdComputed", { usd: formatUsd(Number(proceeds) * Number(fx) || 0) })}
                </p>
              </>
            )}
            <Field><Label>{t("trips.saleFees")}</Label>
              <Input type="number" value={fees} onChange={(e) => setFees(e.target.value)} /></Field>
            <Field><Label>{t("trips.date")}</Label>
              <Input type="date" value={soldAt} onChange={(e) => setSoldAt(e.target.value)} /></Field>
            <Field><Label>{t("trips.soldTo")}</Label>
              {customerSelect(saleCustomerId, setSaleCustomerId)}</Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSel(null)}>{t("trips.cancel")}</Button>
            <Button disabled={parseSaleQuantity(qty, selVariant?.qty ?? 0) == null || !proceeds || saving} onClick={recordSale}>{saving ? <Loader2 className="size-4 animate-spin" /> : t("trips.recordSale")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {saleEdit.dialogs}

      <TcgplayerImportDialog
        open={tcgImportOpen}
        onOpenChange={setTcgImportOpen}
        holdings={matchableHoldings}
        onImport={importFromTcg}
      />

      <BulkSaleDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        tripId={tripId}
        customers={customers}
        onRecorded={fetchSales}
      />

      <Dialog open={lotOpen} onOpenChange={(o) => !o && setLotOpen(false)}>
        <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto sm:max-w-xl">
          <DialogHeader><DialogTitle>{t("trips.lotSaleTitle", { n: selectedEntries.length })}</DialogTitle></DialogHeader>
          {mixedLegs && (
            <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
              {t("trips.lotSaleMixedLegs", { leg: selectedLeg === "export" ? t("trips.legExport") : t("trips.legImport") })}
            </p>
          )}
          <div className="max-h-72 space-y-2 overflow-auto rounded-md border p-2 text-sm">
            {selectedEntries.map(({ card, variant: v }) => (
              <div key={v.key} className="space-y-2 rounded-md bg-muted/30 p-2">
                <div className="truncate font-medium">{[label(card), cardMetaOf(card), card.variants.length === 1 ? variantLabelOf(t, card, v) : null].filter(Boolean).join(" · ")}</div>
                {card.variants.length > 1 && (
                  // The same condition rows as the single sale. A condition
                  // already on another line of this lot is greyed out.
                  <div role="radiogroup" aria-label={`${t("trips.saleCondition")}: ${label(card)}`} className="grid grid-cols-2 gap-1">
                    {card.variants.map((o) => {
                      const on = o.key === v.key;
                      const taken = !on && selected.has(o.key);
                      return (
                        <label key={o.key} className={`flex min-h-11 items-center gap-2 rounded-md border px-2 text-xs sm:min-h-8 ${on ? "border-primary bg-primary/10" : ""} ${taken ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}>
                          <input type="radio" name={`lot-condition-${v.key}`} value={o.key} checked={on} disabled={taken}
                            onChange={() => switchLotVariant(v.key, o.key)} className="size-4" />
                          <span className="font-medium">{variantLabelOf(t, card, o)}</span>
                          <span className="text-muted-foreground">×{o.qty}</span>
                          <span className="ml-auto tabular-nums">{formatUsd(o.avgCost)}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
                <div className={`grid gap-2 ${lotAllocationMethod === "explicit_prices" ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-1 sm:grid-cols-3"}`}>
                  <label className="space-y-1 text-xs">
                    <span className="text-muted-foreground">{t("trips.saleQty")} / {v.qty}</span>
                    <Input type="number" min={1} max={v.qty}
                      value={lotQty[v.key] ?? String(v.qty)}
                      onChange={(e) => setLotQty((p) => ({ ...p, [v.key]: e.target.value }))}
                      className="min-h-11" />
                  </label>
                  {lotAllocationMethod === "explicit_prices" && (
                    <label className="space-y-1 text-xs">
                      <span className="text-muted-foreground">{t("trips.explicitGross")}</span>
                      <Input type="number" min={0} step="0.01"
                        value={lotExplicitGross[v.key] ?? ""}
                        onChange={(e) => setLotExplicitGross((p) => ({ ...p, [v.key]: e.target.value }))}
                        className="min-h-11" />
                    </label>
                  )}
                  <label className="space-y-1 text-xs">
                    <span className="text-muted-foreground">{t("trips.itemExpenseCategory")}</span>
                    <select
                      value={lotItemExpenseCategories[v.key] ?? "shipping"}
                      onChange={(e) => setLotItemExpenseCategories((p) => ({ ...p, [v.key]: e.target.value as SaleExpenseCategory }))}
                      className="min-h-11 w-full rounded-md border bg-background px-3"
                    >
                      {SALE_EXPENSE_CATEGORIES.map((category) => (
                        <option key={category} value={category}>{t(`trips.saleExpenseCategory.${category}`)}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-muted-foreground">{t("trips.itemExpense")}</span>
                    <Input type="number" min={0} step="0.01"
                      value={lotItemExpenses[v.key] ?? ""}
                      onChange={(e) => setLotItemExpenses((p) => ({ ...p, [v.key]: e.target.value }))}
                      className="min-h-11" />
                  </label>
                </div>
              </div>
            ))}
          </div>
          <FieldGroup>
            <Field><Label>{t("trips.saleAllocation")}</Label>
              <select
                value={lotAllocationMethod}
                onChange={(e) => setLotAllocationMethod(e.target.value as SaleAllocationMethod)}
                className="min-h-11 w-full rounded-md border bg-background px-3"
              >
                {(["market_value", "landed_cost", "equal_per_unit", "explicit_prices"] as SaleAllocationMethod[]).map((method) => (
                  <option key={method} value={method}>{t(`trips.saleAllocation.${method}`)}</option>
                ))}
              </select>
            </Field>
            <p className="text-xs text-muted-foreground">{t("trips.saleAllocationHelp")}</p>
            {selectedLeg === "export" && (
              <Field><Label>{t("trips.saleCurrency")}</Label>
                <Input value={lotCurrency} onChange={(e) => setLotCurrency(e.target.value)} /></Field>
            )}
            <Field><Label>{lotNative ? t("trips.saleProceedsOrig") : t("trips.lotProceeds")}</Label>
              <Input type="number" value={lotGross} onChange={(e) => setLotGross(e.target.value)} autoFocus /></Field>
            {lotNative && (
              <>
                <Field><Label>{t("trips.saleFx")}</Label>
                  <Input type="number" value={lotFx} onChange={(e) => setLotFx(e.target.value)} /></Field>
                <p className="text-xs text-muted-foreground">
                  {t("trips.usdComputed", { usd: formatUsd(Number(lotGross) * Number(lotFx) || 0) })}
                </p>
              </>
            )}
            {lotAllocationMethod === "explicit_prices" && (
              <p className={`text-xs ${lotExplicitMatches ? "text-muted-foreground" : "text-destructive"}`}>
                {lotExplicitMatches
                  ? t("trips.explicitTotal", { total: formatUsd(lotExplicitTotal) })
                  : t("trips.explicitMismatch", { total: formatUsd(lotExplicitTotal), gross: formatUsd(Number(lotGross) || 0) })}
              </p>
            )}
            <Field><Label>{t("trips.sharedExpense")}</Label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={lotExpenseCategory}
                  onChange={(e) => setLotExpenseCategory(e.target.value as SaleExpenseCategory)}
                  className="min-h-11 w-full rounded-md border bg-background px-3"
                  aria-label={t("trips.sharedExpenseCategory")}
                >
                  {SALE_EXPENSE_CATEGORIES.map((category) => (
                    <option key={category} value={category}>{t(`trips.saleExpenseCategory.${category}`)}</option>
                  ))}
                </select>
                <Input type="number" min={0} step="0.01" value={lotFees} onChange={(e) => setLotFees(e.target.value)} className="min-h-11" />
              </div>
            </Field>
            <Field><Label>{t("trips.date")}</Label>
              <Input type="date" value={lotDate} onChange={(e) => setLotDate(e.target.value)} /></Field>
            <Field><Label>{t("trips.soldTo")}</Label>
              {customerSelect(lotCustomerId, setLotCustomerId)}</Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLotOpen(false)}>{t("trips.cancel")}</Button>
            <Button disabled={!lotGross || !lotExplicitMatches || saving} onClick={recordLotSale}>{saving ? <Loader2 className="size-4 animate-spin" /> : t("trips.recordSale")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
