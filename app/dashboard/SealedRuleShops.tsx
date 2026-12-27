"use client";

// Sealed shops (backend #3401, migration 000728): the operator's switch for
// rule-based sealed auto-approval, the 10-read canary and its approval.
//
// Every write here is one of the backend's operator RPCs, called under the
// signed-in operator's session; the database enforces the proof bar, the
// canary rules and the caps. A proposal link (?sealedProof=) only prefills the
// label counts the operator's own label report attests; nothing happens until
// the operator taps and confirms.

import { useCallback, useMemo, useState } from "react";
import { Check, ExternalLink, Play, Power, PowerOff, RotateCcw } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { formatDateTime } from "@/lib/dates";
import { formatJpy } from "@/lib/money";
import {
  SEALED_PROOF_PARAM,
  SEALED_RULE_BAR,
  SEALED_RULE_CANARY_MAX,
  SEALED_RULE_DEFAULT_DAILY_CAP,
  SEALED_RULE_DEFAULT_PER_RUN_CAP,
  SEALED_RULE_REASON_MIN,
  canaryApprovable,
  canaryCounts,
  eligibleShops,
  parseSealedCanaryApproval,
  parseSealedCanaryRun,
  parseSealedProofParam,
  parseSealedRuleShop,
  pooledCounts,
  proofFor,
  sealedShopState,
  shopMeetsBar,
  storedProof,
  storedProofLabels,
  type SealedCanaryApproval,
  type SealedCanaryRun,
  type SealedRuleShop,
  type SealedShopLabels,
  type SealedShopProof,
  type SealedShopState,
} from "@/lib/sealed-rule";
import { readUrlParam } from "./url-params";
import { useSupabaseQuery, QueryError } from "./use-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface SealedBoard {
  shops: SealedRuleShop[];
  canaries: SealedCanaryRun[];
  approvals: SealedCanaryApproval[];
}

interface CanaryRead {
  candidate_id: number;
  outcome: string;
  bid_jpy: number | null;
  condition: string | null;
  condition_observed: boolean;
  product_name: string;
  product_type: string | null;
  cell_image_url: string | null;
  source_tweet_url: string | null;
}

// Both reads are bounded by a page size this view controls, so neither can
// meet the PostgREST row cap: the newest canaries and the newest approvals.
const CANARY_PAGE = 50;
const APPROVAL_PAGE = 200;

async function fetchBoard(): Promise<SealedBoard> {
  const supabase = createClient();
  const [shops, runs, approvals] = await Promise.all([
    supabase.from("image_curation_sealed_rule_shops").select("*").order("source_author_handle"),
    supabase
      .from("image_curation_autoaccept_runs")
      .select("run_uid, source_author_handle, status, started_at, summary")
      .eq("execution_mode", "sealed_rule_canary")
      .order("started_at", { ascending: false })
      .limit(CANARY_PAGE),
    supabase
      .from("image_curation_sealed_rule_shop_events")
      .select("source_author_handle, evidence, recorded_at")
      .eq("event_kind", "canary_approval")
      .order("recorded_at", { ascending: false })
      .limit(APPROVAL_PAGE),
  ]);
  if (shops.error) throw shops.error;
  if (runs.error) throw runs.error;
  if (approvals.error) throw approvals.error;
  const runIds = (runs.data ?? []).map((row) => (row as { run_uid: string }).run_uid);
  let rolledBack = new Set<string>();
  if (runIds.length) {
    const rollbacks = await supabase
      .from("image_curation_autoaccept_rollback_events")
      .select("run_uid")
      .in("run_uid", runIds);
    if (rollbacks.error) throw rollbacks.error;
    rolledBack = new Set((rollbacks.data ?? []).map((row) => (row as { run_uid: string }).run_uid));
  }
  return {
    shops: (shops.data ?? []).flatMap((row) => parseSealedRuleShop(row) ?? []),
    canaries: (runs.data ?? []).flatMap((row) => parseSealedCanaryRun(row, rolledBack) ?? []),
    approvals: (approvals.data ?? []).flatMap((row) => parseSealedCanaryApproval(row) ?? []),
  };
}

