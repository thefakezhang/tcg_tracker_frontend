import { describe, expect, it } from "vitest";
import { defaultLegOf, groupHoldings, variantKeyFromStored, variantKeyOf, type ConditionInfo, type HoldingRow } from "./sale-holdings";

const CONDITIONS = new Map<number, ConditionInfo>([
  [1, { code: "NM", tier: 1 }],
  [2, { code: "LP", tier: 2 }],
  [3, { code: "MP", tier: 3 }],
  [5, { code: "DAMAGED", tier: 5 }],
]);

function row(over: Partial<HoldingRow>): HoldingRow {
  return {
    game: "pokemon", item_type: "single", leg: "import", card_id: 7, product_id: null,
    name: "コダック", set_code: "SV-P", card_number: "262/SV-P", misc_info: null, variant_label: null,
    condition_id: 1, psa_grade: 0, sealed_condition: null, variant_edition: null,
    qty_on_hand: 1, avg_cost_usd: 4, total_cost_usd: 4, imageUrl: null, englishName: "Psyduck",
    ...over,
  };
}

describe("groupHoldings", () => {
  it("folds a card's conditions into one entry, best condition first", () => {
    const cards = groupHoldings([
      row({ condition_id: 3, qty_on_hand: 1, total_cost_usd: 1.9 }),
      row({ condition_id: 1, qty_on_hand: 2, total_cost_usd: 8.2 }),
      row({ condition_id: 2, qty_on_hand: 1, total_cost_usd: 2.8 }),
    ], CONDITIONS);
    expect(cards).toHaveLength(1);
    const [card] = cards;
    expect(card.variants.map((v) => v.conditionCode)).toEqual(["NM", "LP", "MP"]);
    expect(card.variants[0]).toMatchObject({ qty: 2, avgCost: 4.1 });
    expect(card.qty).toBe(4);
    expect(card.totalCost).toBeCloseTo(12.9);
    expect(card.avgCost).toBeCloseTo(3.225);
  });

  it("merges one condition held on both legs and keeps the per-leg counts", () => {
    const [card] = groupHoldings([
      row({ leg: "export", qty_on_hand: 1, total_cost_usd: 5 }),
      row({ leg: "import", qty_on_hand: 2, total_cost_usd: 6 }),
    ], CONDITIONS);
    expect(card.variants).toHaveLength(1);
    expect(card.variants[0]).toMatchObject({ qty: 3, totalCost: 11, legs: [{ leg: "import", qty: 2 }, { leg: "export", qty: 1 }] });
    expect(card.legs).toEqual(["import", "export"]);
  });

  it("keeps slabs apart from raw copies and orders grades high first", () => {
    const cards = groupHoldings([
      row({ condition_id: 1 }),
      row({ condition_id: null, psa_grade: 9, total_cost_usd: 120 }),
      row({ condition_id: null, psa_grade: 10, total_cost_usd: 300 }),
    ], CONDITIONS);
    expect(cards).toHaveLength(2);
    const slabs = cards.find((c) => c.graded)!;
    expect(slabs.variants.map((v) => v.psaGrade)).toEqual([10, 9]);
    expect(slabs.variants[0].conditionCode).toBeNull();
  });

  it("keeps different cards and games apart, in first-seen order", () => {
    const cards = groupHoldings([
      row({ card_id: 9 }),
      row({ card_id: 7 }),
      row({ card_id: 9, game: "mtg" }),
      row({ card_id: 9, condition_id: 2 }),
    ], CONDITIONS);
    expect(cards.map((c) => `${c.game}-${c.card_id}-${c.variants.length}`)).toEqual(["pokemon-9-2", "pokemon-7-1", "mtg-9-1"]);
  });

  it("orders sealed shrink before no-shrink and first edition before unlimited", () => {
    const [box] = groupHoldings([
      row({ item_type: "sealed", game: "pokemon_sealed", card_id: null, product_id: 3, condition_id: null, psa_grade: null, sealed_condition: "no_shrink", variant_edition: "1ed" }),
      row({ item_type: "sealed", game: "pokemon_sealed", card_id: null, product_id: 3, condition_id: null, psa_grade: null, sealed_condition: "shrink", variant_edition: "unlimited" }),
      row({ item_type: "sealed", game: "pokemon_sealed", card_id: null, product_id: 3, condition_id: null, psa_grade: null, sealed_condition: "shrink", variant_edition: "1ed" }),
    ], CONDITIONS);
    expect(box.variants.map((v) => `${v.sealedCondition}/${v.variantEdition}`)).toEqual(["shrink/1ed", "shrink/unlimited", "no_shrink/1ed"]);
  });

  it("puts an unknown condition after every known one", () => {
    const [card] = groupHoldings([row({ condition_id: 99 }), row({ condition_id: 5 })], CONDITIONS);
    expect(card.variants.map((v) => v.conditionId)).toEqual([5, 99]);
    expect(card.variants[1].conditionCode).toBeNull();
  });

  it("drops rows with nothing on hand", () => {
    expect(groupHoldings([row({ qty_on_hand: 0 })], CONDITIONS)).toEqual([]);
  });
});

describe("keys and legs", () => {
  it("keys a variant without its leg and reads legacy draft keys", () => {
    const key = variantKeyOf(row({}));
    expect(key).toBe("pokemon-7-1-0");
    expect(variantKeyFromStored(`${key}-import`)).toBe(key);
    expect(variantKeyFromStored(`${key}-export`)).toBe(key);
    expect(variantKeyFromStored(key)).toBe(key);
  });

  it("files a sale under the leg holding more copies, import on a tie", () => {
    expect(defaultLegOf({ legs: [{ leg: "import", qty: 1 }, { leg: "export", qty: 2 }] })).toBe("export");
    expect(defaultLegOf({ legs: [{ leg: "import", qty: 1 }, { leg: "export", qty: 1 }] })).toBe("import");
    expect(defaultLegOf({ legs: [{ leg: "export", qty: 1 }] })).toBe("export");
  });
});
