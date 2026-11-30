"use client";

import { useMemo, useState } from "react";
import { ArrowRight, Search, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { selectAllByIds } from "@/lib/supabase/select-all";
import { selectDistinct } from "@/lib/supabase/select-distinct";
import { uidOrParts } from "@/lib/card-search";
import { useTranslation } from "@/lib/i18n";
import { useSupabaseQuery, QueryError } from "./use-query";
import { useDebouncedValue } from "./use-card-data";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { MtgPrintingBadges } from "./MtgPrintingBadges";
import { UidChip } from "./UidChip";

// MTG match memory (backend docs/match_memory.md, "MTG match memory", #2113).
//
// A row remembers "this source, writing a listing this way, means this card",
// keyed on the MTG queue identity (source, name, set_code, card_number,
// art_type, foil_type, misc_info, language, is_foil). Match Review writes a row
// on every confirm, and the populate reads it before its own inference, so a
// wrong row keeps routing that listing to the wrong card until it is removed.
// This tab is where it is removed; without it the only undo was SQL.
//
// Rows are added by confirming in Match Review, not here: a row typed by hand
// would have to spell the parser's tuple exactly to ever be read.
// See docs/card_index_matches.md.

export const MTG_MATCH_PAGE = 200;

export interface MtgMatchTarget {
  card_uid: string;
  regional_name: string;
  set_code: string;
  card_number: string;
  misc_info: string | null;
  language: string | null;
  is_foil: boolean | null;
  foil_type: string | null;
}

export interface MtgMatch {
  match_id: number;
  source: string;
  name: string;
  set_code: string;
  card_number: string;
  art_type: string;
  foil_type: string;
  misc_info: string;
  language: string;
  is_foil: boolean;
  card_uid: string;
  note: string | null;
  updated_at: string | null;
  target: MtgMatchTarget | null;
}

const MATCH_COLS =
  "match_id, source, name, set_code, card_number, art_type, foil_type, misc_info, language, is_foil, card_uid, note, updated_at";
const TARGET_COLS = "card_uid, regional_name, set_code, card_number, misc_info, language, is_foil, foil_type";

// The search box matches the reported name, set or number, or the target's
// card uid (full, or the 8-hex prefix the target chip shows), so pasting a
// card's uid lists every memory row that routes to it.
export function mtgMatchSearchFilter(term: string): string | null {
  const s = term.trim();
  if (!s) return null;
  // Commas and parentheses delimit PostgREST's or() syntax.
  const safe = s.replace(/[%,()]/g, " ");
  return [
    `name.ilike.%${safe}%`,
    `set_code.ilike.%${safe}%`,
    `card_number.ilike.%${safe}%`,
    ...uidOrParts(s, "card_uid"),
  ].join(",");
}

export async function fetchMtgMatches(
  search: string,
  source: string,
  limit: number,
): Promise<{ matches: MtgMatch[]; total: number }> {
  const supabase = createClient();
  const filter = mtgMatchSearchFilter(search);
  const page = (from: number, to: number, withCount: boolean) => {
    let q = supabase
      .from("mtg_card_matches")
      .select(MATCH_COLS, withCount ? { count: "exact" } : undefined)
      .order("name")
      .order("match_id")
      .range(from, to);
    if (source) q = q.eq("source", source);
    if (filter) q = q.or(filter);
    return q;
  };
  // Read page by page up to `limit`, advancing by the rows actually returned:
  // a single .range() past the PostgREST row cap would come back short with no
  // error (see lib/supabase/select-all.ts). (name, match_id) is a total order.
  const rows: Omit<MtgMatch, "target">[] = [];
  const seen = new Set<number>();
  let read = 0;
  let total = 0;
  while (read < limit) {
    const { data, error, count } = await page(read, Math.min(limit, read + MTG_MATCH_PAGE) - 1, read === 0);
    if (error) throw error;
    if (read === 0) total = count ?? 0;
    const got = (data ?? []) as unknown as Omit<MtgMatch, "target">[];
    if (got.length === 0) break;
    read += got.length;
    // A confirm landing between two page reads shifts the offsets, so a row
    // can come back twice; it is listed once.
    for (const r of got) {
      if (seen.has(r.match_id)) continue;
      seen.add(r.match_id);
      rows.push(r);
    }
  }
  // One definition per uid, so the read is bounded by the page, not the data.
  const targets = await selectAllByIds<MtgMatchTarget>(
    rows.map((r) => r.card_uid),
    ["card_uid"],
    (chunk) => supabase.from("mtg_card_definitions_v").select(TARGET_COLS).in("card_uid", chunk),
  );
  const byUid = new Map(targets.map((d) => [d.card_uid, d]));
  return {
    matches: rows.map((r) => ({ ...r, target: byUid.get(r.card_uid) ?? null })),
    total: Math.max(total, rows.length),
  };
}

export function fetchMtgMatchSources(): Promise<string[]> {
  const supabase = createClient();
  return selectDistinct(() => supabase.from("mtg_card_matches").select("source"), "source");
}

// The parts of a reported tuple worth reading. The parser's defaults
// (NON_FULL_ART, STANDARD, UNKNOWN) say nothing, and language and finish are
// shown as badges; a treatment word on a non-foil listing is kept, because it
// is part of what the source wrote.
export function reportedCrumbs(m: Pick<MtgMatch, "set_code" | "card_number" | "art_type" | "foil_type" | "misc_info" | "is_foil">): string[] {
  const out = [m.set_code, m.card_number];
  if (m.art_type && m.art_type !== "NON_FULL_ART") out.push(m.art_type);
  if (!m.is_foil && m.foil_type && m.foil_type !== "STANDARD") out.push(m.foil_type);
  if (m.misc_info && m.misc_info !== "UNKNOWN") out.push(m.misc_info);
  return out.filter(Boolean);
}

function targetCrumbs(c: MtgMatchTarget): string[] {
  return [c.set_code, c.card_number, c.misc_info].filter(
    (p): p is string => !!p && p !== "UNKNOWN",
  );
}

export default function MtgMatchesTab() {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("");
  const [limit, setLimit] = useState(MTG_MATCH_PAGE);
  const debounced = useDebouncedValue(search, 300);
  const { data, error, isLoading, isValidating, retry } = useSupabaseQuery(
    ["mtg-matches", debounced, source, limit],
    () => fetchMtgMatches(debounced, source, limit),
  );
  const { data: sourceData, retry: retrySources } = useSupabaseQuery(["mtg-match-sources"], fetchMtgMatchSources);
  const matches = useMemo(() => data?.matches ?? [], [data]);
  const total = data?.total ?? 0;
  const sources = sourceData ?? [];

  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<number | null>(null);
  const [removeErr, setRemoveErr] = useState<string | null>(null);

  function pickSource(s: string) {
    setSource(s);
    setLimit(MTG_MATCH_PAGE);
  }

  async function remove(id: number) {
    setBusy(true);
    setRemoveErr(null);
    const { error: e } = await createClient().rpc("card_index_remove_mtg_match", { p_match_id: id });
    setBusy(false);
    setConfirming(null);
    if (e) {
      // Forgetting is the whole point of the tab; a silent failure would leave
      // the operator believing a wrong match was unlearned while it still routes.
      setRemoveErr(e.message);
      return;
    }
    retry();
    retrySources();
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {data && !error && (
          <span className="text-sm text-muted-foreground" data-testid="mtg-matches-count">
            {matches.length < total
              ? t("matches.countOf", { shown: matches.length.toLocaleString(), total: total.toLocaleString() })
              : t("matches.count", { n: total.toLocaleString() })}
          </span>
        )}
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-8"
            placeholder={t("matches.search")}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(MTG_MATCH_PAGE);
            }}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t("matches.hint")}</p>

      {sources.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant={source === "" ? "default" : "outline"}
            size="sm"
            className="h-7 px-2.5 text-xs"
            onClick={() => pickSource("")}
          >
            {t("matches.allSources")}
          </Button>
          {sources.map((s) => (
            <Button
              key={s}
              variant={source === s ? "default" : "outline"}
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() => pickSource(s === source ? "" : s)}
            >
              {s}
            </Button>
          ))}
        </div>
      )}

      {removeErr && (
        <p role="alert" className="text-xs text-destructive">
          {removeErr}
        </p>
      )}

      {error ? (
        <QueryError onRetry={retry} />
      ) : matches.length === 0 && (isLoading || !data) ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : matches.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("matches.empty")}</p>
      ) : (
        <div className="rounded-md border">
          <div className="hidden border-b bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground md:grid md:grid-cols-[8rem_minmax(0,1fr)_minmax(0,1fr)_5rem] md:gap-x-3">
            <span>{t("matches.colSource")}</span>
            <span>{t("matches.colReported")}</span>
            <span>{t("matches.colCard")}</span>
            <span />
          </div>
          <ul>
            {matches.map((m) => (
              <li
                key={m.match_id}
                data-testid="mtg-match-row"
                className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 border-b px-3 py-2 text-sm [grid-template-areas:'source_action'_'reported_reported'_'target_target'] last:border-0 md:grid-cols-[8rem_minmax(0,1fr)_minmax(0,1fr)_5rem] md:items-center md:[grid-template-areas:'source_reported_target_action']"
              >
                <div className="min-w-0 self-center [grid-area:source]">
                  <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium">{m.source}</span>
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 [grid-area:reported]" title={m.note ?? undefined}>
                  <span className="font-medium break-words">{m.name}</span>
                  <span className="text-xs text-muted-foreground">{reportedCrumbs(m).join(" · ")}</span>
                  <MtgPrintingBadges card={m} />
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 [grid-area:target]">
                  <ArrowRight className="size-3.5 shrink-0 text-muted-foreground md:hidden" aria-hidden />
                  {m.target ? (
                    <>
                      <span className="font-medium break-words">{m.target.regional_name}</span>
                      <span className="text-xs text-muted-foreground">{targetCrumbs(m.target).join(" · ")}</span>
                      <MtgPrintingBadges card={m.target} />
                      <UidChip uid={m.target.card_uid} />
                    </>
                  ) : (
                    <span className="text-xs text-muted-foreground">{t("matches.targetMissing")}</span>
                  )}
                </div>
                <div className="flex justify-end self-center [grid-area:action]">
                  {confirming === m.match_id ? (
                    <Button
                      variant="destructive"
                      size="sm"
                      className="h-11 md:h-8"
                      disabled={busy}
                      onClick={() => remove(m.match_id)}
                      data-testid="mtg-match-confirm-remove"
                    >
                      {t("matches.confirmRemove")}
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-11 md:size-8"
                      disabled={busy}
                      onClick={() => setConfirming(m.match_id)}
                      title={t("matches.remove")}
                      aria-label={t("matches.remove")}
                      data-testid="mtg-match-remove"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!error && matches.length > 0 && matches.length < total && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" disabled={isValidating} onClick={() => setLimit((n) => n + MTG_MATCH_PAGE)}>
            {t("cardIndex.loadMore", { n: Math.min(MTG_MATCH_PAGE, total - matches.length).toLocaleString() })}
          </Button>
        </div>
      )}
    </div>
  );
}