/** The reads one canary attempted (never its capped ones, which it did not touch): at most 10. */
async function fetchCanaryReads(runUid: string): Promise<CanaryRead[]> {
  const supabase = createClient();
  const verdicts = await supabase
    .from("image_curation_sealed_rule_verdicts")
    .select("candidate_id, outcome, checks, condition_observed")
    .eq("run_uid", runUid)
    .neq("outcome", "capped")
    .order("recorded_at");
  if (verdicts.error) throw verdicts.error;
  const rows = (verdicts.data ?? []) as Array<{
    candidate_id: number; outcome: string; checks: Record<string, unknown> | null; condition_observed: boolean;
  }>;
  if (!rows.length) return [];
  const candidates = await supabase
    .from("pokemon_sealed_image_buylist_candidates")
    .select("candidate_id, candidate_product_id, cell_image_url, source_tweet_url")
    .in("candidate_id", rows.map((row) => row.candidate_id));
  if (candidates.error) throw candidates.error;
  const byCandidate = new Map((candidates.data ?? []).map((row) => {
    const value = row as { candidate_id: number; candidate_product_id: number | null; cell_image_url: string | null; source_tweet_url: string | null };
    return [value.candidate_id, value];
  }));
  const productIds = [...new Set([...byCandidate.values()].flatMap((row) => row.candidate_product_id ?? []))];
  const products = productIds.length
    ? await supabase.from("pokemon_sealed_products").select("product_id, name, english_name, product_type").in("product_id", productIds)
    : { data: [], error: null };
  if (products.error) throw products.error;
  const byProduct = new Map((products.data ?? []).map((row) => {
    const value = row as { product_id: number; name: string; english_name: string | null; product_type: string | null };
    return [value.product_id, value];
  }));
  return rows.map((row) => {
    const candidate = byCandidate.get(row.candidate_id);
    const product = candidate?.candidate_product_id != null ? byProduct.get(candidate.candidate_product_id) : undefined;
    const checks = row.checks ?? {};
    const condition = checks.condition && typeof checks.condition === "object"
      ? checks.condition as Record<string, unknown>
      : {};
    return {
      candidate_id: row.candidate_id,
      outcome: row.outcome,
      bid_jpy: typeof checks.bid_jpy === "number" ? checks.bid_jpy : null,
      condition: typeof condition.sealed_condition === "string" ? condition.sealed_condition : null,
      condition_observed: row.condition_observed,
      product_name: product?.english_name || product?.name || `#${candidate?.candidate_product_id ?? "?"}`,
      product_type: product?.product_type ?? null,
      cell_image_url: candidate?.cell_image_url ?? null,
      source_tweet_url: candidate?.source_tweet_url ?? null,
    };
  });
}

const STATE_BADGE: Record<SealedShopState, "default" | "secondary" | "outline" | "destructive"> = {
  not_configured: "outline",
  off: "outline",
  paused: "destructive",
  needs_canary: "secondary",
  needs_approval: "secondary",
  armed: "default",
};

