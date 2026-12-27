// Sealed rule-based auto-approval (backend #3401, migration 000728): the
// per-shop switch, its proof, and the operator canary.
//
// The database is the authority on every gate here. configure_sealed_rule_shop
// refuses a switch-on without proof meeting the bar frozen on backend #3220,
// approve_sealed_rule_canary refuses anything but a clean canary of the live
// rule since the shop was switched on, and the scheduled mode runs a shop only
// after an approval that is still clean. This module mirrors those rules only
// to decide what the panel offers and how it words it; it never stands in for
// them.

/** The held-out label bar a shop must meet to be switched on (backend #3220). */
export const SEALED_RULE_BAR = {
  labels: 60,
  sheets: 10,
  pooledLabels: 381,
} as const;

/** The most reads an operator canary may promote (run_sealed_rule_autoaccept). */
export const SEALED_RULE_CANARY_MAX = 10;

/** The shortest reason configure_sealed_rule_shop and approve_sealed_rule_canary accept. */
export const SEALED_RULE_REASON_MIN = 10;

/** Default caps, the same as configure_sealed_rule_shop's own defaults. */
export const SEALED_RULE_DEFAULT_PER_RUN_CAP = 50;
export const SEALED_RULE_DEFAULT_DAILY_CAP = 150;

/** The leaf param a proposal link carries: `?view=auto-accept&sealedProof=<base64url JSON>`. */
export const SEALED_PROOF_PARAM = "sealedProof";

/** One shop's held-out label counts, as the operator's label report attests them. */
export interface SealedShopLabels {
  shop: string;
  labels: number;
  sheets: number;
  failures: number;
}

/** A proposal to switch shops on, read from a link: per-shop counts plus the pool and its report. */
export interface SealedProofProposal {
  label_report: string;
  shops: SealedShopLabels[];
}

/** The proof document configure_sealed_rule_shop stores and checks. */
export interface SealedShopProof {
  labels: number;
  sheets: number;
  failures: number;
  pooled_labels: number;
  pooled_failures: number;
  label_report: string;
}

/** A row of image_curation_sealed_rule_shops. */
export interface SealedRuleShop {
  source_author_handle: string;
  enabled: boolean;
  admit_unobserved_condition: boolean;
  rule_version: string;
  per_run_cap: number;
  daily_cap: number;
  enabled_at: string | null;
  proof: Record<string, unknown> | null;
  paused_at: string | null;
  paused_reason: string | null;
  updated_at: string;
}

/** A sealed-rule canary run, from image_curation_autoaccept_runs. */
export interface SealedCanaryRun {
  run_uid: string;
  source_author_handle: string | null;
  status: "running" | "completed" | "failed";
  started_at: string;
  summary: Record<string, unknown>;
  rolled_back: boolean;
}

/** A canary_approval event, from image_curation_sealed_rule_shop_events. */
export interface SealedCanaryApproval {
  source_author_handle: string;
  run_uid: string;
  recorded_at: string;
}

const SHOP_HANDLE = /^[A-Za-z0-9_]{1,64}$/;
const MAX_SHOPS = 50;

const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 1_000_000 ? value : null;

