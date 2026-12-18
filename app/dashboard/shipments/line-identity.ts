"use client";

import { createClient } from "@/lib/supabase/client";
import { selectAllByIds } from "@/lib/supabase/select-all";
import { cardVariant, POKEMON_VARIANT_COLS } from "../use-card-data";
import type { PokemonVariantProjection } from "@/lib/pokemon-variant";
import { lineKey, LINE_TABLE_BY_GAME, type LineGame } from "./lot-location";

// What a lot line is, for surfaces that hold only its (game, line_id): a
// shipment's items and the location conflicts. One read per line table and
// one per catalog, each chunked and paged, so a long shipment never truncates
// at the PostgREST row cap.
export interface LineIdentity {
  game: LineGame;
  lineId: number;
  lotId: number;
  quantity: number;
  /** FIFO copies still on hand; null on a draft lot. */
  qtyRemaining: number | null;
  regionalName: string;
  englishName: string | null;
  setCode: string;
  cardNumber: string | null;
  variantLabel: string | null;
  /** Condition id for a single; null for sealed. */
  conditionId: number | null;
  psaGrade: number;
  /** "condition/edition" for a sealed line. */
  sealedLabel: string | null;
}

interface SingleRow { line_id: number; lot_id: number; card_id: number; condition_id: number; psa_grade: number; quantity: number; qty_remaining: number | null }
interface SealedRow { line_id: number; lot_id: number; product_id: number; sealed_condition: string; variant_edition: string; quantity: number; qty_remaining: number | null }
type PokemonDef = { card_id: number; regional_name: string; english_name: string | null; set_code: string; card_number: string | null } & PokemonVariantProjection;
type MtgDef = { card_id: number; regional_name: string; set_code: string; card_number: string | null; misc_info: string | null };
type SealedDef = { product_id: number; name: string; english_name: string | null; set_code: string };

const LINE_COLS = "line_id, lot_id, card_id, condition_id, psa_grade, quantity, qty_remaining";
const SEALED_LINE_COLS = "line_id, lot_id, product_id, sealed_condition, variant_edition, quantity, qty_remaining";

export async function fetchLineIdentities(
  keys: { game: string; line_id: number }[],
): Promise<Map<string, LineIdentity>> {
  const supabase = createClient();
  const ids = (game: LineGame) => keys.filter((k) => k.game === game).map((k) => Number(k.line_id));
  const out = new Map<string, LineIdentity>();

  for (const game of ["pokemon", "mtg"] as const) {
    const lineIds = ids(game);
    if (lineIds.length === 0) continue;
    const rows = await selectAllByIds<SingleRow>(lineIds, ["line_id"],
      (chunk) => supabase.from(LINE_TABLE_BY_GAME[game]).select(LINE_COLS).in("line_id", chunk));
    const defs = game === "pokemon"
      ? await selectAllByIds<PokemonDef>(rows.map((r) => r.card_id), ["card_id"],
        (chunk) => supabase.from("pokemon_card_definitions")
          .select(`card_id, regional_name, english_name, set_code, card_number, ${POKEMON_VARIANT_COLS}`).in("card_id", chunk))
      : await selectAllByIds<MtgDef>(rows.map((r) => r.card_id), ["card_id"],
        (chunk) => supabase.from("mtg_card_definitions_v")
          .select("card_id, regional_name, set_code, card_number, misc_info").in("card_id", chunk));
    const defById = new Map<number, PokemonDef | MtgDef>(defs.map((d) => [Number(d.card_id), d]));
    for (const r of rows) {
      const d = defById.get(Number(r.card_id));
      out.set(lineKey(game, r.line_id), {
        game, lineId: Number(r.line_id), lotId: Number(r.lot_id), quantity: Number(r.quantity),
        qtyRemaining: r.qty_remaining == null ? null : Number(r.qty_remaining),
        regionalName: d?.regional_name ?? `#${r.card_id}`,
        englishName: d && "english_name" in d ? d.english_name ?? null : null,
        setCode: d?.set_code ?? "",
        cardNumber: d?.card_number ?? null,
        // MTG has no typed variant axes; its misc_info is the label.
        variantLabel: d ? (game === "pokemon" ? cardVariant(d as PokemonDef) : cardVariant(d.misc_info)) : null,
        conditionId: Number(r.condition_id), psaGrade: Number(r.psa_grade) || 0, sealedLabel: null,
      });
    }
  }

  const sealedIds = ids("pokemon_sealed");
  if (sealedIds.length > 0) {
    const rows = await selectAllByIds<SealedRow>(sealedIds, ["line_id"],
      (chunk) => supabase.from(LINE_TABLE_BY_GAME.pokemon_sealed).select(SEALED_LINE_COLS).in("line_id", chunk));
    const defs = await selectAllByIds<SealedDef>(rows.map((r) => r.product_id), ["product_id"],
      (chunk) => supabase.from("pokemon_sealed_products").select("product_id, name, english_name, set_code").in("product_id", chunk));
    const defById = new Map(defs.map((d) => [Number(d.product_id), d]));
    for (const r of rows) {
      const d = defById.get(Number(r.product_id));
      out.set(lineKey("pokemon_sealed", r.line_id), {
        game: "pokemon_sealed", lineId: Number(r.line_id), lotId: Number(r.lot_id), quantity: Number(r.quantity),
        qtyRemaining: r.qty_remaining == null ? null : Number(r.qty_remaining),
        regionalName: d?.name ?? `#${r.product_id}`, englishName: d?.english_name ?? null,
        setCode: d?.set_code ?? "", cardNumber: null, variantLabel: null,
        conditionId: null, psaGrade: 0, sealedLabel: `${r.sealed_condition}/${r.variant_edition}`,
      });
    }
  }
  return out;
}

// Condition codes (NM, LP, ...) by id, for a line's one-word condition.
export async function fetchConditionCodes(): Promise<Map<number, string>> {
  const { data, error } = await createClient().from("conditions").select("condition_id, code").eq("standard", "tcgplayer");
  if (error) throw error;
  return new Map(((data ?? []) as { condition_id: number; code: string }[]).map((c) => [Number(c.condition_id), c.code]));
}