function CanaryReads({ runUid }: { runUid: string }) {
  const { t } = useTranslation();
  const fetcher = useCallback(() => fetchCanaryReads(runUid), [runUid]);
  const query = useSupabaseQuery(["sealed-rule-canary-reads", runUid], fetcher);
  if (query.error) return <QueryError error={query.error} onRetry={query.retry} />;
  if (!query.data) return <div className="text-sm text-muted-foreground">{t("common.loading")}</div>;
  if (!query.data.length) return null;
  return (
    <ul className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
      {query.data.map((read) => (
        <li key={read.candidate_id} className="min-w-0 space-y-1 rounded-lg border p-2 text-sm">
          {read.cell_image_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={read.cell_image_url} alt={read.product_name} className="max-h-40 w-full rounded bg-muted object-contain" />
          )}
          <div className="break-words font-medium">{read.product_name}</div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {read.product_type && <Badge variant="outline">{read.product_type}</Badge>}
            {read.bid_jpy != null && <Badge variant="secondary">{formatJpy(read.bid_jpy)}</Badge>}
            {read.condition && (
              <Badge variant="outline">
                {read.condition}{read.condition_observed ? "" : ` ${t("sealedRule.conditionNotPrinted")}`}
              </Badge>
            )}
            {read.outcome !== "promoted" && <Badge variant="destructive">{read.outcome}</Badge>}
          </div>
          {read.source_tweet_url?.startsWith("https://") && (
            <a href={read.source_tweet_url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 text-xs underline">
              <ExternalLink className="size-3" />{t("autoAccept.openSource")}
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

function ShopCard({
  handle,
  shop,
  labels,
  state,
  latestCanary,
  approved,
  busy,
  canSwitchOn,
  onSwitchOn,
  onSwitchOff,
  onCanary,
  onApprove,
  onRollback,
}: {
  handle: string;
  shop: SealedRuleShop | null;
  labels: SealedShopLabels | null;
  state: SealedShopState;
  latestCanary: SealedCanaryRun | null;
  approved: boolean;
  busy: boolean;
  canSwitchOn: boolean;
  onSwitchOn: () => void;
  onSwitchOff: () => void;
  onCanary: () => void;
  onApprove: (run: SealedCanaryRun) => void;
  onRollback: (run: SealedCanaryRun) => void;
}) {
  const { t, language } = useTranslation();
  const enabled = shop?.enabled ?? false;
  const counts = latestCanary ? canaryCounts(latestCanary) : null;
  const showApprove = shop != null && latestCanary != null && !approved && canaryApprovable(latestCanary, shop);
  const showRollback = latestCanary != null && counts != null && !latestCanary.rolled_back && counts.promoted > 0;
  return (
    <Card>
      <CardContent className="min-w-0 space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 truncate font-semibold">{handle}</div>
          <Badge variant={STATE_BADGE[state]}>{t(`sealedRule.state.${state}` as TranslationKey)}</Badge>
        </div>
        {labels && (
          <div className={`text-xs ${shopMeetsBar(labels) ? "text-muted-foreground" : "text-destructive"}`}>
            {t("sealedRule.labels", { labels: labels.labels, sheets: labels.sheets, failures: labels.failures })}
            {!shopMeetsBar(labels) && ` ${t("sealedRule.belowBar", { labels: SEALED_RULE_BAR.labels, sheets: SEALED_RULE_BAR.sheets })}`}
          </div>
        )}
        {shop?.enabled && shop.enabled_at && (
          <div className="space-y-0.5 text-xs text-muted-foreground">
            <div>{t("sealedRule.onSince", { at: formatDateTime(shop.enabled_at, language) })}</div>
            <div>{t("sealedRule.caps", { perRun: shop.per_run_cap, daily: shop.daily_cap })}</div>
            <div>{shop.admit_unobserved_condition ? t("sealedRule.unprintedListed") : t("sealedRule.unprintedHeld")}</div>
          </div>
        )}
        {shop?.paused_at && !shop.enabled && (
          <div className="break-words text-xs text-destructive">
            {t("sealedRule.pausedAt", { at: formatDateTime(shop.paused_at, language), reason: shop.paused_reason ?? "-" })}
          </div>
        )}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {!enabled ? (
            <Button className="min-h-11" disabled={busy || !canSwitchOn} onClick={onSwitchOn}>
              <Power className="size-4" />{t("sealedRule.switchOn")}
            </Button>
          ) : (
            <>
              <Button variant={state === "armed" ? "outline" : "default"} className="min-h-11" disabled={busy} onClick={onCanary}>
                <Play className="size-4" />{t("sealedRule.runCanary", { max: SEALED_RULE_CANARY_MAX })}
              </Button>
              <Button variant="outline" className="min-h-11" disabled={busy} onClick={onSwitchOff}>
                <PowerOff className="size-4" />{t("sealedRule.switchOff")}
              </Button>
            </>
          )}
        </div>
        {enabled && latestCanary && counts && (
          <div className="min-w-0 space-y-2 rounded-lg border bg-muted/20 p-3">
            <div className="text-sm font-medium">
              {t("sealedRule.latestCanary", { at: formatDateTime(latestCanary.started_at, language) })}
            </div>
            <div className="text-xs text-muted-foreground">
              {latestCanary.status === "failed"
                ? t("sealedRule.canaryFailedRun")
                : t("sealedRule.canaryCounts", { ...counts })}
              {latestCanary.rolled_back && ` ${t("sealedRule.canaryRolledBack")}`}
              {approved && ` ${t("sealedRule.canaryApproved")}`}
            </div>
            {counts.promoted > 0 && <CanaryReads runUid={latestCanary.run_uid} />}
            {(showApprove || showRollback) && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {showApprove && (
                  <Button className="min-h-11" disabled={busy} onClick={() => onApprove(latestCanary)}>
                    <Check className="size-4" />{t("sealedRule.approve")}
                  </Button>
                )}
                {showRollback && (
                  <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => onRollback(latestCanary)}>
                    <RotateCcw className="size-4" />{t("sealedRule.rollbackCanary")}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function SealedRuleShops({ globalEnabled }: { globalEnabled: boolean }) {
  const { t } = useTranslation();
  const [proposal] = useState(() => parseSealedProofParam(readUrlParam(SEALED_PROOF_PARAM)));
  const [note, setNote] = useState("");
  const [listUnprinted, setListUnprinted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const board = useSupabaseQuery("sealed-rule-board", fetchBoard);

  const eligible = useMemo(() => (proposal ? eligibleShops(proposal) : []), [proposal]);
  const pool = useMemo(() => pooledCounts(eligible), [eligible]);
  const shopsByHandle = useMemo(
    () => new Map((board.data?.shops ?? []).map((shop) => [shop.source_author_handle, shop])),
    [board.data],
  );
  const handles = useMemo(() => {
    const ordered = [...(proposal?.shops.map((shop) => shop.shop) ?? [])];
    for (const shop of board.data?.shops ?? []) {
      if (!ordered.includes(shop.source_author_handle)) ordered.push(shop.source_author_handle);
    }
    return ordered;
  }, [board.data, proposal]);

  // A typed note wins; a blank one gets a stable reason naming the action, so
  // a phone tap stays one tap and the database event is still attributable.
  const reasonFor = (fallback: TranslationKey) =>
    note.trim().length >= SEALED_RULE_REASON_MIN ? note.trim() : t(fallback);

  const proofForHandle = (handle: string): SealedShopProof | null => {
    const proposed = eligible.find((shop) => shop.shop === handle);
    if (proposed && proposal) return proofFor(proposed, pool, proposal.label_report);
    const stored = shopsByHandle.get(handle);
    return stored ? storedProof(stored) : null;
  };

  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage(await action());
      await board.retry();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const configureOn = async (handle: string, proof: SealedShopProof) => {
    const existing = shopsByHandle.get(handle);
    const { error } = await createClient().rpc("configure_sealed_rule_shop", {
      p_source_author_handle: handle,
      p_enabled: true,
      p_admit_unobserved_condition: listUnprinted,
      p_per_run_cap: existing?.per_run_cap ?? SEALED_RULE_DEFAULT_PER_RUN_CAP,
      p_daily_cap: existing?.daily_cap ?? SEALED_RULE_DEFAULT_DAILY_CAP,
      p_reason: reasonFor("sealedRule.reason.switchOn"),
      p_proof: proof,
    });
    if (error) throw error;
  };

  const switchOn = (handle: string) => {
    const proof = proofForHandle(handle);
    if (!proof || !window.confirm(t("sealedRule.confirmSwitchOn", { shop: handle }))) return;
    void run(async () => {
      await configureOn(handle, proof);
      return t("sealedRule.switchedOn", { shops: handle });
    });
  };

  const switchOnAll = () => {
    const pending = eligible.filter((shop) => !shopsByHandle.get(shop.shop)?.enabled);
    if (!proposal || !pending.length) return;
    if (!window.confirm(t("sealedRule.confirmSwitchOnAll", { count: pending.length, shops: pending.map((shop) => shop.shop).join(", ") }))) return;
    void run(async () => {
      const done: string[] = [];
      for (const shop of pending) {
        try {
          await configureOn(shop.shop, proofFor(shop, pool, proposal.label_report));
          done.push(shop.shop);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new Error(t("sealedRule.switchOnStopped", { done: done.join(", ") || "-", shop: shop.shop, error: detail }));
        }
      }
      return t("sealedRule.switchedOn", { shops: done.join(", ") });
    });
  };

  const switchOff = (shop: SealedRuleShop) => {
    if (!window.confirm(t("sealedRule.confirmSwitchOff", { shop: shop.source_author_handle }))) return;
    void run(async () => {
      const { error } = await createClient().rpc("configure_sealed_rule_shop", {
        p_source_author_handle: shop.source_author_handle,
        p_enabled: false,
        p_admit_unobserved_condition: shop.admit_unobserved_condition,
        p_per_run_cap: shop.per_run_cap,
        p_daily_cap: shop.daily_cap,
        p_reason: reasonFor("sealedRule.reason.switchOff"),
        p_proof: null,
      });
      if (error) throw error;
      return t("sealedRule.switchedOff", { shop: shop.source_author_handle });
    });
  };

  const runCanary = (shop: SealedRuleShop) => {
    if (!window.confirm(t("sealedRule.confirmCanary", { shop: shop.source_author_handle, max: SEALED_RULE_CANARY_MAX }))) return;
    void run(async () => {
      const { data, error } = await createClient().rpc("run_sealed_rule_autoaccept", {
        p_mode: "sealed_rule_canary",
        p_source_author_handle: shop.source_author_handle,
        p_max: SEALED_RULE_CANARY_MAX,
        p_request_id: crypto.randomUUID(),
        p_reason: reasonFor("sealedRule.reason.canary"),
      });
      if (error) throw error;
      const summary = data && typeof data === "object" && "summary" in data
        ? (data as { summary?: Record<string, unknown> }).summary ?? {}
        : {};
      const promoted = typeof summary.promoted === "number" ? summary.promoted : 0;
      return promoted > 0
        ? t("sealedRule.canaryDone", { promoted, failed: typeof summary.failed === "number" ? summary.failed : 0 })
        : t("sealedRule.canaryEmpty");
    });
  };

  const approve = (canary: SealedCanaryRun) => {
    if (!window.confirm(t("sealedRule.confirmApprove", { shop: canary.source_author_handle ?? "-" }))) return;
    void run(async () => {
      const { error } = await createClient().rpc("approve_sealed_rule_canary", {
        p_run_uid: canary.run_uid,
        p_reason: reasonFor("sealedRule.reason.approve"),
      });
      if (error) throw error;
      return t("sealedRule.approved", { shop: canary.source_author_handle ?? "-" });
    });
  };

  const rollback = (canary: SealedCanaryRun) => {
    if (!window.confirm(t("sealedRule.confirmRollback"))) return;
    void run(async () => {
      const { data, error } = await createClient().rpc("rollback_image_curation_autoaccept_run", {
        p_run_uid: canary.run_uid,
        p_reason: reasonFor("sealedRule.reason.rollback"),
      });
      if (error) throw error;
      const result = data as { completed?: number; conflicted?: number; failed?: number } | null;
      return t("autoAccept.rollbackResult", {
        completed: result?.completed ?? 0,
        conflicted: result?.conflicted ?? 0,
        failed: result?.failed ?? 0,
      });
    });
  };

  const pendingEligible = eligible.filter((shop) => !shopsByHandle.get(shop.shop)?.enabled);

  return (
    <section className="min-w-0 space-y-3">
      <div>
        <h2 className="font-semibold">{t("sealedRule.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("sealedRule.help")}</p>
      </div>
      {!globalEnabled && (
        <div role="note" className="rounded-lg border border-amber-500/60 bg-amber-500/10 p-3 text-sm">
          {t("sealedRule.globalStopped")}
        </div>
      )}
      {proposal && (
        <div className="min-w-0 space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
          <div className="font-medium">
            {eligible.length
              ? t("sealedRule.proposal", { count: eligible.length, labels: pool.labels, failures: pool.failures })
              : t("sealedRule.proposalBelowBar", { pooled: SEALED_RULE_BAR.pooledLabels })}
          </div>
          <div className="break-words text-xs text-muted-foreground">{t("sealedRule.report", { report: proposal.label_report })}</div>
          {pendingEligible.length > 0 && (
            <Button className="min-h-11 w-full sm:w-auto" disabled={busy} onClick={switchOnAll}>
              <Power className="size-4" />{t("sealedRule.switchOnAll", { count: pendingEligible.length })}
            </Button>
          )}
        </div>
      )}
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input
          type="checkbox"
          className="size-5"
          checked={listUnprinted}
          onChange={(event) => setListUnprinted(event.target.checked)}
        />
        <span>{t("sealedRule.listUnprinted")}</span>
      </label>
      <div className="space-y-2">
        <Label htmlFor="sealed-rule-note">{t("sealedRule.note")}</Label>
        <Textarea
          id="sealed-rule-note"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          className="min-h-16"
          placeholder={t("sealedRule.notePlaceholder")}
        />
      </div>
      {message && <div role="status" className="break-words rounded-lg border bg-muted/30 p-3 text-sm">{message}</div>}
      {board.error && <QueryError error={board.error} onRetry={board.retry} />}
      <div className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {handles.map((handle) => {
          const shop = shopsByHandle.get(handle) ?? null;
          const canaries = board.data?.canaries ?? [];
          const approvals = board.data?.approvals ?? [];
          const enabledAt = shop?.enabled_at ? Date.parse(shop.enabled_at) : Number.NaN;
          const latestCanary = canaries.find((run) =>
            run.source_author_handle === handle && Date.parse(run.started_at) >= enabledAt) ?? null;
          const approved = latestCanary != null && approvals.some((approval) =>
            approval.run_uid === latestCanary.run_uid && Date.parse(approval.recorded_at) >= enabledAt);
          const labels = proposal?.shops.find((entry) => entry.shop === handle) ?? (shop ? storedProofLabels(shop) : null);
          return (
            <ShopCard
              key={handle}
              handle={handle}
              shop={shop}
              labels={labels}
              state={sealedShopState(shop, latestCanary, approvals, canaries)}
              latestCanary={latestCanary}
              approved={approved}
              busy={busy}
              canSwitchOn={proofForHandle(handle) != null}
              onSwitchOn={() => switchOn(handle)}
              onSwitchOff={() => shop && switchOff(shop)}
              onCanary={() => shop && runCanary(shop)}
              onApprove={approve}
              onRollback={rollback}
            />
          );
        })}
      </div>
      {!board.isLoading && handles.length === 0 && (
        <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{t("sealedRule.empty")}</div>
      )}
    </section>
  );
}
