// The Sales tab's view of what can be sold: one entry per card, with the
// conditions held inside it.
//
// inventory_holdings_v returns one row per (card, condition or grade, leg).
// Rendering those rows directly gave the same card two or three identical
// tiles that never named their condition, so the operator could not tell which
// copy a sale would take. Here the rows are folded into a SaleCard per card,
// holding one SaleVariant per condition (raw), grade (PSA) or sealed axis pair,
// best first, so the sell dialogs can show every condition with its count and
// average cost and default to the best copy.
//
// Legs are merged into the variant. Since backend 000501 a leg is a sourcing
// label, not a FIFO boundary: a sale of a condition draws oldest-first across
// both legs, so splitting a tile by leg only duplicated it. The leg still
// labels the sale and picks the default currency, so a variant keeps its legs.
//
// Raw copies and slabs of one card stay separate cards: a slab is a different
// product, and one average cost across a $4 raw copy and a $300 slab is noise.

export interface HoldingRow {
  game: string;
  item_type: "single" | "sealed";
  leg: string;
  card_id: number | null;
  product_id: number | null;
  name: string;
  set_code: string;
  card_number: string | null;
  misc_info: string | null;
  variant_label: string | null;
  condition_id: number | null;
  psa_grade: number | null;
  sealed_condition: string | null;
  variant_edition: string | null;
  qty_on_hand: number;
  avg_cost_usd: number;
  total_cost_usd: number;
  imageUrl: string | null;
  englishName: string | null;
}

export interface ConditionInfo {
  code: string;
  tier: number;
}

export interface SaleVariantLeg {
  leg: string;
  qty: number;
}

export interface SaleVariant {
  // Identity without the leg: what record_sale and record_lot_sale key on.
  key: string;
  conditionId: number | null;
  psaGrade: number | null;
  sealedCondition: string | null;
  variantEdition: string | null;
  // The condition code (NM, LP, ...) for a raw single; null for slabs and
  // sealed, which the caller labels from psaGrade or the sealed axes.
  conditionCode: string | null;
  qty: number;
  totalCost: number;
  avgCost: number;
  // Import first; only legs that hold copies.
  legs: SaleVariantLeg[];
}

export interface SaleCard {
  key: string;
  game: string;
  item_type: "single" | "sealed";
  card_id: number | null;
  product_id: number | null;
  name: string;
  englishName: string | null;
  set_code: string;
  card_number: string | null;
  misc_info: string | null;
  variant_label: string | null;
  imageUrl: string | null;
  graded: boolean;
  // Best first: raw by condition tier, slabs by grade (high first), sealed
  // shrink before no-shrink and first edition before unlimited.
  variants: SaleVariant[];
  qty: number;
  totalCost: number;
  avgCost: number;
  // Every leg any variant holds, import first.
  legs: string[];
}

const LEG_ORDER = ["import", "export"];
const SEALED_CONDITION_ORDER = ["shrink", "no_shrink", "standard"];
const SEALED_EDITION_ORDER = ["1ed", "unlimited", "standard"];

const rankOf = (order: string[], value: string | null) => {
  const i = value == null ? -1 : order.indexOf(value);
  return i === -1 ? order.length : i;
};
const legRank = (leg: string) => rankOf(LEG_ORDER, leg);

export function variantKeyOf(h: Pick<HoldingRow, "game" | "card_id" | "product_id" | "condition_id" | "psa_grade" | "sealed_condition" | "variant_edition">): string {
  return `${h.game}-${h.card_id ?? h.product_id}-${h.condition_id ?? h.sealed_condition}-${h.psa_grade ?? h.variant_edition}`;
}

// Sell-lot drafts saved before the merge keyed each holding with its leg
// appended; reduce them to the variant key so a restored draft still resolves.
export function variantKeyFromStored(key: string): string {
  return key.replace(/-(import|export)$/, "");
}

function cardKeyOf(h: HoldingRow): string {
  const graded = h.item_type === "single" && (h.psa_grade ?? 0) > 0;
  return `${h.game}-${h.item_type}-${h.card_id ?? h.product_id}-${graded ? "psa" : "raw"}`;
}

