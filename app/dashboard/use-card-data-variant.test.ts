import { describe, expect, it, vi } from "vitest";
import {
  MTG_CARD_DEF_COLS,
  MTG_LABEL_COLS,
  POKEMON_CARD_DEF_COLS,
  POKEMON_VARIANT_COLS,
  cardDefCols,
  cardSummarySelect,
  fetchCardRowById,
  cardMeta,
  viewVariantLabel,
} from "./use-card-data";
import { buylistSummaryQuery } from "./BuyListView";

function queryBuilder(result: unknown) {
  const builder = {
    select: vi.fn(),
    eq: vi.fn(),
    single: vi.fn(),
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  builder.select.mockReturnValue(builder);
  builder.eq.mockReturnValue(builder);
  builder.single.mockReturnValue(builder);
  return builder;
}

describe("Pokemon card-definition variant propagation", () => {
  it("carries typed fields through the shared Browser, detail-row, and Buy List summary projection", async () => {
    const definition = {
      card_id: "42",
      card_uid: "da807f6b-e540-44a1-bbbc-1b3179cf9211",
      regional_name: "カード",
      english_name: "Card",
      set_code: "SV-P",
      card_number: "124",
      misc_info: "SA,ミラー,1ED",
      edition: "first",
      foil_treatment: "mirror",
      image_url: null,
    };
    const summary = queryBuilder({
      data: [{
        card_id: 42,
        tier: 1,
        psa_grade: 0,
        best_buy_price: null,
        best_sell_price: null,
        roi: null,
        pokemon_card_definitions: definition,
      }],
      error: null,
    });
    const from = vi.fn(() => summary);

    const row = await fetchCardRowById({ from } as never, "pokemon", 42, 0);

    expect(from).toHaveBeenCalledWith("pokemon_price_summaries_browser_v");
    expect(summary.select).toHaveBeenCalledWith(
      `*, pokemon_card_definitions!inner(${POKEMON_CARD_DEF_COLS})`,
    );
    expect(cardSummarySelect("pokemon", "pokemon_card_definitions"))
      .toBe(`*, pokemon_card_definitions!inner(${POKEMON_CARD_DEF_COLS})`);
    expect(cardDefCols("pokemon")).toContain("misc_info, edition, foil_treatment");
    expect(row?.card).toEqual(expect.objectContaining({
      edition: "first",
      foil_treatment: "mirror",
    }));
  });

  it("keeps the MTG summary projection byte-for-byte unchanged", () => {
    expect(cardDefCols("mtg")).toBe(MTG_CARD_DEF_COLS);
    // The identity half, pinned literally: these are the columns every MTG
    // surface reads, and a Pokemon variant change must never reach them.
    expect(MTG_CARD_DEF_COLS).toBe(
      "card_id, card_uid, regional_name, set_code, card_number, misc_info, image_url, is_foil, foil_type, language, printed_only_in"
      + `, ${MTG_LABEL_COLS}`,
    );
    expect(cardSummarySelect("mtg", "mtg_card_definitions_v"))
      .toBe(`*, mtg_card_definitions_v!inner(${MTG_CARD_DEF_COLS})`);
    expect(MTG_CARD_DEF_COLS).not.toMatch(/edition|foil_treatment|variant_attrs/);
  });

  // Every column here must also be a key in search_mtg_price_summaries'
  // jsonb_build_object (migration 000566). The browse path reads the view and
  // the search path bypasses it, so a label in one and not the other renders
  // on an unfiltered browse and vanishes the moment a search term is typed.
  // The backend half is pinned by TestMtgLabelColumnsReachBothReadPaths.
  it("asks for every EDHREC and mtgtop8 label the browser renders", () => {
    expect(MTG_LABEL_COLS.split(", ")).toEqual([
      "is_cedh_staple",
      "is_cedh_exclusive",
      "is_top_commander",
      "edhrec_tags_reason",
      "edhrec_tags_evidence_url",
      "edhrec_tags_as_of",
      "is_commander_stockable",
      "commander_demand_reason",
      "commander_demand_evidence_url",
      "commander_demand_as_of",
      "is_standard_played",
      "is_modern_played",
      "is_legacy_played",
      "is_cedh_played",
      "format_play",
    ]);
  });

  it("uses the typed shared projection at the Buy List PostgREST boundary", () => {
    const builder = {
      select: vi.fn(),
      in: vi.fn(),
    };
    builder.select.mockReturnValue(builder);
    builder.in.mockReturnValue(builder);
    const from = vi.fn(() => builder);

    expect(buylistSummaryQuery(
      { from } as never,
      "pokemon",
      "pokemon_price_summaries",
      "pokemon_card_definitions",
      [42],
    )).toBe(builder);
    expect(from).toHaveBeenCalledWith("pokemon_price_summaries");
    expect(builder.select).toHaveBeenCalledWith(
      `*, pokemon_card_definitions!inner(${POKEMON_CARD_DEF_COLS})`,
    );
    expect(builder.in).toHaveBeenCalledWith("card_id", [42]);
  });
});

describe("viewVariantLabel", () => {
  it("shows the label the view composed from the typed axes", () => {
    // Phase 3 leaves only the residue in misc_info; the view label still
    // carries the finish and the edition.
    const row = { variant_label: "SA,ミラー,1ED", misc_info: "SA" };
    expect(viewVariantLabel(row)).toBe("SA,ミラー,1ED");
    expect(cardMeta("SV-P", "124", viewVariantLabel(row))).toBe("SV-P 124 · SA,ミラー,1ED");
  });

  it("falls back to misc_info where the view has no label", () => {
    // MTG and sealed rows: the stored string is the label.
    expect(viewVariantLabel({ variant_label: null, misc_info: "Borderless" })).toBe("Borderless");
    // A plain Pokemon card says nothing either way.
    expect(viewVariantLabel({ variant_label: null, misc_info: "UNKNOWN" })).toBeNull();
    expect(viewVariantLabel({ variant_label: null, misc_info: "" })).toBeNull();
    expect(cardMeta("SV-P", "124", viewVariantLabel({ variant_label: null, misc_info: "UNKNOWN" }))).toBe("SV-P 124");
  });
});

// No shared column constant may name a column the backend has dropped.
//
// variant_attrs lived in POKEMON_VARIANT_COLS, which the Card Browser, Buy List
// and Scan Review all share. When PokemonCardIndex stopped selecting the column
// this constant was missed, and a PostgREST select naming a dropped column is a
// 400 rather than a quiet null - so all three surfaces showed "Couldn't load
// data" in production.
//
// The check is over the constants themselves rather than a list of files,
// because the file that broke it was the one nobody thought to open.
describe("shared card-definition column constants", () => {
  const dropped = ["variant_attrs"];

  it("name no column the backend has dropped", () => {
    for (const [label, cols] of [
      ["POKEMON_VARIANT_COLS", POKEMON_VARIANT_COLS],
      ["POKEMON_CARD_DEF_COLS", POKEMON_CARD_DEF_COLS],
      ["cardDefCols(pokemon)", cardDefCols("pokemon")],
      ["cardDefCols(mtg)", cardDefCols("mtg")],
      ["cardSummarySelect(pokemon)", cardSummarySelect("pokemon", "pokemon_card_definitions")],
    ] as const) {
      for (const column of dropped) {
        expect(`${label}: ${cols}`).not.toContain(column);
      }
    }
  });
});
