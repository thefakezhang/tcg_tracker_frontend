"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Plus, Trash2, Check, Pencil, Upload, ImageOff, RotateCcw, Loader2, DollarSign, Truck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { selectAll, selectAllByIds } from "@/lib/supabase/select-all";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { getCardDisplayName, cardMeta, cardVariant, useDebouncedValue, POKEMON_VARIANT_COLS } from "../use-card-data";
import { pokemonVariantSearchFilters, type PokemonVariantProjection } from "@/lib/pokemon-variant";
import { externalIdMatches, smartSearchFilters } from "@/lib/card-search";
import { bumpOwnedInventory } from "../owned-inventory";
import { useLanguage } from "../LanguageContext";
import { useLotPicker } from "../LotPickerContext";
import { useSaving } from "@/lib/use-saving";
import { formatMutationError } from "@/lib/mutation-error";
import { useFxRate, fmtRate } from "@/lib/use-fx-rate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Field, FieldGroup } from "@/components/ui/field";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent } from "@/components/ui/card";
import { CollectrImportDialog } from "./CollectrImportDialog";
import LotReceipts from "./LotReceipts";
import {
  lotLineGradeLabel,
  mapSealedLotLine,
  mapSingleLotLine,
  sealedLotLineInsert,
  type MtgLinePrinting,
  type SealedLotLineRow,
  type SingleLotLineDefinition,
  type SingleLotLineRow,
} from "./lot-line-model";
import { MtgPrintingBadges } from "../MtgPrintingBadges";
import { UidChip } from "../UidChip";
import { buildSaleLotRequestShape, type SaleLotItemInput } from "./sale-lot-model";
import {
  fetchRoiLines, rollupRoi, roiLineKeyFromTable, formatRoiPct, roiToneClass,
  type RoiLine, type RoiSummary,
} from "../theoretical-roi";
import TheoreticalRoiSummary from "../TheoreticalRoiSummary";
import ConsignmentControl from "./ConsignmentControl";
import { type InventoryEconomicsRow } from "../inventory-economics";
import { fetchJapanSaleKeys, splitLine } from "../japan-stock";
import { useTrips } from "../TripContext";
import { useOptionalSourcingNavigation } from "../SourcingNavigationContext";
import { placeName, useStockPlaces } from "../shipments/use-stock-places";
import { parseShipmentDeleteBlock } from "../shipments/lot-location";
import LotDialog from "./LotDialog";
import LotLocationStrip from "./LotLocationStrip";
import { arrivalColumns, arrivalLabel, arrivalOf, type Arrival } from "./lot-arrival";

import { formatUsd } from "@/lib/money";
import { formatDate } from "@/lib/dates";
type CardGame = "pokemon" | "mtg";
type LotItemCatalog = CardGame | "pokemon_sealed";

// An MTG catalog row is one (language, finish) variant of a printing, so rows
// sharing a name, set and number differ only in these columns and misc_info.
// Every MTG read in the lot workspace selects them, or its rows look identical.
const MTG_LOT_PRINTING_COLS = "misc_info, language, is_foil, foil_type";

function mtgLinePrinting(row: Partial<MtgLinePrinting>): MtgLinePrinting {
  return { language: row.language ?? null, is_foil: row.is_foil ?? null, foil_type: row.foil_type ?? null };
}

// A lot line's printing badges and uid, on a line of their own: beside the
// name they squeezed it, and beside the set and number they squeezed those, in
// a phone grid tile 150px wide.
function LotLineIdentity({ line }: { line: { mtg?: MtgLinePrinting | null; uid: string | null } }) {
  if (!line.mtg && !line.uid) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      {line.mtg && <MtgPrintingBadges card={line.mtg} />}
      <UidChip uid={line.uid} />
    </div>
  );
}
type Leg = "import" | "export";

interface Lot {
  lot_id: number;
  leg: string;
  acquired_at: string;
  shop_label: string | null;
  orig_currency: string;
  total_cost_orig: number | null;
  fx_rate_used: number;
  total_cost_usd: number | null;
  lines_imported: boolean;
  trip_id: number | null;
  // Where the lot's units start: NULL is home, else a partner's place (000723).
  origin_place_id: number | null;
}

const LOT_COLUMNS =
  "lot_id, leg, acquired_at, shop_label, orig_currency, total_cost_orig, fx_rate_used, total_cost_usd, lines_imported, trip_id, origin_place_id";

interface Cond {
  condition_id: number;
  code: string;
  display_name: string | null;
}

type AcquisitionCostCategory =
  | "shipping"
  | "handling"
  | "travel"
  | "food"
  | "tax_duty"
  | "insurance"
  | "discount_refund"
  | "custom";

interface AcquisitionCost {
  cost_id: number;
  category: AcquisitionCostCategory;
  custom_type: string | null;
  amount_orig: number;
  orig_currency: string;
  fx_rate_used: number;
  amount_usd: number;
  note: string | null;
}

// One row unifies card singles and sealed products; `table` says where to write.
interface LotLine {
  line_id: number;
  table: string;
  kind: "single" | "sealed";
  card_id?: number;
  product_id?: number;
  quantity: number;
  condition_id?: number;
  psa_grade?: number;
  sealed_condition?: string;
  variant_edition?: string;
  sealedLabel?: string;
  price_override_usd: number | null;
  market_value_usd?: number | null;
  direct_purchase_cost_usd: number;
  acquisition_cost_alloc_usd: number;
  allocated_cost_usd: number;
  // FIFO copies still on hand for this line; null on a draft (un-finalized) lot.
  qty_remaining?: number | null;
  // The line's overhead share: its part of the trip's travel and of the costs
  // of the shipments that carried it (landed_overhead_alloc_v). Present only
  // for finalized lines in a trip or shipment pool. The purchase cost beside
  // it is allocated_cost_usd.
  overheadAllocUsd?: number;
  regionalName: string;
  englishName: string | null;
  setCode: string;
  cardNumber: string | null;
  // The composed variant label (cardVariant), not the stored misc_info.
  variantLabel: string | null;
  imageUrl: string | null;
  // card_uid, or product_uid for sealed.
  uid: string | null;
  mtg?: MtgLinePrinting | null;
}

const LINE_TABLE: Record<CardGame, string> = {
  pokemon: "pokemon_lot_lines",
  mtg: "mtg_lot_lines",
};
const SEALED_TABLE = "pokemon_sealed_lot_lines";

const ACQUISITION_COST_CATEGORIES: AcquisitionCostCategory[] = [
  "shipping",
  "handling",
  "travel",
  "food",
  "tax_duty",
  "insurance",
  "discount_refund",
  "custom",
];

// Check before constructing each page as well as passing the signal to the
// transport: even a transport that ignores abort must not start the next page.
function lotQuery<T extends { abortSignal(signal: AbortSignal): T }>(signal: AbortSignal, build: () => T): T {
  signal.throwIfAborted();
  return build().abortSignal(signal);
}

// Two ways in. A trip page's Import or Export tab lists that trip's lots on
// that leg and selects among them itself. The Lots page lists every lot,
// including lots with no trip, and hands one lot in (`lotId`), so here the
// workspace shows that lot alone and reports selection changes and edits back.
type LotManagerProps =
  | { tripId: number; leg: Leg; lotId?: never; onSelectLot?: never; onLotsChanged?: never }
  | {
    tripId?: never;
    leg?: never;
    lotId: number | null;
    onSelectLot: (lotId: number | null) => void;
    /** A lot was created, edited, finalized, unfinalized or deleted. */
    onLotsChanged?: () => void;
  };

