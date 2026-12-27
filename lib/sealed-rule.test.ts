import { describe, expect, it } from "vitest";
import {
  canaryApprovable,
  eligibleShops,
  encodeSealedProofParam,
  parseSealedProofParam,
  pooledCounts,
  proofFor,
  sealedShopState,
  storedProof,
  type SealedCanaryRun,
  type SealedProofProposal,
  type SealedRuleShop,
} from "./sealed-rule";

const proposal: SealedProofProposal = {
  label_report: "Label page, rounds 1-3",
  shops: [
    { shop: "shop_a", labels: 200, sheets: 20, failures: 0 },
    { shop: "shop_b", labels: 190, sheets: 12, failures: 0 },
    { shop: "shop_c", labels: 30, sheets: 4, failures: 0 },
  ],
};

const shop = (over: Partial<SealedRuleShop> = {}): SealedRuleShop => ({
  source_author_handle: "shop_a",
  enabled: true,
  admit_unobserved_condition: true,
  rule_version: "sealed-rule-v1",
  per_run_cap: 50,
  daily_cap: 150,
  enabled_at: "2026-01-02T00:00:00Z",
  proof: null,
  paused_at: null,
  paused_reason: null,
  updated_at: "2026-01-02T00:00:00Z",
  ...over,
});

const canary = (over: Partial<SealedCanaryRun> = {}): SealedCanaryRun => ({
  run_uid: "run-1",
  source_author_handle: "shop_a",
  status: "completed",
  started_at: "2026-01-02T06:00:00Z",
  summary: { promoted: 4, failed: 0, stale: 0, capped: 9 },
  rolled_back: false,
  ...over,
});

describe("sealed proof links", () => {
  it("round-trips a proposal, Japanese report text included", () => {
    const withJapanese = { ...proposal, label_report: "ラベル page, rounds 1-3" };
    expect(parseSealedProofParam(encodeSealedProofParam(withJapanese))).toEqual(withJapanese);
  });

  it("fails closed on a repeated shop, a bad count, a short report or junk", () => {
    const encode = (value: unknown) => encodeSealedProofParam(value as SealedProofProposal);
    expect(parseSealedProofParam(encode({ ...proposal, shops: [proposal.shops[0], proposal.shops[0]] }))).toBeNull();
    expect(parseSealedProofParam(encode({ ...proposal, shops: [{ ...proposal.shops[0], labels: -1 }] }))).toBeNull();
    expect(parseSealedProofParam(encode({ ...proposal, shops: [{ ...proposal.shops[0], shop: "a b" }] }))).toBeNull();
    expect(parseSealedProofParam(encode({ ...proposal, label_report: "x" }))).toBeNull();
    expect(parseSealedProofParam("not base64 !")).toBeNull();
    expect(parseSealedProofParam(null)).toBeNull();
  });
});

describe("the switch-on bar", () => {
  it("pools only the shops that meet the per-shop bar", () => {
    const eligible = eligibleShops(proposal);
    expect(eligible.map((entry) => entry.shop)).toEqual(["shop_a", "shop_b"]);
    expect(pooledCounts(eligible)).toEqual({ labels: 390, failures: 0 });
    expect(proofFor(eligible[0], pooledCounts(eligible), proposal.label_report)).toEqual({
      labels: 200, sheets: 20, failures: 0, pooled_labels: 390, pooled_failures: 0,
      label_report: "Label page, rounds 1-3",
    });
  });

  it("offers nothing when the eligible shops' pool is under 381", () => {
    expect(eligibleShops({ ...proposal, shops: [proposal.shops[0], proposal.shops[2]] })).toEqual([]);
  });

  it("never pools a shop with a wrong label", () => {
    const withWrong = { ...proposal, shops: [{ ...proposal.shops[0], failures: 1 }, proposal.shops[1]] };
    expect(eligibleShops(withWrong)).toEqual([]);
  });

  it("reuses a stored proof only when it carries every field", () => {
    const proof = { labels: 200, sheets: 20, failures: 0, pooled_labels: 390, pooled_failures: 0, label_report: "Label page" };
    expect(storedProof(shop({ proof }))).toEqual(proof);
    expect(storedProof(shop({ proof: { labels: 200 } }))).toBeNull();
  });
});

describe("canary state", () => {
  it("approves only a clean canary run since the shop was switched on", () => {
    expect(canaryApprovable(canary(), shop())).toBe(true);
    expect(canaryApprovable(canary({ summary: { promoted: 0 } }), shop())).toBe(false);
    expect(canaryApprovable(canary({ summary: { promoted: 3, stale: 1 } }), shop())).toBe(false);
    expect(canaryApprovable(canary({ rolled_back: true }), shop())).toBe(false);
    expect(canaryApprovable(canary({ started_at: "2026-01-01T00:00:00Z" }), shop())).toBe(false);
    expect(canaryApprovable(canary(), shop({ enabled: false }))).toBe(false);
  });

  it("is running only with an approval since the switch-on whose canary is still clean", () => {
    const run = canary();
    const approval = { source_author_handle: "shop_a", run_uid: "run-1", recorded_at: "2026-01-02T07:00:00Z" };
    expect(sealedShopState(shop(), run, [approval], [run])).toBe("armed");
    expect(sealedShopState(shop(), run, [], [run])).toBe("needs_approval");
    expect(sealedShopState(shop(), null, [], [])).toBe("needs_canary");
    const rolledBack = canary({ rolled_back: true });
    expect(sealedShopState(shop(), rolledBack, [approval], [rolledBack])).toBe("needs_canary");
    const reEnabled = shop({ enabled_at: "2026-01-03T00:00:00Z" });
    expect(sealedShopState(reEnabled, null, [approval], [run])).toBe("needs_canary");
    expect(sealedShopState(shop({ enabled: false, paused_at: "2026-01-04T00:00:00Z" }), null, [], [])).toBe("paused");
    expect(sealedShopState(null, null, [], [])).toBe("not_configured");
  });
});