function decodeBase64Url(value: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Encode a proposal for a link; the inverse of parseSealedProofParam. */
export function encodeSealedProofParam(proposal: SealedProofProposal): string {
  const bytes = new TextEncoder().encode(JSON.stringify(proposal));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * The proposal a link carries, or null when absent or malformed. Fails closed:
 * one bad shop entry, a repeated shop or a missing report discards the whole
 * proposal rather than switching on a partial set under a pool it no longer
 * describes.
 */
export function parseSealedProofParam(value: string | null | undefined): SealedProofProposal | null {
  const text = value ? decodeBase64Url(value.trim()) : null;
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const doc = raw as Record<string, unknown>;
  const report = typeof doc.label_report === "string" ? doc.label_report.trim() : "";
  if (report.length < 5 || report.length > 500) return null;
  if (!Array.isArray(doc.shops) || doc.shops.length === 0 || doc.shops.length > MAX_SHOPS) return null;
  const seen = new Set<string>();
  const shops: SealedShopLabels[] = [];
  for (const entry of doc.shops) {
    if (!entry || typeof entry !== "object") return null;
    const row = entry as Record<string, unknown>;
    const shop = typeof row.shop === "string" ? row.shop : "";
    const labels = count(row.labels);
    const sheets = count(row.sheets);
    const failures = count(row.failures);
    if (!SHOP_HANDLE.test(shop) || seen.has(shop) || labels == null || sheets == null || failures == null) return null;
    seen.add(shop);
    shops.push({ shop, labels, sheets, failures });
  }
  return { label_report: report, shops };
}

/** Whether one shop's own counts meet the per-shop bar. */
export function shopMeetsBar(labels: SealedShopLabels): boolean {
  return labels.labels >= SEALED_RULE_BAR.labels
    && labels.sheets >= SEALED_RULE_BAR.sheets
    && labels.failures === 0;
}

/**
 * The pool a set of shops would be switched on under: every label and failure
 * of the shops in it. The bar's pool is "the shops to be switched on", so it is
 * computed from exactly that set, never from every shop the report names.
 */
export function pooledCounts(shops: readonly SealedShopLabels[]): { labels: number; failures: number } {
  return shops.reduce(
    (pool, shop) => ({ labels: pool.labels + shop.labels, failures: pool.failures + shop.failures }),
    { labels: 0, failures: 0 },
  );
}

/**
 * The shops a proposal can switch on together: those meeting the per-shop bar,
 * provided their pool clears 381 with no failure; otherwise none.
 */
export function eligibleShops(proposal: SealedProofProposal): SealedShopLabels[] {
  const eligible = proposal.shops.filter(shopMeetsBar);
  const pool = pooledCounts(eligible);
  return pool.labels >= SEALED_RULE_BAR.pooledLabels && pool.failures === 0 ? eligible : [];
}

/** The proof document for one shop switched on as part of a pool. */
export function proofFor(
  shop: SealedShopLabels,
  pool: { labels: number; failures: number },
  labelReport: string,
): SealedShopProof {
  return {
    labels: shop.labels,
    sheets: shop.sheets,
    failures: shop.failures,
    pooled_labels: pool.labels,
    pooled_failures: pool.failures,
    label_report: labelReport,
  };
}

/** A stored proof read back as counts, or null when it does not carry them. */
export function storedProofLabels(shop: SealedRuleShop): SealedShopLabels | null {
  const proof = shop.proof;
  if (!proof) return null;
  const labels = count(proof.labels);
  const sheets = count(proof.sheets);
  const failures = count(proof.failures);
  if (labels == null || sheets == null || failures == null) return null;
  return { shop: shop.source_author_handle, labels, sheets, failures };
}

/** A stored proof as a document configure_sealed_rule_shop accepts again, or null. */
export function storedProof(shop: SealedRuleShop): SealedShopProof | null {
  const proof = shop.proof;
  const labels = storedProofLabels(shop);
  if (!proof || !labels) return null;
  const pooledLabels = count(proof.pooled_labels);
  const pooledFailures = count(proof.pooled_failures);
  const report = typeof proof.label_report === "string" ? proof.label_report : "";
  if (pooledLabels == null || pooledFailures == null || report.trim().length < 5) return null;
  return proofFor(labels, { labels: pooledLabels, failures: pooledFailures }, report);
}

const summaryNumber = (summary: Record<string, unknown>, key: string) =>
  typeof summary[key] === "number" ? summary[key] as number : 0;

export interface CanaryCounts {
  promoted: number;
  failed: number;
  stale: number;
  capped: number;
}

export function canaryCounts(run: SealedCanaryRun): CanaryCounts {
  return {
    promoted: summaryNumber(run.summary, "promoted"),
    failed: summaryNumber(run.summary, "failed"),
    stale: summaryNumber(run.summary, "stale"),
    capped: summaryNumber(run.summary, "capped"),
  };
}

/**
 * Whether a canary can be approved, mirroring sealed_rule_canary_run_clean:
 * completed since the shop was switched on, at least one read promoted, none
 * failed or stale, and not rolled back. The database rechecks all of it.
 */
export function canaryApprovable(run: SealedCanaryRun, shop: SealedRuleShop): boolean {
  if (!shop.enabled || !shop.enabled_at) return false;
  if (run.status !== "completed" || run.rolled_back) return false;
  if (Date.parse(run.started_at) < Date.parse(shop.enabled_at)) return false;
  const counts = canaryCounts(run);
  return counts.promoted > 0 && counts.failed === 0 && counts.stale === 0;
}

export type SealedShopState =
  | "not_configured"
  | "off"
  | "paused"
  | "needs_canary"
  | "needs_approval"
  | "armed";

/**
 * Where a shop stands. "armed" means the scheduled step will run it: switched
 * on, with an approval since it was switched on whose canary is still clean
 * (sealed_rule_shop_canary_passed).
 */
export function sealedShopState(
  shop: SealedRuleShop | null,
  latestCanary: SealedCanaryRun | null,
  approvals: readonly SealedCanaryApproval[],
  canaries: readonly SealedCanaryRun[],
): SealedShopState {
  if (!shop) return "not_configured";
  if (!shop.enabled) return shop.paused_at ? "paused" : "off";
  const enabledAt = shop.enabled_at ? Date.parse(shop.enabled_at) : Number.NaN;
  const armed = approvals.some((approval) => {
    if (approval.source_author_handle !== shop.source_author_handle) return false;
    if (!(Date.parse(approval.recorded_at) >= enabledAt)) return false;
    const run = canaries.find((candidate) => candidate.run_uid === approval.run_uid);
    return run != null && canaryApprovable(run, shop);
  });
  if (armed) return "armed";
  if (latestCanary && canaryApprovable(latestCanary, shop)) return "needs_approval";
  return "needs_canary";
}

export function parseSealedRuleShop(raw: unknown): SealedRuleShop | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.source_author_handle !== "string" || typeof row.enabled !== "boolean") return null;
  return {
    source_author_handle: row.source_author_handle,
    enabled: row.enabled,
    admit_unobserved_condition: row.admit_unobserved_condition === true,
    rule_version: typeof row.rule_version === "string" ? row.rule_version : "",
    per_run_cap: typeof row.per_run_cap === "number" ? row.per_run_cap : SEALED_RULE_DEFAULT_PER_RUN_CAP,
    daily_cap: typeof row.daily_cap === "number" ? row.daily_cap : SEALED_RULE_DEFAULT_DAILY_CAP,
    enabled_at: typeof row.enabled_at === "string" ? row.enabled_at : null,
    proof: row.proof && typeof row.proof === "object" ? row.proof as Record<string, unknown> : null,
    paused_at: typeof row.paused_at === "string" ? row.paused_at : null,
    paused_reason: typeof row.paused_reason === "string" ? row.paused_reason : null,
    updated_at: typeof row.updated_at === "string" ? row.updated_at : "",
  };
}

export function parseSealedCanaryRun(raw: unknown, rolledBack: ReadonlySet<string>): SealedCanaryRun | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.run_uid !== "string" || typeof row.started_at !== "string") return null;
  return {
    run_uid: row.run_uid,
    source_author_handle: typeof row.source_author_handle === "string" ? row.source_author_handle : null,
    status: row.status === "running" || row.status === "failed" ? row.status : "completed",
    started_at: row.started_at,
    summary: row.summary && typeof row.summary === "object" ? row.summary as Record<string, unknown> : {},
    rolled_back: rolledBack.has(row.run_uid),
  };
}

export function parseSealedCanaryApproval(raw: unknown): SealedCanaryApproval | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const evidence = row.evidence && typeof row.evidence === "object" ? row.evidence as Record<string, unknown> : {};
  if (typeof row.source_author_handle !== "string" || typeof row.recorded_at !== "string") return null;
  if (typeof evidence.run_uid !== "string") return null;
  return { source_author_handle: row.source_author_handle, run_uid: evidence.run_uid, recorded_at: row.recorded_at };
}
