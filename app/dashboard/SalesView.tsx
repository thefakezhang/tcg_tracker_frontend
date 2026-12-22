"use client";

import { Fragment, useMemo, useState } from "react";
import { ChevronRight, ChevronDown, Pencil } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { selectAllByIds } from "@/lib/supabase/select-all";
import { useTranslation } from "@/lib/i18n";
import { cardMeta, viewVariantLabel } from "./use-card-data";
import { useSupabaseQuery, QueryError } from "./use-query";
import ReceiptsDialog from "./Receipts";
import { useSaleEditDialogs, type EditableSale } from "./SaleEditDialogs";
import { bulkSaleLabel, type BulkSaleDetails } from "./trip/bulk-sale-model";
import {
  fetchSaleTripOverhead, figureMark, overheadOf, saleFigures, splitTotals, sumOverhead, type SaleFigures,
} from "./sale-trip-overhead";
import { fetchJapanBuyers, soldInJapan } from "./japan-stock";
import { JapanStockChip, SalesTotals } from "./SalesTotals";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatUsdWhole } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";

// Global sales ledger: every recorded sale across all trips and both legs, in
// one place, read from sales_ledger_v (migration 085) — which resolves name,
// the REAL leg (from the cost layers, not currency), and the reverted flag in
// SQL. (The per-trip Sales tab is for RECORDING a sale; this is the history.)
// Committed sales are editable in place from here too - the pencil opens the
// shared SaleEditDialogs (edit_sale / edit_sealed_sale), single or whole lot.
// A revenue-only bulk sale (kind "bulk", backend 000708) has no card and no
// pencil: it is reversed from the trip Sales tab, never edited.
// Each sale shows its purchase cost (the sale row's COGS), its overhead share
// (trip travel and shipment costs) and the real profit after both
// (sale-trip-overhead.ts, docs/real_profit.md). A sale made in Japan is
// marked: its yen bought Japanese stock, so the total counts only the sales
// made for dollars and shows those apart; their margin is released per trip
// as that stock sells, in the trip P&L (japan-stock.ts).
const PAGE = 300; // sales per fetch; "Load more" raises it

interface Sale extends EditableSale {
  search: string; // lowercased name+english+set+number for filtering
  leg: "import" | "export";
  margin_usd: number;
  sale_group: number | null;
  bulk: BulkSaleDetails | null; // count and platform of a bulk row
  overhead_usd: number | null; // trip travel and shipment share; null when it could not be read
  japan: boolean; // made in Japan: kept out of the total (japan-stock.ts)
}

type LedgerRow = {
  sale_id: number; kind: "single" | "sealed" | "bulk"; game: string; sale_group: number | null;
  regional_name: string; english_name: string | null; set_code: string; card_number: string | null; misc_info: string | null; variant_label: string | null;
  leg: "import" | "export" | null; sold_at: string; quantity: number;
  gross_usd: number; fees_usd: number; cogs_usd: number; margin_usd: number;
  orig_currency: string; proceeds_orig: number; fx_rate_used: number; is_reverted: boolean;
  lot_status: string | null; customer_id: number | null;
};

async function fetchGlobalSales(limit: number): Promise<{ sales: Sale[]; truncated: boolean }> {
  const supabase = createClient();
  // The buyers in Japan, to tell the sales made there; a failed read fails the
  // view rather than count a sale in Japan as one for dollars.
  const [japanBuyers, { data, error }] = await Promise.all([
    fetchJapanBuyers(supabase),
    supabase
      .from("sales_ledger_v")
      .select("sale_id, kind, game, sale_group, regional_name, english_name, set_code, card_number, misc_info, variant_label, leg, sold_at, quantity, gross_usd, fees_usd, cogs_usd, margin_usd, orig_currency, proceeds_orig, fx_rate_used, is_reverted, lot_status, customer_id")
      .order("sold_at", { ascending: false })
      .limit(limit),
  ]);
  if (error) throw error;
  const rows = (data as LedgerRow[]) ?? [];
  const bulkIds = rows.filter((r) => r.kind === "bulk" && !r.is_reverted).map((r) => r.sale_id);
  const bulkDetails = new Map<number, BulkSaleDetails>();
  if (bulkIds.length > 0) {
    const details = await selectAllByIds<BulkSaleDetails>(
      bulkIds, ["sale_id"], (chunk) => supabase.from("bulk_sales").select("sale_id, card_count, platform_label").in("sale_id", chunk),
    );
    for (const detail of details) bulkDetails.set(Number(detail.sale_id), detail);
  }
  const liveRows = rows.filter((r) => !r.is_reverted); // reverted sales drop out (the revert undid them)
  const overhead = await fetchSaleTripOverhead(supabase, liveRows);
  const sales: Sale[] = liveRows
    .map((r) => ({
      key: `${r.game}-${r.sale_id}`,
      kind: r.kind, game: r.game, sale_id: r.sale_id,
      name: `${r.regional_name} · ${cardMeta(r.set_code, r.card_number, viewVariantLabel(r))}`.trim(),
      search: `${r.regional_name} ${r.english_name ?? ""} ${r.set_code} ${r.card_number ?? ""}`.toLowerCase(),
      leg: r.leg ?? "import",
      sold_at: r.sold_at, quantity: r.quantity,
      gross_usd: r.gross_usd, fees_usd: r.fees_usd, cogs_usd: r.cogs_usd, margin_usd: r.margin_usd,
      orig_currency: r.orig_currency, proceeds_orig: r.proceeds_orig, fx_rate_used: r.fx_rate_used,
      sale_group: r.sale_group, lot_status: r.lot_status,
      bulk: r.kind === "bulk" ? bulkDetails.get(r.sale_id) ?? { sale_id: r.sale_id, card_count: null, platform_label: null } : null,
      overhead_usd: overheadOf(overhead, r.game, r.sale_id),
      japan: soldInJapan(r, japanBuyers),
    } satisfies Sale));
  return { sales, truncated: rows.length >= limit };
}

