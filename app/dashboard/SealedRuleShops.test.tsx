// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "./LanguageContext";
import SealedRuleShops from "./SealedRuleShops";
import { encodeSealedProofParam } from "@/lib/sealed-rule";

const state = vi.hoisted(() => ({
  board: {
    shops: [] as unknown[],
    canaries: [] as unknown[],
    approvals: [] as unknown[],
  },
  reads: [] as unknown[],
  rpc: vi.fn(async () => ({ data: { summary: { promoted: 3, failed: 0 } }, error: null })),
}));

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc: state.rpc }) }));
vi.mock("./use-query", () => ({
  useSupabaseQuery: (key: unknown) => ({
    data: Array.isArray(key) ? state.reads : state.board,
    error: undefined,
    isLoading: false,
    retry: vi.fn(async () => undefined),
  }),
  QueryError: () => null,
}));

const proposal = {
  label_report: "Label page, rounds 1-3",
  shops: [
    { shop: "shop_a", labels: 200, sheets: 20, failures: 0 },
    { shop: "shop_b", labels: 190, sheets: 12, failures: 0 },
    { shop: "shop_c", labels: 30, sheets: 4, failures: 0 },
  ],
};

const enabledShop = {
  source_author_handle: "shop_a", enabled: true, admit_unobserved_condition: true,
  rule_version: "sealed-rule-v1", per_run_cap: 50, daily_cap: 150,
  enabled_at: "2026-01-02T00:00:00Z", proof: null, paused_at: null, paused_reason: null,
  updated_at: "2026-01-02T00:00:00Z",
};

beforeEach(() => {
  state.board = { shops: [], canaries: [], approvals: [] };
  state.reads = [];
  state.rpc.mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

function renderPanel() {
  return render(<LanguageProvider><SealedRuleShops globalEnabled /></LanguageProvider>);
}

describe("sealed shops panel", () => {
  it("switches on only the shops a proposal link can pool, each with the pooled proof", async () => {
    window.history.replaceState(null, "", `/dashboard?view=auto-accept&sealedProof=${encodeSealedProofParam(proposal)}`);
    renderPanel();

    expect(screen.getByText(/proposes switching on 2 shops: 390 held-out labels/)).toBeTruthy();
    const switchOns = screen.getAllByRole("button", { name: "Switch on" });
    expect(switchOns).toHaveLength(3);
    expect(switchOns[2].hasAttribute("disabled")).toBe(true);
    for (const button of screen.getAllByRole("button")) expect(button.className).toContain("min-h-11");

    fireEvent.click(screen.getByRole("button", { name: "Switch on all 2" }));
    await waitFor(() => expect(state.rpc).toHaveBeenCalledTimes(2));
    expect(state.rpc).toHaveBeenNthCalledWith(1, "configure_sealed_rule_shop", expect.objectContaining({
      p_source_author_handle: "shop_a",
      p_enabled: true,
      p_admit_unobserved_condition: true,
      p_proof: {
        labels: 200, sheets: 20, failures: 0, pooled_labels: 390, pooled_failures: 0,
        label_report: "Label page, rounds 1-3",
      },
    }));
    expect(state.rpc).toHaveBeenNthCalledWith(2, "configure_sealed_rule_shop", expect.objectContaining({
      p_source_author_handle: "shop_b",
    }));
  });

  it("offers nothing to switch on without a proposal or a stored proof", () => {
    state.board.shops = [{ ...enabledShop, enabled: false, enabled_at: null }];
    renderPanel();
    expect(screen.getByRole("button", { name: "Switch on" }).hasAttribute("disabled")).toBe(true);
  });

  it("runs a capped canary for a switched-on shop and shows its reads with Approve", async () => {
    state.board.shops = [enabledShop];
    state.board.canaries = [{
      run_uid: "run-1", source_author_handle: "shop_a", status: "completed",
      started_at: "2026-01-02T06:00:00Z", summary: { promoted: 1, failed: 0, stale: 0, capped: 4 },
      rolled_back: false,
    }];
    state.reads = [{
      candidate_id: 7, outcome: "promoted", bid_jpy: 12000, condition: "shrink", condition_observed: false,
      product_name: "Sample Booster Box", product_type: "booster_box",
      cell_image_url: "https://images.test/cell.jpg", source_tweet_url: "https://x.test/post",
    }];
    renderPanel();

    expect(screen.getByText("On - approve the test")).toBeTruthy();
    expect(screen.getByText("Sample Booster Box")).toBeTruthy();
    expect(screen.getByText("shrink (not printed)")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Run 10-read test" }));
    await waitFor(() => expect(state.rpc).toHaveBeenCalledWith("run_sealed_rule_autoaccept", expect.objectContaining({
      p_mode: "sealed_rule_canary", p_source_author_handle: "shop_a", p_max: 10,
    })));

    fireEvent.click(screen.getByRole("button", { name: "Approve test" }));
    await waitFor(() => expect(state.rpc).toHaveBeenCalledWith("approve_sealed_rule_canary", expect.objectContaining({
      p_run_uid: "run-1",
    })));
  });

  it("shows a shop as running once its clean canary is approved, with no second Approve", () => {
    state.board.shops = [enabledShop];
    state.board.canaries = [{
      run_uid: "run-1", source_author_handle: "shop_a", status: "completed",
      started_at: "2026-01-02T06:00:00Z", summary: { promoted: 1 }, rolled_back: false,
    }];
    state.board.approvals = [{ source_author_handle: "shop_a", run_uid: "run-1", recorded_at: "2026-01-02T07:00:00Z" }];
    renderPanel();

    expect(screen.getByText("Running")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve test" })).toBeNull();
    expect(screen.getByRole("button", { name: "Roll back test" })).toBeTruthy();
  });
});