export default function LotManager(props: LotManagerProps) {
  const tripId = props.tripId ?? null;
  const tripLeg: Leg | null = props.leg ?? null;
  const single = props.tripId == null;
  const singleLotId = single ? props.lotId ?? null : null;
  const onSelectLot = props.onSelectLot;
  const onLotsChanged = props.onLotsChanged;
  const { t } = useTranslation();
  const { saving, save } = useSaving();
  const { language } = useLanguage();
  const { refresh: refreshOpenLots } = useLotPicker();
  const { trips } = useTrips();
  const { places } = useStockPlaces();
  const nav = useOptionalSourcingNavigation();
  const [lots, setLots] = useState<Lot[]>([]);
  // The Lots page asked for a lot that is not there (deleted, or a stale link).
  const [singleMissing, setSingleMissing] = useState(false);
  const [ownSelectedLot, setOwnSelectedLot] = useState<number | null>(null);
  const selectedLot = single ? singleLotId : ownSelectedLot;
  const setSelectedLot = useCallback((lotId: number | null) => {
    if (onSelectLot) onSelectLot(lotId); else setOwnSelectedLot(lotId);
  }, [onSelectLot]);
  // Object identity distinguishes A -> B -> A, including callbacks from writes
  // started during the first visit. Cleanup also invalidates an unmounted view.
  const selection = useMemo(() => ({ lotId: selectedLot, tripId, leg: tripLeg }), [selectedLot, tripId, tripLeg]);
  const activeSelection = useRef<typeof selection | null>(null);
  const lineRead = useRef<AbortController | null>(null);
  const costRead = useRef<AbortController | null>(null);
  const [linesLoading, setLinesLoading] = useState(false);
  const [costsLoading, setCostsLoading] = useState(false);
  const [linesError, setLinesError] = useState<string | null>(null);
  const [costsError, setCostsError] = useState<string | null>(null);
  const loadError = linesError ?? costsError;
  const lotLoading = linesLoading || costsLoading;
  const [lines, setLines] = useState<LotLine[]>([]);
  // Counts published line reads, so the location strip re-reads with them.
  const [lineReads, setLineReads] = useState(0);
  const [costs, setCosts] = useState<AcquisitionCost[]>([]);
  const [conditions, setConditions] = useState<Cond[]>([]);
  const [csvOpen, setCsvOpen] = useState(false);
  const [delLotOpen, setDelLotOpen] = useState(false);
  // Theoretical (mark-to-market) ROI on stock still on hand: per line for the
  // open lot, and rolled up for the whole leg of this trip. Both come from the
  // same view, so the per-card, per-lot and per-leg figures can never disagree.
  const [lotRoiLines, setLotRoiLines] = useState<RoiLine[]>([]);
  // Realized sale economics per lot line (gross sold / margin), keyed by line_key.
  const [econByLine, setEconByLine] = useState<Map<string, InventoryEconomicsRow>>(new Map());
  // The sales made in Japan (japan-stock.ts), read with the lines; null when
  // they could not be read.
  const [japanKeys, setJapanKeys] = useState<ReadonlySet<string> | null>(null);
  const [legRoi, setLegRoi] = useState<RoiSummary | null>(null);
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) {
      setViewMode("grid");
    }
  }, []);

  // The lot header dialog (LotDialog); a null lot creates one on this trip.
  const [lotDialogOpen, setLotDialogOpen] = useState(false);
  const [dialogLot, setDialogLot] = useState<Lot | null>(null);
  // A lot saved from a trip page that now arrives another way (a partner, or
  // already here) leaves the trip's list, so say where it went.
  const [movedLotId, setMovedLotId] = useState<number | null>(null);
  const { rateFor } = useFxRate();

  // Sale cart: build a sale lot by adding specific finalized lines (from any lot
  // in this leg), each PINNED to its exact line, then finalize with per-card
  // prices. Export sells in JP (JPY), import in the US (USD) by default.
  // Each entry keeps its lot's leg: on the Lots page the cart can span lots of
  // both legs, and the sale is filed under the first one (a label only since
  // backend 000501; COGS comes from each line's own lot).
  const [cart, setCart] = useState<{ line: LotLine; qty: number; price: string; leg: Leg }[]>([]);
  const [saleOpen, setSaleOpen] = useState(false);
  const [saleCcy, setSaleCcy] = useState("USD");
  const [saleFx, setSaleFx] = useState("1");
  const [saleDate, setSaleDate] = useState(new Date().toISOString().slice(0, 10));
  const [salePlatform, setSalePlatform] = useState("");
  const [saleFees, setSaleFees] = useState("");
  const [saleError, setSaleError] = useState<string | null>(null);
  // Lot-panel action failures (add line / cost edits / finalize / unfinalize /
  // delete) render inline under the lot header instead of a browser alert(),
  // and clear on the next action or when another lot is selected.
  const [lotError, setLotError] = useState<string | null>(null);
  // The shipment a refused delete names, offered as a link beside the error.
  const [lotErrorShipment, setLotErrorShipment] = useState<number | null>(null);
  useLayoutEffect(() => {
    activeSelection.current = selection;
    setLines([]);
    setCosts([]);
    setLotRoiLines([]);
    setEconByLine(new Map());
    setLotError(null);
    setLotErrorShipment(null);
    setLinesError(null);
    setCostsError(null);
    setLinesLoading(false);
    setCostsLoading(false);
    return () => {
      activeSelection.current = null;
      lineRead.current?.abort();
      costRead.current?.abort();
    };
  }, [selection]);
  const isCurrentSelection = useCallback(() => activeSelection.current === selection, [selection]);
  const setCurrentLotError = useCallback((message: string | null, shipmentId: number | null = null) => {
    if (!isCurrentSelection()) return;
    setLotError(message);
    setLotErrorShipment(shipmentId);
  }, [isCurrentSelection]);
  // A delete the shipment guard refused (SQLSTATE 23503, backend 000723) says
  // which shipment holds the card and what to do; anything else verbatim.
  const reportDeleteError = useCallback((error: { message: string }, what: "line" | "lot") => {
    const block = parseShipmentDeleteBlock(error);
    if (!block) { setCurrentLotError(error.message); return; }
    const status = t(`shipments.status.${block.status}` as TranslationKey);
    const key = what === "line"
      ? (block.moved ? "location.deleteLineMoved" : "location.deleteLineInShipment")
      : (block.moved ? "location.deleteLotMoved" : "location.deleteLotInShipment");
    setCurrentLotError(t(key, { shipment: block.shipmentId, status }), block.shipmentId);
  }, [setCurrentLotError, t]);

  // Every draft-lot write in flight (line and cost add / edit / remove).
  // Finalize reads the lines and costs the moment it runs, so it waits for
  // these first: on 2026-12-08 a quantity typed just before tapping Finalize
  // saved on blur after finalize had read the old value, and landed on a
  // finalized line (24 bought, 1 on hand, 23 "sold" with no sale).
  const pendingLotWrites = useRef(new Set<Promise<unknown>>());
  function trackLotWrite<T>(write: PromiseLike<T>) {
    const pending = Promise.resolve(write);
    pendingLotWrites.current.add(pending);
    const settle = () => { pendingLotWrites.current.delete(pending); };
    pending.then(settle, settle);
    return pending;
  }

  const gameForLine = (ln: LotLine): string =>
    ln.kind === "sealed" ? "pokemon_sealed" : ln.table === "mtg_lot_lines" ? "mtg" : "pokemon";
  const cartKey = (ln: LotLine) => `${ln.table}-${ln.line_id}`;
  const inCart = (ln: LotLine) => cart.some((c) => cartKey(c.line) === cartKey(ln));
  const addToCart = (ln: LotLine) => {
    if (!inCart(ln)) setCart((c) => [...c, { line: ln, qty: 1, price: "", leg: lot?.leg === "export" ? "export" : "import" }]);
  };
  const saleLeg: Leg = cart[0]?.leg ?? tripLeg ?? "import";
  const removeFromCart = (ln: LotLine) => setCart((c) => c.filter((x) => cartKey(x.line) !== cartKey(ln)));
  const patchCart = (ln: LotLine, patch: Partial<{ qty: number; price: string }>) =>
    setCart((c) => c.map((x) => (cartKey(x.line) === cartKey(ln) ? { ...x, ...patch } : x)));

  function openSaleLot() {
    setSaleError(null);
    const ccy = saleLeg === "export" ? "JPY" : "USD";
    setSaleCcy(ccy);
    const r = rateFor(ccy);
    setSaleFx(ccy === "USD" ? "1" : r != null ? fmtRate(r) : "0.0067");
    setSaleDate(new Date().toISOString().slice(0, 10));
    setSalePlatform("");
    setSaleFees("");
    setSaleOpen(true);
  }

  async function submitSaleLot() {
    setSaleError(null);
    if (cart.length === 0) return;
    if (cart.some((c) => !(Number(c.qty) > 0) || !(Number(c.price) >= 0))) {
      setSaleError(t("trips.sellInvalid"));
      return;
    }
    const ccy = saleCcy.trim().toUpperCase();
    const itemInputs: SaleLotItemInput[] = cart.map((c) => ({
      key: cartKey(c.line),
      kind: c.line.kind,
      game: gameForLine(c.line),
      cardId: c.line.card_id ?? null,
      productId: c.line.product_id ?? null,
      conditionId: c.line.condition_id ?? null,
      psaGrade: c.line.psa_grade ?? 0,
      sealedCondition: c.line.sealed_condition ?? null,
      variantEdition: c.line.variant_edition ?? null,
      quantity: Number(c.qty),
    }));
    const explicitGrossByKey = Object.fromEntries(cart.map((c) => [cartKey(c.line), c.price || "0"]));
    const shape = buildSaleLotRequestShape({
      items: itemInputs,
      allocationMethod: "explicit_prices",
      explicitGrossByKey,
      sharedExpense: { category: "platform_fee", amount: saleFees || 0 },
      itemExpensesByKey: {},
    });
    // Pin each item to its exact line so COGS/sold status land on the chosen lots.
    const pinnedItems = shape.items.map((it, i) => ({ ...it, lot_line_id: cart[i].line.line_id }));
    const total = cart.reduce((s, c) => s + (Number(c.price) || 0), 0);
    const ok = await save(async () => {
      const { error } = await createClient().rpc("record_lot_sale", {
        p_items: pinnedItems,
        p_sold_at: saleDate,
        p_leg: saleLeg,
        p_orig_currency: ccy === "USD" ? null : ccy,
        p_fx_rate: Number(saleFx) || 1,
        p_platform_label: salePlatform.trim() || null,
        p_notes: null,
        p_gross_total: total,
        p_sale_expenses: shape.expenses,
        p_allocation_method: "explicit_prices",
      });
      if (error) { setSaleError(error.message); throw error; }
      setSaleOpen(false);
      setCart([]);
      if (selectedLot) await reloadLot(selectedLot);
      bumpOwnedInventory();
    });
    return ok;
  }

  // add-card search state
  const [searchGame, setSearchGame] = useState<LotItemCatalog>("pokemon");
  const [search, setSearch] = useState("");
  const [searchGrade, setSearchGrade] = useState("0"); // PSA grade for added lines (0 = raw)
  const [costCategory, setCostCategory] =
    useState<AcquisitionCostCategory>("shipping");
  const [costCustomType, setCostCustomType] = useState("");
  const [costAmount, setCostAmount] = useState("");
  const [costCurrency, setCostCurrency] = useState("");
  const [costFx, setCostFx] = useState("");
  const [costNote, setCostNote] = useState("");

  // Only the newest lots read publishes: on the Lots page a slow answer for
  // the lot selected before would otherwise replace the current lot's row and
  // blank the panel.
  const lotsRead = useRef(0);
  const fetchLots = useCallback(async () => {
    const read = ++lotsRead.current;
    const supabase = createClient();
    if (tripId == null || tripLeg == null) {
      // The Lots page: just the lot it handed in.
      if (singleLotId == null) { setLots([]); setSingleMissing(false); return; }
      const { data, error } = await supabase.from("acquisition_lots").select(LOT_COLUMNS).eq("lot_id", singleLotId);
      if (read !== lotsRead.current) return;
      setLots((data as Lot[]) ?? []);
      setSingleMissing(!error && (data ?? []).length === 0);
      return;
    }
    const { data } = await supabase
      .from("acquisition_lots")
      .select(LOT_COLUMNS)
      .eq("trip_id", tripId)
      .eq("leg", tripLeg)
      .order("acquired_at", { ascending: true });
    if (read !== lotsRead.current) return;
    setLots((data as Lot[]) ?? []);
    // Leg-level rollup covers every lot on this leg of the trip, including lots
    // the operator has not opened, so the strip does not change as they click
    // around.
    const legLines = await fetchRoiLines({ tripId, leg: tripLeg });
    if (read !== lotsRead.current) return;
    setLegRoi(rollupRoi(legLines));
  }, [tripId, tripLeg, singleLotId]);

  const fetchConditions = useCallback(async () => {
    const supabase = createClient();
    const { data } = await supabase
      .from("conditions")
      .select("condition_id, code, display_name, standard")
      .eq("standard", "tcgplayer")
      .order("tier", { ascending: true });
    setConditions((data as Cond[]) ?? []);
  }, []);

  const fetchLines = useCallback(async (lotId: number, signal: AbortSignal) => {
    const supabase = createClient();
    const out: LotLine[] = [];
    for (const game of ["pokemon", "mtg"] as CardGame[]) {
      // A lot has no fixed line count, so page the lines instead of letting
      // PostgREST cap them at 1000 (a dropped line = a card silently missing
      // from the lot). Key: line_id.
      const rows = await selectAll<SingleLotLineRow>(
        () => lotQuery(signal, () => supabase.from(LINE_TABLE[game]).select("line_id, card_id, condition_id, psa_grade, quantity, price_override_usd, direct_purchase_cost_usd, acquisition_cost_alloc_usd, allocated_cost_usd, qty_remaining").eq("lot_id", lotId)),
        ["line_id"],
      );
      if (rows.length === 0) continue;
      const nameTable = game === "pokemon" ? "pokemon_card_definitions" : "mtg_card_definitions_v";
      const cols = game === "pokemon"
        ? `card_id, card_uid, regional_name, english_name, set_code, card_number, ${POKEMON_VARIANT_COLS}, image_url`
        : `card_id, card_uid, regional_name, set_code, card_number, image_url, ${MTG_LOT_PRINTING_COLS}`;
      // Def lookup is 1 row per id, but a big lot's id list would overflow the
      // .in() URL and a >1000 result would truncate; chunk + page it.
      const defs = await selectAllByIds<{ card_id: number; card_uid: string | null; regional_name: string; english_name?: string | null; set_code: string; card_number: string | null; image_url: string | null } & PokemonVariantProjection & Partial<MtgLinePrinting>>(
        rows.map((r) => r.card_id),
        ["card_id"],
        (chunk) => lotQuery(signal, () => supabase.from(nameTable).select(cols).in("card_id", chunk)),
      );
      const defMap = new Map<number, SingleLotLineDefinition>();
      for (const d of defs) {
        defMap.set(d.card_id, {
          regionalName: d.regional_name, englishName: d.english_name ?? null, setCode: d.set_code, cardNumber: d.card_number,
          variantLabel: cardVariant(d), imageUrl: d.image_url, uid: d.card_uid ?? null,
          mtg: game === "mtg" ? mtgLinePrinting(d) : null,
        });
      }
      for (const r of rows) {
        const d = defMap.get(r.card_id);
        out.push(mapSingleLotLine(r, LINE_TABLE[game], d));
      }
    }
    const srows = await selectAll<SealedLotLineRow>(
      () => lotQuery(signal, () => supabase.from(SEALED_TABLE).select("line_id, product_id, sealed_condition, variant_edition, quantity, price_override_usd, market_value_usd, direct_purchase_cost_usd, acquisition_cost_alloc_usd, allocated_cost_usd, qty_remaining").eq("lot_id", lotId)),
      ["line_id"],
    );
    if (srows.length > 0) {
      const prods = await selectAllByIds<{ product_id: number; product_uid: string | null; name: string; set_code: string; image_url: string | null }>(
        srows.map((r) => r.product_id),
        ["product_id"],
        (chunk) => lotQuery(signal, () => supabase.from("pokemon_sealed_products").select("product_id, product_uid, name, set_code, image_url").in("product_id", chunk)),
      );
      const pMap = new Map<number, { name: string; setCode: string; imageUrl: string | null; uid: string | null }>();
      for (const p of prods) {
        pMap.set(p.product_id, { name: p.name, setCode: p.set_code, imageUrl: p.image_url, uid: p.product_uid ?? null });
      }
      for (const r of srows) {
        const p = pMap.get(r.product_id);
        out.push(mapSealedLotLine(r, SEALED_TABLE, p));
      }
    }
    // Overhead share: attach each line's part of its trip's travel and of the
    // shipments that carried it. landed_overhead_alloc_v (backend 000723) has
    // one row per line in any pool, already summed over pools; lines in no
    // pool (US buys, drafts) get nothing and show no share. Keyed by
    // (game, line_id) because line_id is only unique within its own table.
    const ovh = await selectAll<{ game: string; line_id: number; overhead_alloc_usd: number }>(
      () => lotQuery(signal, () => supabase
        .from("landed_overhead_alloc_v")
        .select("game, line_id, overhead_alloc_usd")
        .eq("lot_id", lotId)),
      ["game", "line_id"],
    );
    if (ovh.length) {
      const tableToGame: Record<string, string> = {
        pokemon_lot_lines: "pokemon",
        mtg_lot_lines: "mtg",
        pokemon_sealed_lot_lines: "pokemon_sealed",
      };
      const ovhMap = new Map(ovh.map((o) => [`${o.game}:${o.line_id}`, Number(o.overhead_alloc_usd)]));
      for (const ln of out) {
        const overhead = ovhMap.get(`${tableToGame[ln.table] ?? ln.table}:${ln.line_id}`);
        if (overhead != null) ln.overheadAllocUsd = Math.round(overhead * 100) / 100;
      }
    }
    // Fetched alongside the lines (not in its own effect) so a sale that moves
    // qty_remaining can never leave the ROI figures one render behind the
    // quantities they are computed from.
    const roiLines = await fetchRoiLines({ lotId }, signal);
    // Realized sale economics for this lot's finalized lines (gross sold + margin).
    // Fetched here alongside the lines so a sale can never leave the realized
    // figures a render behind the quantities they came from.
    const [econRows, japanKeys] = await Promise.all([
      selectAll<InventoryEconomicsRow>(
        () => lotQuery(signal, () => supabase.from("inventory_economics_v").select(
          "line_key, game, lot_line_id, quantity, qty_remaining, qty_sold, lifecycle_status, gross_usd, net_proceeds_usd, cogs_usd, profit_usd, on_hand_cost_usd, trip_overhead_alloc_usd, shipment_overhead_alloc_usd, sale_activity",
        ).eq("lot_id", lotId)),
        ["line_key"],
      ),
      // Which of those sales were made in Japan, so their margin is shown as
      // sold in Japan rather than as real profit.
      fetchJapanSaleKeys(supabase).catch(() => null),
    ]);
    signal.throwIfAborted();
    return { lines: out, roiLines, economics: new Map(econRows.map((r) => [r.line_key, r])), japanKeys };
  }, []);

  const fetchCosts = useCallback(async (lotId: number, signal: AbortSignal) => {
    const supabase = createClient();
    const { data, error } = await lotQuery(signal, () => supabase
      .from("acquisition_costs")
      .select("cost_id, category, custom_type, amount_orig, orig_currency, fx_rate_used, amount_usd, note")
      .eq("lot_id", lotId)
      .order("cost_id"));
    signal.throwIfAborted();
    if (error) throw error;
    return (data as AcquisitionCost[]) ?? [];
  }, []);

  const loadLines = useCallback(async (lotId: number) => {
    if (!isCurrentSelection() || selection.lotId !== lotId) return;
    lineRead.current?.abort();
    const controller = new AbortController();
    lineRead.current = controller;
    const current = () => isCurrentSelection() && lineRead.current === controller && !controller.signal.aborted;
    setLinesLoading(true);
    setLinesError(null);
    try {
      const snapshot = await fetchLines(lotId, controller.signal);
      if (!current()) return;
      // Publish the related quantities and financial evidence together.
      setLines(snapshot.lines);
      setLineReads((n) => n + 1);
      setLotRoiLines(snapshot.roiLines);
      setEconByLine(snapshot.economics);
      setJapanKeys(snapshot.japanKeys);
    } catch (error) {
      if (current()) setLinesError(formatMutationError(error));
    } finally {
      if (current()) setLinesLoading(false);
    }
  }, [fetchLines, isCurrentSelection, selection]);

  const loadCosts = useCallback(async (lotId: number) => {
    if (!isCurrentSelection() || selection.lotId !== lotId) return;
    costRead.current?.abort();
    const controller = new AbortController();
    costRead.current = controller;
    const current = () => isCurrentSelection() && costRead.current === controller && !controller.signal.aborted;
    setCostsLoading(true);
    setCostsError(null);
    try {
      const nextCosts = await fetchCosts(lotId, controller.signal);
      if (current()) setCosts(nextCosts);
    } catch (error) {
      if (current()) setCostsError(formatMutationError(error));
    } finally {
      if (current()) setCostsLoading(false);
    }
  }, [fetchCosts, isCurrentSelection, selection]);

  const reloadLot = useCallback(async (lotId: number) => {
    await Promise.all([loadLines(lotId), loadCosts(lotId)]);
    await refreshOpenLots();
  }, [loadCosts, loadLines, refreshOpenLots]);

  useEffect(() => { fetchConditions(); }, [fetchConditions]);
  useEffect(() => { fetchLots(); }, [fetchLots]);
  useEffect(() => { if (!single) setOwnSelectedLot(null); }, [tripLeg, single]);
  useEffect(() => {
    if (selectedLot) void Promise.all([loadLines(selectedLot), loadCosts(selectedLot)]);
  }, [selectedLot, loadCosts, loadLines]);

  useEffect(() => {
    if (single) return;
    if (selectedLot === null && lots.length > 0) {
      const draft = lots.find((l) => !l.lines_imported);
      setOwnSelectedLot((draft ?? lots[lots.length - 1]).lot_id);
    }
  }, [lots, selectedLot, single]);

  const lot = lots.find((l) => l.lot_id === selectedLot) ?? null;
  const defaultCondition = conditions.find((c) => c.code === "NM")?.condition_id ?? conditions[0]?.condition_id;
  useEffect(() => {
    if (!lot) return;
    setCostCurrency(lot.orig_currency);
    setCostFx(String(lot.fx_rate_used));
  }, [lot?.lot_id, lot?.orig_currency, lot?.fx_rate_used]);
  const acquisitionCostUsd = costs.reduce(
    (sum, cost) => sum + Number(cost.amount_usd),
    0,
  );
  const landedLotUsd = Number(lot?.total_cost_usd ?? 0) + acquisitionCostUsd;
  const totalUnits = lines.reduce((sum, l) => sum + Number(l.quantity), 0);
  const landedPerUnitUsd = totalUnits > 0 ? landedLotUsd / totalUnits : null;
  // The overhead share of this lot's lines (0 until finalize, and always 0 for
  // a US lot): their part of the trip's travel and of their shipments' costs.
  const lotOverheadUsd = Math.round(lines.reduce((sum, l) => sum + Number(l.overheadAllocUsd ?? 0), 0) * 100) / 100;
  // Theoretical ROI, same numbers at three grains. The per-line map is keyed by
  // (game, line_id) because line_id is only unique within its own table.
  const roiByLine = new Map(lotRoiLines.map((r) => [r.line_key, r]));
  const lineRoi = (ln: LotLine) => roiByLine.get(roiLineKeyFromTable(ln.table, ln.line_id)) ?? null;
  const lotRoi = lotRoiLines.length > 0 ? rollupRoi(lotRoiLines) : null;

  // A sold-out line has no row in the view at all (it holds nothing to value),
  // which is different from a line the view returned WITHOUT a price. Only the
  // latter is a coverage gap, so only the latter says so.
  const renderLineRoi = (ln: LotLine) => {
    const r = lineRoi(ln);
    if (!r) return <span className="text-muted-foreground">-</span>;
    if (!r.priced) {
      return <span className="text-xs text-muted-foreground">{t("roi.unpriced")}</span>;
    }
    return (
      <div className="text-xs">
        <div className="tabular-nums">{formatUsd(Number(r.exit_net_usd))}</div>
        <div className={`tabular-nums ${roiToneClass(r.theoretical_roi_pct)}`}>
          {formatRoiPct(r.theoretical_roi_pct)}
        </div>
        {/* The market price the net was derived from, so the figure above is
            never mistaken for what the card sells at. */}
        {r.exit_unit_usd != null && (
          <div className="text-muted-foreground">
            {t("roi.marketGross", { usd: formatUsd(Number(r.exit_unit_usd) * r.qty_on_hand) })}
            {r.net_pct != null && <> · {t("roi.netBasis", { pct: Math.round(r.net_pct * 100) })}</>}
          </div>
        )}
        {r.qty_on_hand > 1 && (
          <div className="text-muted-foreground">
            {formatUsd(Number(r.exit_net_usd) / r.qty_on_hand)} {t("trips.landedCostPerUnit")}
          </div>
        )}
        {r.below_cost && (
          <div className="text-amber-600 dark:text-amber-400">{t("roi.belowCost")}</div>
        )}
      </div>
    );
  };

  // A line with no price override needs a lot total to derive its basis. When
  // the lot has neither, finalize will block; warn before the operator tries.
  const blankLineCount = lines.filter((l) => l.price_override_usd == null).length;
  const needsTotalForBlanks =
    lot != null && lot.total_cost_usd == null && blankLineCount > 0;

  // Language-aware display name (English when set + available, else regional).
  const lineLabel = (ln: LotLine) =>
    getCardDisplayName({ regional_name: ln.regionalName, english_name: ln.englishName }, language);

  // Sold/unsold status of a finalized line from its remaining FIFO copies.
  const lineSold = (ln: LotLine): { text: string; cls: string } | null => {
    if (ln.qty_remaining == null) return null;
    const sold = ln.quantity - ln.qty_remaining;
    if (ln.qty_remaining <= 0) return { text: t("trips.soldOut"), cls: "text-emerald-600 dark:text-emerald-400" };
    if (sold <= 0) return { text: t("trips.unsold"), cls: "text-muted-foreground" };
    return { text: t("trips.soldN", { n: sold }), cls: "text-amber-600 dark:text-amber-400" };
  };
  const canSell = (ln: LotLine) => !!lot?.lines_imported && ln.qty_remaining != null && ln.qty_remaining > 0;

  // Realized sale for a finalized line: what its sold copies sold for and the
  // real profit after their purchase cost and overhead share
  // (inventory_economics_v.profit_usd), and what its unsold copies carry
  // (on_hand_cost_usd: purchase cost plus overhead share). Copies sold in
  // Japan show their margin as sold in Japan instead, never as real
  // profit (japan-stock.ts); when those sales could not be read, the real
  // profit is a dash, never profit_usd with them in. Distinct from lineRoi
  // (theoretical mark-to-market on the UNSOLD copies).
  const lineEconomics = (ln: LotLine): InventoryEconomicsRow | null =>
    econByLine.get(roiLineKeyFromTable(ln.table, ln.line_id)) ?? null;
  const renderRealized = (ln: LotLine) => {
    const r = lineEconomics(ln);
    if (!r) return null;
    const sold = Number(r.qty_sold) > 0;
    const unsold = Number(r.qty_remaining) > 0 && Number(r.qty_sold) > 0;
    if (!sold) return null;
    const gross = Number(r.gross_usd);
    const split = japanKeys ? splitLine(r, japanKeys) : null;
    const japanQty = split?.japanQty ?? 0;
    const dollarSold = Number(r.qty_sold) - japanQty > 0;
    const profit = split ? split.dollarProfit : null;
    // Its share of gross; left out when some copies sold in Japan, whose
    // gross is not the dollar sales'.
    const marginPct = profit != null && japanQty === 0 && gross > 0 ? (profit / gross) * 100 : null;
    return (
      <div className="text-[11px] text-muted-foreground">
        {t("trips.soldFor")}: <span className="tabular-nums text-foreground">{formatUsd(gross)}</span>
        {dollarSold && (
          <>
            {" · "}
            <span title={profit == null ? t("figures.japanUnknown") : t("figures.realProfitHint")}>{t("figures.realProfit")}</span>{" "}
            {profit == null ? (
              <span className="tabular-nums" title={t("figures.japanUnknown")}>-</span>
            ) : (
              <span className={`tabular-nums ${profit >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                {profit >= 0 ? "+" : ""}{formatUsd(profit)}{marginPct != null ? ` (${marginPct.toFixed(0)}%)` : ""}
              </span>
            )}
          </>
        )}
        {split && japanQty > 0 && (
          <>
            {" · "}
            <span title={t("figures.japanStockHint")}>{t("figures.japanStock")}</span>{" "}
            <span className={`tabular-nums ${split.japanProfit >= 0 ? "text-sky-700 dark:text-sky-400" : "text-rose-600 dark:text-rose-400"}`}>
              {split.japanProfit >= 0 ? "+" : ""}{formatUsd(split.japanProfit)}
            </span>
          </>
        )}
        {unsold && (
          <>
            {" · "}
            <span title={t("figures.carriesHint")}>{t("figures.carries")} {formatUsd(Number(r.on_hand_cost_usd))}</span>
          </>
        )}
      </div>
    );
  };
  // What an unsold line's copies carry (purchase cost plus overhead share),
  // when it has an overhead share and none of it sold; a partly sold line
  // says so beside its real profit (renderRealized).
  const lineCarries = (ln: LotLine): number | null => {
    const econ = lineEconomics(ln);
    return econ && Number(econ.qty_remaining) > 0 && Number(econ.qty_sold) === 0 && Number(ln.overheadAllocUsd ?? 0) !== 0
      ? Number(econ.on_hand_cost_usd) : null;
  };
  // Purchase cost, then the overhead share, then (for a line with copies still
  // on hand and none sold) what those copies carry.
  const renderLineCost = (ln: LotLine) => {
    const overhead = Number(ln.overheadAllocUsd ?? 0);
    const carries = lineCarries(ln);
    return (
      <>
        <div title={t("figures.purchaseCostHint")}>
          {formatUsd(Number(ln.allocated_cost_usd))}
        </div>
        {ln.quantity > 1 && (
          <div className="text-xs text-muted-foreground">
            {formatUsd(Number(ln.allocated_cost_usd) / ln.quantity)} {t("trips.landedCostPerUnit")}
          </div>
        )}
        {overhead !== 0 && (
          <div className="text-xs text-muted-foreground" title={t("figures.overheadShareHint")}>
            {t("figures.overheadShare")} {formatUsd(overhead)}
            {ln.quantity > 1 && <> · {formatUsd(overhead / ln.quantity)} {t("trips.landedCostPerUnit")}</>}
          </div>
        )}
        {carries != null && (
          <div className="text-xs text-muted-foreground" title={t("figures.carriesHint")}>
            {t("figures.carries")} {formatUsd(carries)}
          </div>
        )}
      </>
    );
  };

  // Per-line cost override is stored in USD, but entered in the lot's buying
  // currency (e.g. JPY for a JP import lot), converted via the lot's FX rate.
  const lotCcy = lot?.orig_currency ?? "USD";
  const lotFx = lot?.fx_rate_used || 1;
  const toNative = (usd: number) => {
    const n = usd / lotFx;
    return lotCcy === "JPY" ? Math.round(n) : Math.round(n * 100) / 100;
  };
  // Keep 6 decimals so the native->USD->native round-trip is exact (the stored
  // column is NUMERIC(18,6)); finalize still rounds allocation to cents.
  const fromNative = (native: number) => Math.round(native * lotFx * 1e6) / 1e6;

  // Japanese shops price 税込 (tax included). On a tax-free purchase you pay the
  // 税抜 price, but the sticker is all you can read - so when this is on, a price
  // typed here is divided by 1.10 before it is stored, making the cost basis what
  // you actually paid. Applied per entry (never to an already-stored value), so
  // it cannot double-discount. Session-scoped and off by default.
  const JP_TAX_RATE = 0.10;
  const [taxFree, setTaxFree] = useState(false);
  const taxFreeAvailable = lotCcy === "JPY";
  const stripTax = (native: number) =>
    taxFree && taxFreeAvailable ? native / (1 + JP_TAX_RATE) : native;

  // Search the card CATALOG directly (not price summaries), so every card is
  // findable - cards you buy in Japan often have no price-summary row.
  interface SearchHit {
    kind: "single" | "sealed";
    item_id: number;
    regional_name: string;
    english_name: string | null;
    set_code: string;
    card_number: string | null;
    misc_info: string | null;
    edition?: string | null;
    foil_treatment?: string | null;
    image_url: string | null;
    sealed_condition?: string;
    variant_edition?: string;
    product_type?: string | null;
    // card_uid, or product_uid for sealed: what a pasted uid search matches.
    uid: string | null;
    mtg?: MtgLinePrinting | null;
  }
  const [searchResults, setSearchResults] = useState<SearchHit[]>([]);
  const dSearch = useDebouncedValue(search, 300);
  useEffect(() => {
    const s = dSearch.trim();
    if (!s) { setSearchResults([]); return; }
    const supabase = createClient();
    const ac = new AbortController();
    (async () => {
      // Shared smart semantics (lib/card-search): a pasted uid (full or 8-hex
      // prefix) or exact platform external id lands the item; otherwise
      // whitespace tokens AND together, each against any identity column -
      // "blastoise 009" finds the one printing instead of nothing.
      let hits: SearchHit[] = [];
      if (searchGame === "pokemon") {
        const extIds = await externalIdMatches(supabase, "pokemon_external_identifiers", "card_id", s);
        let q = supabase.from("pokemon_card_definitions")
          .select(`card_id, card_uid, regional_name, english_name, set_code, card_number, ${POKEMON_VARIANT_COLS}, image_url`);
        for (const f of smartSearchFilters(
          s,
          ["regional_name", "english_name", "set_code", "card_number", "misc_info"],
          "card_uid", "card_id", extIds, pokemonVariantSearchFilters,
        )) q = q.or(f);
        const { data } = await q.limit(25).abortSignal(ac.signal);
        hits = ((data as Array<Omit<SearchHit, "kind" | "item_id" | "uid"> & { card_id: number; card_uid: string | null }>) ?? [])
          .map(({ card_id, card_uid, ...row }) => ({ ...row, kind: "single", item_id: card_id, uid: card_uid }));
      } else if (searchGame === "mtg") {
        const extIds = await externalIdMatches(supabase, "mtg_external_identifiers", "card_id", s);
        let q = supabase.from("mtg_card_definitions_v")
          .select(`card_id, card_uid, regional_name, set_code, card_number, image_url, ${MTG_LOT_PRINTING_COLS}`);
        for (const f of smartSearchFilters(
          s,
          ["regional_name", "local_name", "set_code", "card_number", "misc_info"],
          "card_uid", "card_id", extIds,
        )) q = q.or(f);
        const { data } = await q.limit(25).abortSignal(ac.signal);
        hits = ((data as Array<{ card_id: number; card_uid: string | null; regional_name: string; set_code: string; card_number: string | null; image_url: string | null; misc_info: string | null } & Partial<MtgLinePrinting>>) ?? [])
          .map((row) => ({
            kind: "single",
            item_id: row.card_id,
            regional_name: row.regional_name,
            english_name: null,
            set_code: row.set_code,
            card_number: row.card_number,
            // MTG has no typed variant axes; misc_info is its label.
            misc_info: row.misc_info,
            image_url: row.image_url,
            uid: row.card_uid,
            mtg: mtgLinePrinting(row),
          }));
      } else {
        const extIds = await externalIdMatches(supabase, "pokemon_sealed_external_identifiers", "product_id", s);
        let q = supabase.from("pokemon_sealed_products")
          .select("product_id, product_uid, name, english_name, set_code, misc_info, sealed_condition, variant_edition, product_type, image_url");
        for (const f of smartSearchFilters(
          s,
          ["name", "english_name", "set_code", "misc_info"],
          "product_uid", "product_id", extIds,
        )) q = q.or(f);
        const { data } = await q.limit(25).abortSignal(ac.signal);
        hits = ((data as Array<{
          product_id: number;
          product_uid: string | null;
          name: string;
          english_name: string | null;
          set_code: string;
          misc_info: string | null;
          sealed_condition: string;
          variant_edition: string;
          product_type: string | null;
          image_url: string | null;
        }>) ?? []).map(({ product_id, product_uid, name, ...row }) => ({
          ...row,
          kind: "sealed",
          item_id: product_id,
          regional_name: name,
          card_number: null,
          uid: product_uid,
        }));
      }
      // A superseded run (the term changed under us) must not clobber the newer
      // results: its main query returns null once aborted, which would set an
      // empty list over the current match - the "type the full number, match
      // flashes then vanishes" bug. externalIdMatches also isn't abortable, so
      // guard on the signal here rather than trusting the query to have thrown.
      if (ac.signal.aborted) return;
      setSearchResults(hits);
    })().catch(() => { /* aborted / superseded */ });
    return () => ac.abort();
  }, [dSearch, searchGame]);

  function openCreate() {
    setDialogLot(null);
    setMovedLotId(null);
    setLotDialogOpen(true);
  }
  function openEditLot(l: Lot) {
    setDialogLot(l);
    setMovedLotId(null);
    setLotDialogOpen(true);
  }

  // The dialog's write has succeeded. Point at the saved lot first and
  // refresh last, so a refresh that fails (and is reported in the dialog as a
  // refresh failure) never loses where the lot went.
  async function lotSaved(lotId: number, arrival: Arrival) {
    const created = dialogLot === null;
    // A trip page lists its own trip's lots only; a lot whose trip is now
    // another, or none, lives on the Lots page.
    const onThisTrip = single || arrivalColumns(arrival).trip_id === tripId;
    if (!onThisTrip) {
      setMovedLotId(lotId);
      if (selectedLot === lotId) setSelectedLot(null);
    } else if (created) {
      setSelectedLot(lotId);
    }
    onLotsChanged?.();
    if (created) await refreshOpenLots();
    await fetchLots();
  }

  async function addLine(hit: SearchHit) {
    setCurrentLotError(null);
    if (!selectedLot) return;
    const supabase = createClient();
    const { error } = hit.kind === "sealed"
      ? await trackLotWrite(supabase.from(SEALED_TABLE).insert(sealedLotLineInsert({
        lotId: selectedLot,
        productId: hit.item_id,
        productType: hit.product_type,
        sealedCondition: hit.sealed_condition ?? "standard",
        variantEdition: hit.variant_edition ?? "standard",
        quantity: 1,
        // Unsorted bulk has no market price and never will, so finalization
        // refuses it outright beside any other line (migrations 000527/000528)
        // rather than silently allocating it $0 or, by quantity weight, the
        // whole lot. Seed a nominal per-card value so a bulk line is never the
        // unvalued one; it is editable in the Market column.
        //
        // market_value_usd rather than price_override_usd deliberately: a
        // weight never has to reconcile to the lot total, so this works for a
        // bulk-only lot (bulk absorbs the exact total) as well as a mixed one.
        // A pin would fail a bulk-only lot whenever qty x rate missed the
        // total, e.g. 2000 x $0.10 = $200.00 against a $204.00 lot.
      })))
      : !defaultCondition || searchGame === "pokemon_sealed"
        ? { error: new Error("A card condition is required") }
        : await trackLotWrite(supabase.from(LINE_TABLE[searchGame]).insert({
          lot_id: selectedLot,
          card_id: hit.item_id,
          condition_id: defaultCondition,
          psa_grade: Math.max(0, Math.min(10, Math.floor(Number(searchGrade) || 0))),
          quantity: 1,
        }));
    if (error) {
      setCurrentLotError(error.message);
      return;
    }
    await reloadLot(selectedLot);
    bumpOwnedInventory();
  }

  async function updateLine(line: LotLine, patch: Partial<Pick<LotLine, "quantity" | "condition_id" | "psa_grade" | "sealed_condition" | "variant_edition" | "price_override_usd" | "market_value_usd">>) {
    setCurrentLotError(null);
    const supabase = createClient();
    const { error } = await trackLotWrite(supabase.from(line.table).update(patch).eq("line_id", line.line_id));
    if (error) setCurrentLotError(error.message);
    if (selectedLot) await reloadLot(selectedLot);
    bumpOwnedInventory();
  }

  async function removeLine(line: LotLine) {
    setCurrentLotError(null);
    const supabase = createClient();
    const { error } = await trackLotWrite(supabase.from(line.table).delete().eq("line_id", line.line_id));
    if (error) reportDeleteError(error, "line");
    if (selectedLot) await reloadLot(selectedLot);
    bumpOwnedInventory();
  }

  async function addCost() {
    setCurrentLotError(null);
    if (!selectedLot || !lot) return;
    const rawAmount = Math.abs(Number(costAmount) || 0);
    const amountOrig =
      costCategory === "discount_refund" ? -rawAmount : rawAmount;
    if (
      !rawAmount
      || !costCurrency.trim()
      || !(Number(costFx) > 0)
      || (costCategory === "custom" && !costCustomType.trim())
    ) return;
    const supabase = createClient();
    const { error } = await trackLotWrite(supabase.from("acquisition_costs").insert({
      lot_id: selectedLot,
      category: costCategory,
      custom_type: costCategory === "custom" ? costCustomType.trim() : null,
      amount_orig: amountOrig,
      orig_currency: costCurrency.trim().toUpperCase(),
      fx_rate_used: Number(costFx),
      note: costNote.trim() || null,
    }));
    if (error) {
      setCurrentLotError(error.message);
      return;
    }
    if (isCurrentSelection()) {
      setCostAmount("");
      setCostCustomType("");
      setCostNote("");
    }
    await loadCosts(selectedLot);
  }

  async function updateCost(
    cost: AcquisitionCost,
    patch: Partial<Pick<
      AcquisitionCost,
      "category" | "custom_type" | "amount_orig" | "orig_currency"
      | "fx_rate_used" | "note"
    >>,
  ) {
    setCurrentLotError(null);
    if (!selectedLot) return;
    const supabase = createClient();
    const { error } = await trackLotWrite(supabase
      .from("acquisition_costs")
      .update(patch)
      .eq("cost_id", cost.cost_id));
    if (error) {
      setCurrentLotError(error.message);
      await loadCosts(selectedLot);
      return;
    }
    await loadCosts(selectedLot);
  }

  async function removeCost(costId: number) {
    setCurrentLotError(null);
    if (!selectedLot) return;
    const supabase = createClient();
    const { error } = await trackLotWrite(supabase
      .from("acquisition_costs")
      .delete()
      .eq("cost_id", costId));
    if (error) {
      setCurrentLotError(error.message);
      return;
    }
    await loadCosts(selectedLot);
  }

  async function finalize() {
    setCurrentLotError(null);
    if (!selectedLot) return;
    // A field still being edited saves on blur. Blur it here in case the tap
    // did not, so its save is in flight, then let every pending write land
    // before finalize reads the lot. A write that failed left the lot unlike
    // the screen, so stop rather than finalize what the operator did not see.
    const active = document.activeElement;
    if (active instanceof HTMLInputElement || active instanceof HTMLSelectElement || active instanceof HTMLTextAreaElement) {
      active.blur();
    }
    const failedWrite = (await Promise.allSettled([...pendingLotWrites.current]))
      .map((r) => (r.status === "rejected" ? r.reason : (r.value as { error?: unknown } | null)?.error))
      .find((e) => e != null);
    if (failedWrite != null) {
      setCurrentLotError(t("trips.finalizeSaveFailed", { error: formatMutationError(failedWrite) }));
      return;
    }
    const supabase = createClient();
    const isNet = (m?: string) => !!m && /networkerror|failed to fetch|load failed/i.test(m);
    let { error } = await supabase.rpc("finalize_acquisition_lot", { p_lot_id: selectedLot });
    if (error && isNet(error.message)) {
      // Transient network failure - finalize is safe to re-run (it errors
      // harmlessly if the first attempt actually committed).
      ({ error } = await supabase.rpc("finalize_acquisition_lot", { p_lot_id: selectedLot }));
      if (error && /already finalized/i.test(error.message)) error = null;
    }
    if (error) {
      // The server blocks a blank-line lot with no total; show the friendly,
      // translated guidance instead of the raw SQL exception.
      setCurrentLotError(/have no price and the lot has no total/.test(error.message)
        ? t("trips.finalizeNeedsPrices", { count: blankLineCount })
        : error.message);
      return;
    }
    await fetchLots();
    onLotsChanged?.();
    await reloadLot(selectedLot);
    bumpOwnedInventory();
  }

  async function unfinalize() {
    setCurrentLotError(null);
    if (!selectedLot) return;
    const supabase = createClient();
    const { error } = await supabase.rpc("unfinalize_acquisition_lot", { p_lot_id: selectedLot });
    if (error) { setCurrentLotError(error.message); return; } // e.g. "void those sales first"
    await fetchLots();
    onLotsChanged?.();
    await reloadLot(selectedLot);
    bumpOwnedInventory();
  }

  async function deleteLot(lotId: number) {
    setCurrentLotError(null);
    // Close the confirm dialog before the async work: deleting clears the
    // selection, which unmounts this panel (and the dialog) - closing first
    // lets base-ui release the pointer-events lock so the page stays clickable.
    setDelLotOpen(false);
    const supabase = createClient();
    // Lot lines cascade on delete; the DB blocks deletion of a lot whose lines
    // have already been sold (sale layers reference them) or that a shipment
    // carries (backend 000723), surfaced here.
    const { error } = await supabase.from("acquisition_lots").delete().eq("lot_id", lotId);
    if (error) { reportDeleteError(error, "lot"); return; }
    if (isCurrentSelection()) setSelectedLot(null);
    await fetchLots();
    onLotsChanged?.();
    await refreshOpenLots();
    bumpOwnedInventory();
  }

  // How the lot's stock gets home (backend 000723).
  const arrivalText = (l: Lot) => {
    const { key, params } = arrivalLabel(arrivalOf(l), {
      trip: (id) => trips.find((tr) => tr.trip_id === id)?.name ?? `#${id}`,
      place: (id) => placeName(places, id) ?? `#${id}`,
    });
    return t(key, params);
  };

  return (
    <div className="min-w-0 space-y-4">
      {!single && (
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">{t((tripLeg === "export" ? "trips.exportLots" : "trips.importLots") as TranslationKey)}</h2>
          <Button size="sm" onClick={openCreate}>
            <Plus className="size-4 mr-1" />{t("trips.newLot")}
          </Button>
        </div>
      )}

      {movedLotId != null && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
          <span>{t("arrival.movedOffTrip", { id: movedLotId })}</span>
          {nav && (
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => nav.openLot(movedLotId)}>
              {t("lots.openLot", { id: movedLotId })}
            </Button>
          )}
        </div>
      )}

      {/* Sale cart: cards added from any lot in this leg, pinned to their lines. */}
      {cart.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-accent/40 px-3 py-2 text-sm">
          <DollarSign className="size-4 shrink-0" />
          <span className="font-medium">{t("trips.saleCartCount", { n: cart.length })}</span>
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => setCart([])}>{t("trips.clear")}</Button>
            <Button size="sm" onClick={openSaleLot}>{t("trips.recordSale")}</Button>
          </div>
        </div>
      )}

      {/* Leg level: every lot on this leg of the trip, opened or not. */}
      {!single && <TheoreticalRoiSummary summary={legRoi} label={t(tripLeg === "import" ? "roi.legImport" : "roi.legExport")} />}

      {!single && <div className="flex flex-wrap gap-2">
        {lots.map((l) => (
          <button
            key={l.lot_id}
            onClick={() => setSelectedLot(l.lot_id)}
            className={`min-h-11 rounded-md border px-3 py-2 text-left text-sm ${selectedLot === l.lot_id ? "border-primary bg-accent" : "hover:bg-accent/50"}`}
          >
            <div className="font-medium">{l.shop_label || formatDate(l.acquired_at, language)}</div>
            <div className="text-xs text-muted-foreground">
              {l.total_cost_usd == null
                ? t("trips.lotTotalFromItems")
                : `${l.orig_currency} ${l.total_cost_orig} → ${formatUsd(Number(l.total_cost_usd))}`}
              {l.lines_imported ? ` · ${t("trips.finalized")}` : ""}
            </div>
          </button>
        ))}
        {lots.length === 0 && <p className="text-sm text-muted-foreground">{t("trips.noLots")}</p>}
      </div>}

      {single && singleMissing && singleLotId != null && (
        <p className="text-sm text-muted-foreground">{t("lots.notFound", { id: singleLotId })}</p>
      )}

      {!single && lots.length > 0 && !lot && (
        <p className="text-sm text-muted-foreground">{t("trips.selectLotHint")}</p>
      )}

      {lot && (
        <div className="space-y-3 rounded-md border p-3" aria-busy={lotLoading}>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="font-medium">{lot.shop_label || formatDate(lot.acquired_at, language)}</div>
              <div className="text-xs text-muted-foreground" data-testid="lot-arrival">
                {t("lots.lotNumber", { id: lot.lot_id })} · {arrivalText(lot)}
              </div>
              {!lot.lines_imported && lot.origin_place_id != null && (
                <div className="text-xs text-amber-600 dark:text-amber-400">{t("location.finalizeBeforeShipping")}</div>
              )}
              <div className="text-xs text-muted-foreground">
                {t("trips.directPurchase")}{" "}
                {lot.total_cost_usd == null
                  ? t("trips.lotTotalFromItems")
                  : formatUsd(Number(lot.total_cost_usd))}
                {" · "}
                {t("trips.acquisitionCosts")} {formatUsd(acquisitionCostUsd)}
                {" · "}
                <span title={t("figures.purchaseCostHint")}>{t("figures.purchaseCost")} {formatUsd(landedLotUsd)}</span>
                {landedPerUnitUsd != null && (
                  <>
                    {" · "}
                    {formatUsd(landedPerUnitUsd)} {t("trips.landedCostPerUnit")}
                  </>
                )}
                {lotOverheadUsd !== 0 && (
                  <>
                    {" · "}
                    <span title={t("figures.overheadShareHint")}>{t("figures.overheadShare")} {formatUsd(lotOverheadUsd)}</span>
                  </>
                )}
              </div>
              {/* Lot level: what this lot's UNSOLD stock could return today. */}
              {lotRoi && <div className="mt-1"><TheoreticalRoiSummary summary={lotRoi} compact /></div>}
            </div>
            <div className="flex flex-wrap gap-2">
              {lot.lines_imported ? (
                <Button variant="outline" size="sm" onClick={unfinalize}>
                  <RotateCcw className="size-4 mr-1" />{t("trips.undoFinalize")}
                </Button>
              ) : (
                <>
                  <Button variant="outline" size="sm" onClick={() => setCsvOpen(true)}>
                    <Upload className="size-4 mr-1" />{t("trips.importCsv")}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => openEditLot(lot)}>
                    <Pencil className="size-4 mr-1" />{t("trips.editLot")}
                  </Button>
                </>
              )}
              <AlertDialog open={delLotOpen} onOpenChange={setDelLotOpen}>
                <AlertDialogTrigger render={<Button variant="outline" size="sm" aria-label={t("trips.deleteLot")} />}>
                  <Trash2 className="size-4" />
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t("trips.deleteLot")}</AlertDialogTitle>
                    <AlertDialogDescription>{t("trips.deleteLotConfirm")}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t("trips.cancel")}</AlertDialogCancel>
                    <AlertDialogAction onClick={() => deleteLot(lot.lot_id)}>{t("trips.deleteLot")}</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>

          <LotLocationStrip key={lot.lot_id} lotId={lot.lot_id} version={lineReads} />

          {lotLoading && <p role="status" className="text-xs text-muted-foreground">{t("common.loading")}</p>}
          {loadError && <div role="alert" className="flex items-center gap-2 text-xs text-destructive">
            <span>{loadError}</span>
            <Button variant="outline" size="sm" onClick={() => reloadLot(lot.lot_id)}>{t("common.retry")}</Button>
          </div>}
          {lotError && <p role="alert" className="text-xs text-destructive">{lotError}</p>}
          {lotError && lotErrorShipment != null && nav && (
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => nav.openShipment(lotErrorShipment)}>
              <Truck className="mr-1 size-4" />{t("shipments.openShipment", { id: lotErrorShipment })}
            </Button>
          )}

          <LotReceipts lotId={lot.lot_id} />

          <div className="space-y-2 rounded-md border p-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <Label className="text-sm font-semibold">
                  {t("trips.acquisitionCosts")}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {t("trips.acquisitionCostsHelp")}
                </p>
              </div>
              <span className="text-sm tabular-nums">
                {formatUsd(acquisitionCostUsd)}
              </span>
            </div>

            <div className="space-y-1">
              {costs.map((cost) => (
                <div
                  key={cost.cost_id}
                  className="grid grid-cols-[minmax(0,1fr)_4.5rem_5.5rem_2.75rem] items-center gap-1 rounded-md bg-muted/40 p-1.5 text-xs sm:grid-cols-[minmax(0,1fr)_5.5rem_4.5rem_5.5rem_2.5rem]"
                >
                  <div className="col-span-4 min-w-0 sm:col-span-1">
                    <div className="truncate font-medium">
                      {cost.category === "custom"
                        ? cost.custom_type
                        : t(`trips.costCategory.${cost.category}` as TranslationKey)}
                    </div>
                    {lot.lines_imported ? (
                      cost.note && (
                        <div className="truncate text-muted-foreground">
                          {cost.note}
                        </div>
                      )
                    ) : (
                      <Input
                        defaultValue={cost.note ?? ""}
                        aria-label={t("trips.costNote")}
                        placeholder={t("trips.costNote")}
                        className="mt-1 min-h-11 text-xs sm:min-h-8"
                        onBlur={(event) => updateCost(cost, {
                          note: event.target.value.trim() || null,
                        })}
                      />
                    )}
                  </div>
                  {lot.lines_imported ? (
                    <span className="text-right tabular-nums">
                      {Number(cost.amount_orig).toFixed(2)}
                    </span>
                  ) : (
                    <Input
                      type="number"
                      step="0.01"
                      defaultValue={Math.abs(Number(cost.amount_orig))}
                      aria-label={t("trips.costAmount")}
                      className="min-h-11 text-right text-xs sm:min-h-8"
                      onBlur={(event) => {
                        const amount = Math.abs(Number(event.target.value) || 0);
                        void updateCost(cost, {
                          amount_orig:
                            cost.category === "discount_refund"
                              ? -amount
                              : amount,
                        });
                      }}
                    />
                  )}
                  {lot.lines_imported ? (
                    <span>{cost.orig_currency}</span>
                  ) : (
                    <Input
                      defaultValue={cost.orig_currency}
                      aria-label={t("trips.lotCurrency")}
                      className="min-h-11 px-1 text-xs uppercase sm:min-h-8"
                      onBlur={(event) => updateCost(cost, {
                        orig_currency: event.target.value.trim().toUpperCase(),
                      })}
                    />
                  )}
                  <span className="text-right tabular-nums">
                    {formatUsd(Number(cost.amount_usd))}
                  </span>
                  {!lot.lines_imported && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-11 sm:size-7"
                      onClick={() => removeCost(cost.cost_id)}
                      aria-label={t("trips.removeLine")}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </div>
              ))}
              {costs.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  {t("trips.noAcquisitionCosts")}
                </p>
              )}
            </div>

            {!lot.lines_imported && (
              <div className="grid gap-2 border-t pt-2 sm:grid-cols-6">
                <select
                  value={costCategory}
                  onChange={(event) =>
                    setCostCategory(
                      event.target.value as AcquisitionCostCategory,
                    )
                  }
                  aria-label={t("trips.costCategory")}
                  className="min-h-11 rounded-md border bg-background px-2 text-sm sm:col-span-2 sm:min-h-9"
                >
                  {ACQUISITION_COST_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {t(`trips.costCategory.${category}` as TranslationKey)}
                    </option>
                  ))}
                </select>
                {costCategory === "custom" && (
                  <Input
                    value={costCustomType}
                    onChange={(event) => setCostCustomType(event.target.value)}
                    placeholder={t("trips.costCustomType")}
                    className="min-h-11 sm:min-h-9"
                  />
                )}
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={costAmount}
                  onChange={(event) => setCostAmount(event.target.value)}
                  placeholder={t("trips.costAmount")}
                  className="min-h-11 sm:min-h-9"
                />
                <Input
                  value={costCurrency}
                  onChange={(event) => setCostCurrency(event.target.value)}
                  placeholder={t("trips.lotCurrency")}
                  className="min-h-11 uppercase sm:min-h-9"
                />
                <Input
                  type="number"
                  step="0.000001"
                  min="0"
                  value={costFx}
                  onChange={(event) => setCostFx(event.target.value)}
                  placeholder={t("trips.fxRate")}
                  className="min-h-11 sm:min-h-9"
                />
                <Input
                  value={costNote}
                  onChange={(event) => setCostNote(event.target.value)}
                  placeholder={t("trips.costNote")}
                  className="min-h-11 sm:min-h-9"
                />
                <Button
                  variant="outline"
                  className="min-h-11 sm:min-h-9"
                  onClick={addCost}
                  disabled={
                    !costAmount
                    || !costCurrency
                    || !(Number(costFx) > 0)
                    || (
                      costCategory === "custom"
                      && !costCustomType.trim()
                    )
                  }
                >
                  <Plus className="mr-1 size-4" />
                  {t("trips.addCost")}
                </Button>
                <p className="text-xs text-muted-foreground sm:col-span-6">
                  {t("trips.costUsdPreview", {
                    usd: formatUsd(
                      (costCategory === "discount_refund" ? -1 : 1)
                      * (Number(costAmount) || 0)
                      * (Number(costFx) || 0),
                    ),
                  })}
                </p>
              </div>
            )}
          </div>

          {!lot.lines_imported ? (
            <div className="space-y-2 rounded-md bg-muted/40 p-3">
              <Label className="text-sm font-semibold">{t("trips.addCardsHeading")}</Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <select
                  value={searchGame}
                  onChange={(e) => setSearchGame(e.target.value as LotItemCatalog)}
                  aria-label={t("trips.itemType")}
                  className="min-h-11 rounded-md border bg-background px-2 text-sm sm:min-h-9"
                >
                  <option value="pokemon">Pokémon</option>
                  <option value="mtg">MTG</option>
                  <option value="pokemon_sealed">{t("game.pokemon_sealed")}</option>
                </select>
                <Input
                  placeholder={t("trips.searchCards")}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="min-h-11 flex-1 sm:min-h-8"
                />
                {searchGame !== "pokemon_sealed" && <div className="flex min-h-11 items-center gap-2 sm:min-h-9">
                  <Label className="text-xs text-muted-foreground">{t("trips.psaGrade")}</Label>
                  <Input type="number" min={0} max={10} value={searchGrade}
                    onChange={(e) => setSearchGrade(e.target.value)} className="min-h-11 w-20 sm:min-h-9 sm:w-14"
                    title={t("trips.psaGradeHint")} />
                </div>}
              </div>
              {searchGame !== "pokemon_sealed" && Number(searchGrade) > 0 && (
                <p className="text-xs text-muted-foreground">{t("trips.addingAsGrade", { grade: searchGrade })}</p>
              )}
              {!search && <p className="text-xs text-muted-foreground">{t("trips.searchHint")}</p>}
              {search && searchResults.length === 0 && (
                <p className="text-xs text-muted-foreground">{t("trips.noResults")}</p>
              )}
              {search && searchResults.length > 0 && (
                <div className="max-h-56 overflow-auto rounded-md border bg-background">
                  {searchResults.map((r) => (
                    <button
                      key={`${r.kind}-${r.item_id}`}
                      onClick={() => addLine(r)}
                      className="flex min-h-11 w-full items-center gap-2 px-2 py-1.5 text-left text-sm hover:bg-accent"
                    >
                      {r.image_url ? (
                        <img
                          src={r.image_url}
                          alt=""
                          loading="lazy"
                          className="h-10 w-8 shrink-0 rounded-sm object-contain"
                        />
                      ) : (
                        <span className="flex h-10 w-8 shrink-0 items-center justify-center rounded-sm bg-muted">
                          <ImageOff className="size-3.5 text-muted-foreground" />
                        </span>
                      )}
                      {/* Rows sharing a name, set and number (an MTG printing's
                          EN, JP and foil copies) differ only in the badges, the
                          variant and the uid, so those get the second line to
                          themselves and only the shared set and number may
                          truncate. The uid is plain text, not a UidChip,
                          because a button cannot nest in this one. */}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">
                          {getCardDisplayName({ regional_name: r.regional_name, english_name: r.english_name }, language)}
                        </span>
                        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                          {r.mtg && <MtgPrintingBadges card={r.mtg} />}
                          <span className="truncate">
                            {r.kind === "sealed"
                              ? [r.set_code, r.product_type, `${r.sealed_condition}/${r.variant_edition}`].filter(Boolean).join(" · ")
                              : cardMeta(r.set_code, r.card_number, r)}
                          </span>
                          {r.uid && (
                            <span className="shrink-0 font-mono" data-testid="lot-search-uid">{r.uid.slice(0, 8)}</span>
                          )}
                        </span>
                      </span>
                      <Plus className="size-4 shrink-0" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("trips.lotFinalizedNote")}</p>
          )}

          <div className="flex items-center justify-between">
            <Label className="text-sm font-semibold">{t("trips.lotLines")}</Label>
            <Tabs value={viewMode} onValueChange={(v) => setViewMode(String(v) as "list" | "grid")}>
              <TabsList>
                <TabsTrigger value="list">{t("cardBrowser.list")}</TabsTrigger>
                <TabsTrigger value="grid">{t("cardBrowser.grid")}</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          {/* Tax-free entry: type the 税込 sticker price, store the 税抜 cost. */}
          {taxFreeAvailable && !lot.lines_imported && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={taxFree ? "default" : "outline"}
                size="sm"
                className="min-h-11 sm:min-h-8"
                onClick={() => setTaxFree((v) => !v)}
              >
                {t("trips.taxFree")}
              </Button>
              <span className="text-xs text-muted-foreground">
                {taxFree ? t("trips.taxFreeOn") : t("trips.taxFreeHint")}
              </span>
            </div>
          )}

          {viewMode === "grid" ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {lines.map((ln) => (
                <Card key={`${ln.table}-${ln.line_id}`} size="sm" className="gap-0 overflow-hidden !py-0">
                  {ln.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={ln.imageUrl} alt={lineLabel(ln)} loading="lazy" className="aspect-[5/7] w-full object-cover" />
                  ) : (
                    <div className="flex aspect-[5/7] w-full items-center justify-center bg-muted">
                      <ImageOff className="size-8 text-muted-foreground" />
                    </div>
                  )}
                  <CardContent className="space-y-1 p-2">
                    <div className="truncate text-xs font-medium">{lineLabel(ln)}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {ln.kind === "sealed" ? `${ln.setCode} · ${ln.sealedLabel}` : `${cardMeta(ln.setCode, ln.cardNumber, ln.variantLabel)} · ${lotLineGradeLabel(ln.psa_grade ?? 0)}`}
                    </div>
                    <LotLineIdentity line={ln} />
                    <div className="flex items-center justify-between gap-1 text-xs">
                      <span>×{ln.quantity}</span>
                      <span className="text-right font-medium">
                        {lot.lines_imported
                          ? <span title={t("figures.purchaseCostHint")}>{`${t("figures.purchaseCost")} ${formatUsd(Number(ln.allocated_cost_usd))}`}</span>
                          : (ln.price_override_usd != null
                              ? `${toNative(ln.price_override_usd)} ${lotCcy}`
                              : "-")}
                      </span>
                    </div>
                    {lot.lines_imported && (
                      <div className="text-right text-[11px] tabular-nums text-muted-foreground">
                        {formatUsd(Number(ln.direct_purchase_cost_usd))}
                        {" + "}
                        {formatUsd(Number(ln.acquisition_cost_alloc_usd))}
                      </div>
                    )}
                    {lot.lines_imported && Number(ln.overheadAllocUsd ?? 0) !== 0 && (
                      <div className="text-right text-[11px] tabular-nums text-muted-foreground" title={t("figures.overheadShareHint")}>
                        {t("figures.overheadShare")} {formatUsd(Number(ln.overheadAllocUsd))}
                      </div>
                    )}
                    {lot.lines_imported && lineCarries(ln) != null && (
                      <div className="text-right text-[11px] tabular-nums text-muted-foreground" title={t("figures.carriesHint")}>
                        {t("figures.carries")} {formatUsd(lineCarries(ln)!)}
                      </div>
                    )}
                    {lot.lines_imported && lineSold(ln) && (
                      <div className={`text-[11px] ${lineSold(ln)!.cls}`}>{lineSold(ln)!.text}</div>
                    )}
                    {lot.lines_imported && renderRealized(ln)}
                    {/* Card level, mobile: one line, value then return. */}
                    {lot.lines_imported && lineRoi(ln)?.priced && (
                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        <span className="text-muted-foreground">{t("roi.theoretical")}</span>
                        <span className="tabular-nums">
                          {formatUsd(Number(lineRoi(ln)!.exit_net_usd))}{" "}
                          <span className={roiToneClass(lineRoi(ln)!.theoretical_roi_pct)}>
                            {formatRoiPct(lineRoi(ln)!.theoretical_roi_pct)}
                          </span>
                        </span>
                      </div>
                    )}
                    {!lot.lines_imported ? (
                      <Button variant="ghost" size="sm" className="min-h-11 w-full sm:min-h-7" onClick={() => removeLine(ln)}>
                        <Trash2 className="size-3" />
                      </Button>
                    ) : canSell(ln) ? (
                      <Button variant={inCart(ln) ? "secondary" : "outline"} size="sm" className="min-h-11 w-full sm:min-h-7" onClick={() => (inCart(ln) ? removeFromCart(ln) : addToCart(ln))}>
                        <DollarSign className="size-3 mr-1" />{inCart(ln) ? t("trips.inCart") : t("trips.addToSale")}
                      </Button>
                    ) : null}
                  </CardContent>
                </Card>
              ))}
              {lines.length === 0 && <p className="col-span-full text-sm text-muted-foreground">{t("trips.empty")}</p>}
            </div>
          ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("trips.lotLines")}</TableHead>
                <TableHead className="w-20">{t("trips.qty")}</TableHead>
                <TableHead className="w-32">{t("trips.condition")}</TableHead>
                <TableHead className="w-24">{t("trips.psaGrade")}</TableHead>
                <TableHead className="w-32">{t("trips.overrideCcy", { ccy: lotCcy })}</TableHead>
                <TableHead className="w-28">{t("trips.marketValueUsd")}</TableHead>
                {lot.lines_imported && (
                  <>
                    <TableHead className="w-28">{t("trips.directPurchase")}</TableHead>
                    <TableHead className="w-28">{t("trips.acquisitionCosts")}</TableHead>
                    <TableHead className="w-28" title={t("figures.purchaseCostHint")}>{t("figures.purchaseCost")}</TableHead>
                    <TableHead className="w-32">{t("roi.theoretical")}</TableHead>
                  </>
                )}
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((ln) => (
                <TableRow key={`${ln.table}-${ln.line_id}`}>
                  <TableCell className="max-w-[280px]">
                    <div className="truncate">{lineLabel(ln)} <span className="text-muted-foreground">· {ln.kind === "sealed" ? `${ln.setCode} · ${ln.sealedLabel}` : cardMeta(ln.setCode, ln.cardNumber, ln.variantLabel)}</span></div>
                    <LotLineIdentity line={ln} />
                    {lot.lines_imported && (
                      <ConsignmentControl game={gameForLine(ln)} lineId={ln.line_id} qtyRemaining={ln.qty_remaining} />
                    )}
                  </TableCell>
                  <TableCell>
                    {lot.lines_imported ? (
                      <div>
                        <div>{ln.quantity}</div>
                        {lineSold(ln) && <div className={`text-[11px] ${lineSold(ln)!.cls}`}>{lineSold(ln)!.text}</div>}
                        {renderRealized(ln)}
                      </div>
                    ) : (
                      <Input type="number" defaultValue={ln.quantity} className="min-h-11 w-16 sm:min-h-8"
                        onBlur={(e) => updateLine(ln, { quantity: Number(e.target.value) })} />
                    )}
                  </TableCell>
                  <TableCell>
                    {ln.kind === "sealed"
                      ? lot.lines_imported
                        ? <span className="text-xs text-muted-foreground">{ln.sealedLabel}</span>
                        : (
                          <div className="flex flex-col gap-1">
                            <select
                              value={ln.sealed_condition}
                              aria-label={t("sealedBrowser.conditionPrefix")}
                              className="min-h-11 rounded-md border bg-background px-1 text-sm sm:min-h-8"
                              onChange={(e) => updateLine(ln, { sealed_condition: e.target.value })}
                            >
                              <option value="standard">{t("sealedBrowser.conditionStandard")}</option>
                              <option value="shrink">{t("sealedBrowser.conditionShrink")}</option>
                              <option value="no_shrink">{t("sealedBrowser.conditionNoShrink")}</option>
                            </select>
                            <select
                              value={ln.variant_edition}
                              aria-label={t("sealedBrowser.editionPrefix")}
                              className="min-h-11 rounded-md border bg-background px-1 text-sm sm:min-h-8"
                              onChange={(e) => updateLine(ln, { variant_edition: e.target.value })}
                            >
                              <option value="standard">{t("sealedBrowser.editionStandard")}</option>
                              <option value="1ed">{t("sealedBrowser.edition1ed")}</option>
                              <option value="unlimited">{t("sealedBrowser.editionUnlimited")}</option>
                            </select>
                          </div>
                        )
                      : lot.lines_imported
                        ? (conditions.find((c) => c.condition_id === ln.condition_id)?.code ?? ln.condition_id)
                        : (
                          <select value={ln.condition_id} className="min-h-11 rounded-md border bg-background px-1 text-sm sm:min-h-8"
                            onChange={(e) => updateLine(ln, { condition_id: Number(e.target.value) })}>
                            {conditions.map((c) => <option key={c.condition_id} value={c.condition_id}>{c.code}</option>)}
                          </select>
                        )}
                  </TableCell>
                  <TableCell>
                    {ln.kind === "sealed"
                      ? "-"
                      : lot.lines_imported
                        ? lotLineGradeLabel(ln.psa_grade ?? 0)
                        : (
                          <Input
                            type="number"
                            min={0}
                            max={10}
                            value={ln.psa_grade ?? 0}
                            className="min-h-11 w-16 sm:min-h-8"
                            aria-label={t("trips.psaGrade")}
                            onChange={(e) => {
                              const grade = Math.max(0, Math.min(10, Math.floor(Number(e.target.value) || 0)));
                              setLines((current) => current.map((item) =>
                                item.table === ln.table && item.line_id === ln.line_id
                                  ? { ...item, psa_grade: grade }
                                  : item
                              ));
                            }}
                            onBlur={(e) => updateLine(ln, {
                              psa_grade: Math.max(0, Math.min(10, Math.floor(Number(e.target.value) || 0))),
                            })}
                          />
                        )}
                  </TableCell>
                  <TableCell>
                    {lot.lines_imported ? (ln.price_override_usd != null ? toNative(ln.price_override_usd) : "-") : (
                      <Input type="number" defaultValue={ln.price_override_usd != null ? toNative(ln.price_override_usd) : ""} placeholder="-"
                        className={`min-h-11 w-20 sm:min-h-8 ${needsTotalForBlanks && ln.price_override_usd == null ? "ring-1 ring-amber-500" : ""}`}
                        onBlur={(e) => updateLine(ln, { price_override_usd: e.target.value === "" ? null : fromNative(stripTax(Number(e.target.value))) })} />
                    )}
                  </TableCell>
                  <TableCell>
                    {/* The allocation WEIGHT, in USD per unit, distinct from the
                        override beside it: a weight splits the residual
                        pro-rata, an override pins exact cost. Editable on
                        sealed lines because bulk has no market price to draw
                        on; singles take theirs from price summaries. */}
                    {ln.kind !== "sealed" ? (
                      <span className="text-muted-foreground">-</span>
                    ) : lot.lines_imported ? (
                      ln.market_value_usd != null ? ln.market_value_usd : "-"
                    ) : (
                      <Input type="number" step="0.01" min={0} placeholder="-"
                        defaultValue={ln.market_value_usd != null ? ln.market_value_usd : ""}
                        className="min-h-11 w-20 sm:min-h-8"
                        aria-label={t("trips.marketValueUsd")}
                        onBlur={(e) => updateLine(ln, { market_value_usd: e.target.value === "" ? null : Number(e.target.value) })} />
                    )}
                  </TableCell>
                  {lot.lines_imported && (
                    <>
                      <TableCell>{formatUsd(Number(ln.direct_purchase_cost_usd))}</TableCell>
                      <TableCell>{formatUsd(Number(ln.acquisition_cost_alloc_usd))}</TableCell>
                      <TableCell>{renderLineCost(ln)}</TableCell>
                      {/* Card level: this line's unsold copies, marked to the
                          best bid in the leg's exit market. */}
                      <TableCell>{renderLineRoi(ln)}</TableCell>
                    </>
                  )}
                  <TableCell>
                    {!lot.lines_imported ? (
                      <Button variant="ghost" size="icon" className="size-11 sm:size-7" onClick={() => removeLine(ln)}>
                        <Trash2 className="size-4" />
                      </Button>
                    ) : canSell(ln) ? (
                      <Button variant={inCart(ln) ? "secondary" : "outline"} size="sm" className="min-h-11 sm:min-h-7" onClick={() => (inCart(ln) ? removeFromCart(ln) : addToCart(ln))}>
                        <DollarSign className="size-4 mr-1" />{inCart(ln) ? t("trips.inCart") : t("trips.addToSale")}
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
              {lines.length === 0 && (
                <TableRow><TableCell colSpan={lot.lines_imported ? 10 : 6} className="text-muted-foreground">{t("trips.empty")}</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
          )}

          {!lot.lines_imported && lines.length > 0 && (
            <div className="space-y-1">
              {needsTotalForBlanks && (
                <p className="text-xs text-amber-500">
                  {t("trips.finalizeNeedsPrices", { count: blankLineCount })}
                </p>
              )}
              <Button onClick={finalize} disabled={needsTotalForBlanks}>
                <Check className="size-4 mr-1" />{t("trips.finalize")}
              </Button>
            </div>
          )}
        </div>
      )}

      <LotDialog
        open={lotDialogOpen}
        onOpenChange={setLotDialogOpen}
        lot={dialogLot}
        tripId={tripId}
        leg={tripLeg}
        onSaved={lotSaved}
      />

      <Dialog open={saleOpen} onOpenChange={setSaleOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("trips.recordSaleN", { n: cart.length })}</DialogTitle>
          </DialogHeader>
          <FieldGroup>
            <div className="max-h-64 space-y-2 overflow-y-auto">
              {cart.map((c) => (
                <div key={cartKey(c.line)} className="flex items-center gap-2 rounded-md border p-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{lineLabel(c.line)}</div>
                    <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                      {c.line.mtg && <MtgPrintingBadges card={c.line.mtg} />}
                      <span className="truncate">
                        {c.line.kind === "sealed" ? `${c.line.setCode} · ${c.line.sealedLabel}` : cardMeta(c.line.setCode, c.line.cardNumber, c.line.variantLabel)}
                        {" · "}{t("trips.sellRemaining", { n: c.line.qty_remaining ?? 0 })}
                      </span>
                    </div>
                  </div>
                  <Input type="number" min={1} max={c.line.qty_remaining ?? 1} value={c.qty}
                    className="w-14" aria-label={t("trips.qty")}
                    onChange={(e) => patchCart(c.line, { qty: Number(e.target.value) })} />
                  <Input type="number" value={c.price} placeholder={saleCcy}
                    className="w-24" aria-label={t("trips.sellPrice", { ccy: saleCcy })}
                    onChange={(e) => patchCart(c.line, { price: e.target.value })} />
                  <Button variant="ghost" size="icon" className="size-7 shrink-0" onClick={() => removeFromCart(c.line)}>
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field><Label>{t("trips.lotCurrency")}</Label>
                <Input value={saleCcy} onChange={(e) => { setSaleCcy(e.target.value); const r = rateFor(e.target.value.trim().toUpperCase()); if (e.target.value.trim().toUpperCase() === "USD") setSaleFx("1"); else if (r != null) setSaleFx(fmtRate(r)); }} /></Field>
              {saleCcy.trim().toUpperCase() !== "USD" ? (
                <Field><Label>{t("trips.fxRate")}</Label>
                  <Input type="number" value={saleFx} onChange={(e) => setSaleFx(e.target.value)} /></Field>
              ) : <div />}
              <Field><Label>{t("trips.lotDate")}</Label>
                <Input type="date" value={saleDate} onChange={(e) => setSaleDate(e.target.value)} /></Field>
              <Field><Label>{t("trips.sellFeesUsd")}</Label>
                <Input type="number" value={saleFees} onChange={(e) => setSaleFees(e.target.value)} placeholder="0" /></Field>
            </div>
            <Field><Label>{t("trips.sellPlatform")}</Label>
              <Input value={salePlatform} onChange={(e) => setSalePlatform(e.target.value)} placeholder="eBay, mercari…" /></Field>
            <p className="text-xs text-muted-foreground">
              {t("trips.saleTotal", { total: cart.reduce((s, c) => s + (Number(c.price) || 0), 0).toFixed(2), ccy: saleCcy })}
              {saleCcy.trim().toUpperCase() !== "USD" && ` · ${t("trips.usdComputed", { usd: formatUsd(cart.reduce((s, c) => s + (Number(c.price) || 0), 0) * (Number(saleFx) || 1)) })}`}
            </p>
            {saleError && <p className="text-xs text-destructive">{saleError}</p>}
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setSaleOpen(false)}>{t("trips.cancel")}</Button>
            <Button disabled={saving || cart.length === 0} onClick={submitSaleLot}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : t("trips.recordSale")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {lot && !lot.lines_imported && (
        <CollectrImportDialog
          open={csvOpen}
          onClose={() => setCsvOpen(false)}
          lotId={lot.lot_id}
          onImported={() => reloadLot(lot.lot_id)}
        />
      )}
    </div>
  );
}