export default function SalesView() {
  const { t, language } = useTranslation();
  const [leg, setLeg] = useState<"all" | "import" | "export">("all");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggleExpand = (gid: string) =>
    setExpanded((p) => { const n = new Set(p); if (n.has(gid)) n.delete(gid); else n.add(gid); return n; });
  const { data, error, isLoading, retry } = useSupabaseQuery(
    ["global-sales", limit], () => fetchGlobalSales(limit));
  // A bulk row has no card to name; it reads "Bulk · 251 cards · <platform>".
  const sales = useMemo(() => (data?.sales ?? []).map((s) => {
    if (s.kind !== "bulk") return s;
    const name = bulkSaleLabel(s.bulk ?? undefined, { bulk: t("sales.bulkName"), cards: (n) => t("sales.bulkCards", { n }) });
    return { ...s, name, search: name.toLowerCase() };
  }), [data, t]);
  // Edit a committed sale / lot in place - the same dialogs and RPC logic as
  // the per-trip Sales tab (SaleEditDialogs); refetch the ledger on save.
  const saleEdit = useSaleEditDialogs(async () => { await retry(); });

  // Collapse lot sales (shared sale_group) into one event row.
  type Event = {
    gid: string; items: Sale[]; game: string; sale_group: number | null; leg: "import" | "export"; sold_at: string;
    qty: number; gross: number; cogs: number; margin: number; overhead: number | null;
    japan: boolean; // made in Japan (a lot is one buyer and one currency)
  };
  const events = useMemo<Event[]>(() => {
    const q = search.trim().toLowerCase();
    const filtered = sales.filter((s) =>
      (leg === "all" || s.leg === leg) && (!q || s.search.includes(q)));
    const map = new Map<string, Sale[]>();
    for (const s of filtered) {
      // sale_group is per-game, so key lots by game+group (else pokemon g1 and mtg g1 merge).
      const gid = s.sale_group != null ? `g${s.game}-${s.sale_group}` : `s${s.key}`;
      const arr = map.get(gid); if (arr) arr.push(s); else map.set(gid, [s]);
    }
    return [...map.entries()].map(([gid, items]) => ({
      gid, items, game: items[0].game, sale_group: items[0].sale_group, leg: items[0].leg, sold_at: items[0].sold_at,
      qty: items.reduce((a, i) => a + i.quantity, 0),
      gross: items.reduce((a, i) => a + Number(i.gross_usd), 0),
      cogs: items.reduce((a, i) => a + Number(i.cogs_usd), 0),
      margin: items.reduce((a, i) => a + Number(i.margin_usd), 0),
      overhead: sumOverhead(items.map((i) => i.overhead_usd)),
      japan: items.some((i) => i.japan),
    }));
  }, [sales, leg, search]);

  // Sales made for dollars, and apart from them the sales made in Japan.
  const totals = useMemo(() => splitTotals(events.flatMap((e) => e.items).map((i) => ({
    gross: Number(i.gross_usd), cogs: Number(i.cogs_usd), margin: Number(i.margin_usd),
    overhead: i.overhead_usd, japan: i.japan,
  }))), [events]);

  // The three figures, side by side: purchase cost, overhead share (trip
  // travel and shipment costs) and the real profit after both. When the
  // overhead read failed the share shows "*" and the profit is the one after
  // purchase cost only, flagged, never passed off as the real profit.
  const mark = figureMark;
  const figureCells = (f: SaleFigures, japan: boolean) => (
    <>
      <TableCell className="whitespace-nowrap" title={t("figures.purchaseCostHint")}>{formatUsdWhole(f.purchaseCost)}</TableCell>
      <TableCell className="whitespace-nowrap" title={f.overheadKnown ? t("figures.overheadShareHint") : t("figures.overheadShareUnknown")}>
        {f.overheadShare === null ? "*" : formatUsdWhole(f.overheadShare)}
      </TableCell>
      <TableCell className={`whitespace-nowrap ${f.realProfit < 0 ? "text-destructive" : ""}`}
        title={japan ? t("figures.japanStockHint") : f.overheadKnown ? t("figures.realProfitHint") : t("figures.overheadUnknown")}>
        {formatUsdWhole(f.realProfit)} · {f.realProfitPct}%{mark(f)}
        {japan && <JapanStockChip />}
      </TableCell>
    </>
  );
  const eventFigures = (e: Event) => saleFigures({ gross: e.gross, cogs: e.cogs, margin: e.margin }, e.overhead);
  const saleRowFigures = (s: Sale) => saleFigures(
    { gross: Number(s.gross_usd), cogs: Number(s.cogs_usd), margin: Number(s.margin_usd) }, s.overhead_usd);

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">{t("sales.allTitle")}</h1>
        <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
        <Input value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder={t("sales.searchPlaceholder")} className="min-h-11 w-full sm:min-h-8 sm:w-56" />
        <Tabs value={leg} onValueChange={(v) => setLeg(String(v) as "all" | "import" | "export")}>
          <TabsList>
            <TabsTrigger value="all">{t("sales.legAll")}</TabsTrigger>
            <TabsTrigger value="import">{t("trips.legImport")}</TabsTrigger>
            <TabsTrigger value="export">{t("trips.legExport")}</TabsTrigger>
          </TabsList>
        </Tabs>
        </div>
      </div>

      {error && <QueryError onRetry={retry} />}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-24">{t("trips.date")}</TableHead>
            <TableHead>{t("trips.item")}</TableHead>
            <TableHead className="w-20">{t("trips.leg")}</TableHead>
            <TableHead className="w-12">{t("trips.qty")}</TableHead>
            <TableHead className="w-24">{t("trips.saleGross")}</TableHead>
            <TableHead className="w-24" title={t("figures.purchaseCostHint")}>{t("figures.purchaseCost")}</TableHead>
            <TableHead className="w-24" title={t("figures.overheadShareHint")}>{t("figures.overheadShare")}</TableHead>
            <TableHead className="w-32" title={t("figures.realProfitHint")}>{t("figures.realProfit")}</TableHead>
            <TableHead className="w-10" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {events.map((e) => {
            const isLot = e.items.length > 1;
            const open = expanded.has(e.gid);
            return (
            <Fragment key={e.gid}>
            <TableRow className={isLot ? "cursor-pointer" : ""} onClick={isLot ? () => toggleExpand(e.gid) : undefined}>
              <TableCell>{formatDate(e.sold_at, language)}</TableCell>
              <TableCell className="truncate max-w-[280px]">
                <span className="flex items-center gap-1">
                  {isLot && (open ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />)}
                  {isLot ? t("trips.lotItems", { n: e.items.length }) : e.items[0].name}
                </span>
              </TableCell>
              <TableCell>
                <Badge variant={e.leg === "export" ? "secondary" : "outline"}>
                  {e.leg === "export" ? t("trips.legExport") : t("trips.legImport")}
                </Badge>
              </TableCell>
              <TableCell>{e.qty}</TableCell>
              <TableCell>{formatUsdWhole(e.gross)}</TableCell>
              {figureCells(eventFigures(e), e.japan)}
              <TableCell className="text-right">
                <span className="inline-flex items-center gap-0.5">
                  {e.items[0].kind !== "bulk" && (
                  <Button variant="ghost" size="icon" className="size-7" disabled={saleEdit.saving}
                    title={isLot ? t("trips.editLot") : t("trips.editSale")}
                    onClick={(ev) => { ev.stopPropagation(); if (isLot || e.items[0].lot_status === "finalized") saleEdit.openEditLot(e.items); else saleEdit.openEdit(e.items[0]); }}>
                    <Pencil className="size-4" />
                  </Button>
                  )}
                  {e.sale_group != null && (
                    <ReceiptsDialog ownerType={`sale:${e.game}`} ownerId={e.sale_group} />
                  )}
                </span>
              </TableCell>
            </TableRow>
            {isLot && open && e.items.map((s) => (
              <TableRow key={s.key} className="bg-muted/30 text-xs text-muted-foreground">
                <TableCell />
                <TableCell className="truncate max-w-[280px] pl-6">{s.name} ×{s.quantity}</TableCell>
                <TableCell />
                <TableCell>{s.quantity}</TableCell>
                <TableCell>{formatUsdWhole(Number(s.gross_usd))}</TableCell>
                {figureCells(saleRowFigures(s), s.japan)}
                <TableCell />
              </TableRow>
            ))}
            </Fragment>
            );
          })}
          {events.length === 0 && !error && (
            <TableRow><TableCell colSpan={9} className="text-muted-foreground">{isLoading ? t("common.loading") : t("trips.empty")}</TableCell></TableRow>
          )}
        </TableBody>
      </Table>

      <div className="flex items-center justify-between gap-2">
        {events.length > 0 && <SalesTotals totals={totals} />}
        {data?.truncated && (
          <Button variant="outline" size="sm" disabled={isLoading} onClick={() => setLimit((l) => l + PAGE)}>
            {t("common.loadMore")}
          </Button>
        )}
      </div>

      {saleEdit.dialogs}
    </div>
  );
}