function compareVariants(a: SaleVariant, b: SaleVariant, tierOf: (id: number | null) => number): number {
  if ((a.psaGrade ?? 0) !== (b.psaGrade ?? 0)) return (b.psaGrade ?? 0) - (a.psaGrade ?? 0);
  if (a.sealedCondition != null || b.sealedCondition != null) {
    const c = rankOf(SEALED_CONDITION_ORDER, a.sealedCondition) - rankOf(SEALED_CONDITION_ORDER, b.sealedCondition);
    if (c !== 0) return c;
    return rankOf(SEALED_EDITION_ORDER, a.variantEdition) - rankOf(SEALED_EDITION_ORDER, b.variantEdition);
  }
  const t = tierOf(a.conditionId) - tierOf(b.conditionId);
  if (t !== 0) return t;
  return (a.conditionId ?? 0) - (b.conditionId ?? 0);
}

// Fold holdings into one SaleCard per card. Card order follows the first row
// seen for each card, so the caller's sort (largest cost first) carries over.
export function groupHoldings(rows: readonly HoldingRow[], conditions: ReadonlyMap<number, ConditionInfo>): SaleCard[] {
  const tierOf = (id: number | null) => (id == null ? Number.MAX_SAFE_INTEGER : conditions.get(id)?.tier ?? Number.MAX_SAFE_INTEGER - 1);
  const cards = new Map<string, SaleCard>();
  const variantsByCard = new Map<string, Map<string, SaleVariant>>();
  for (const h of rows) {
    const qty = Number(h.qty_on_hand) || 0;
    if (qty <= 0) continue;
    const cost = Number(h.total_cost_usd) || 0;
    const ck = cardKeyOf(h);
    let card = cards.get(ck);
    if (!card) {
      card = {
        key: ck, game: h.game, item_type: h.item_type, card_id: h.card_id, product_id: h.product_id,
        name: h.name, englishName: h.englishName, set_code: h.set_code, card_number: h.card_number,
        misc_info: h.misc_info, variant_label: h.variant_label, imageUrl: h.imageUrl,
        graded: h.item_type === "single" && (h.psa_grade ?? 0) > 0,
        variants: [], qty: 0, totalCost: 0, avgCost: 0, legs: [],
      };
      cards.set(ck, card);
      variantsByCard.set(ck, new Map());
    }
    card.imageUrl ??= h.imageUrl;
    card.englishName ??= h.englishName;
    const vk = variantKeyOf(h);
    const variants = variantsByCard.get(ck)!;
    let v = variants.get(vk);
    if (!v) {
      v = {
        key: vk, conditionId: h.condition_id, psaGrade: h.psa_grade, sealedCondition: h.sealed_condition,
        variantEdition: h.variant_edition,
        conditionCode: h.item_type === "single" && !((h.psa_grade ?? 0) > 0) && h.condition_id != null
          ? conditions.get(h.condition_id)?.code ?? null
          : null,
        qty: 0, totalCost: 0, avgCost: 0, legs: [],
      };
      variants.set(vk, v);
    }
    v.qty += qty;
    v.totalCost += cost;
    const leg = v.legs.find((l) => l.leg === h.leg);
    if (leg) leg.qty += qty; else v.legs.push({ leg: h.leg, qty });
  }
  for (const card of cards.values()) {
    const variants = [...variantsByCard.get(card.key)!.values()];
    for (const v of variants) {
      v.avgCost = v.qty ? v.totalCost / v.qty : 0;
      v.legs.sort((a, b) => legRank(a.leg) - legRank(b.leg));
    }
    variants.sort((a, b) => compareVariants(a, b, tierOf));
    card.variants = variants;
    card.qty = variants.reduce((s, v) => s + v.qty, 0);
    card.totalCost = variants.reduce((s, v) => s + v.totalCost, 0);
    card.avgCost = card.qty ? card.totalCost / card.qty : 0;
    card.legs = [...new Set(variants.flatMap((v) => v.legs.map((l) => l.leg)))].sort((a, b) => legRank(a) - legRank(b));
  }
  return [...cards.values()];
}

// The leg a sale of this variant is filed under by default: the leg holding
// more of its copies, import on a tie. Only a variant held on both legs has a
// choice to make.
export function defaultLegOf(v: Pick<SaleVariant, "legs">): string {
  let best = v.legs[0]?.leg ?? "import";
  let bestQty = -1;
  for (const l of v.legs) {
    if (l.qty > bestQty) { best = l.leg; bestQty = l.qty; }
  }
  return best;
}
