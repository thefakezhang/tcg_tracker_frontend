"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ExternalLink, RefreshCw } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatDateTime } from "@/lib/dates";
import { useTranslation } from "@/lib/i18n";
import { formatJpy, formatUsd } from "@/lib/money";
import { formatMutationError } from "@/lib/mutation-error";
import { sourceLabel } from "@/lib/source-labels";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import {
  ONLINE_SHOP,
  PREFECTURES,
  basketTotals,
  costUsd,
  impliedJpyRate,
  isWorthBuying,
  netUsd,
  offerKey,
  parseShopCode,
  parseShopOffer,
  parseShopSummary,
  quoteShipping,
  readBasket,
  readSettings,
  readTypedShipping,
  roiPct,
  shopUrl,
  surugayaUrl,
  tokyoDay,
  writeBasket,
  writeSettings,
  writeTypedShipping,
  type ShippingQuote,
  type ShopOffer,
  type ShopSettings,
  type ShopSummary,
} from "./surugaya-shops";
import { SURUGAYA_SHOP_PARAM, readUrlParam, writeUrlParam } from "./url-params";
import { QueryError, classifyQueryError, useSupabaseQuery } from "./use-query";

type Translate = ReturnType<typeof useTranslation>["t"];

const AMBER = "text-amber-600 dark:text-amber-400";
const GOOD = "text-emerald-600 dark:text-emerald-400";

function readSelectedShop(): string | null {
  return parseShopCode(readUrlParam(SURUGAYA_SHOP_PARAM));
}

// Suruga-ya shops: the shops whose copies the nightly offer pass read, by what
// is worth buying there, and one shop's copies with a running order total, so a
// one-card order can be filled until it absorbs the shop's shipping (backend
// #3642, docs/surugaya_shops.md). Read-only apart from asking for a shop to be
// read whole; the order itself is placed on Suruga-ya by hand.
export default function SurugayaShopsView() {
  const { t } = useTranslation();
  const [settings, setSettingsState] = useState<ShopSettings>(readSettings);
  const [shop, setShop] = useState<string | null>(readSelectedShop);

  const setSettings = useCallback((patch: Partial<ShopSettings>) => {
    setSettingsState((prev) => {
      const next = { ...prev, ...patch };
      writeSettings(next);
      return next;
    });
  }, []);

  useEffect(() => {
    writeUrlParam(SURUGAYA_SHOP_PARAM, shop);
  }, [shop]);
  useEffect(() => {
    const onPop = () => setShop(readSelectedShop());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const summaries = useSupabaseQuery(
    ["surugaya-shops", settings.feePct, settings.minNetUsd, settings.minRoiPct],
    async () => {
      const { data, error } = await createClient().rpc("surugaya_store_summaries", {
        p_agent_fee_pct: settings.feePct,
        p_min_net_usd: settings.minNetUsd,
        p_min_roi_pct: settings.minRoiPct,
      });
      if (error) throw error;
      return ((data ?? []) as unknown[]).map(parseShopSummary).filter((s): s is ShopSummary => s !== null);
    },
  );

  const selected = shop ? summaries.data?.find((s) => s.store_code === shop) ?? null : null;

  return (
    <div className="flex min-w-0 flex-col gap-4 p-4" data-testid="surugaya-shops-view">
      <header className="flex flex-col gap-1">
        <h1 className="text-lg font-semibold">{t("surugayaShops.title")}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("surugayaShops.intro")}</p>
      </header>
      <SettingsBar settings={settings} onChange={setSettings} />
      {summaries.error ? (
        classifyQueryError(summaries.error) === "schema" ? (
          <p data-testid="surugaya-waiting" className="rounded-md border px-3 py-2 text-sm text-muted-foreground">{t("surugayaShops.waitingForBackend")}</p>
        ) : (
          <QueryError error={summaries.error} onRetry={summaries.retry} />
        )
      ) : shop ? (
        <ShopDetail
          code={shop}
          summary={selected}
          settings={settings}
          onBack={() => setShop(null)}
          onRequested={summaries.retry}
        />
      ) : summaries.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("surugayaShops.loading")}</p>
      ) : (
        <ShopList shops={summaries.data ?? []} settings={settings} onOpen={setShop} />
      )}
    </div>
  );
}

function SettingsBar({ settings, onChange }: { settings: ShopSettings; onChange: (p: Partial<ShopSettings>) => void }) {
  const { t, language } = useTranslation();
  const numberField = (label: string, value: number, key: "feePct" | "minRoiPct" | "minNetUsd", step: number) => (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <Input
        type="number"
        inputMode="decimal"
        min={0}
        step={step}
        className="h-11 w-28 sm:h-8"
        defaultValue={value}
        onBlur={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n) && n >= 0) onChange({ [key]: n });
          else e.target.value = String(value);
        }}
      />
    </label>
  );
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-md border px-3 py-2">
      {numberField(t("surugayaShops.agentFee"), settings.feePct, "feePct", 0.5)}
      {numberField(t("surugayaShops.minRoi"), settings.minRoiPct, "minRoiPct", 5)}
      {numberField(t("surugayaShops.minNet"), settings.minNetUsd, "minNetUsd", 0.5)}
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t("surugayaShops.shipTo")}
        <select
          className="h-11 rounded-md border bg-background px-2 text-sm text-foreground sm:h-8"
          value={settings.prefecture ?? ""}
          onChange={(e) => onChange({ prefecture: e.target.value || null })}
        >
          <option value="">{t("surugayaShops.shipToNone")}</option>
          {PREFECTURES.map((p) => (
            <option key={p.ja} value={p.ja}>{language === "ja" ? p.ja : `${p.en} ${p.ja}`}</option>
          ))}
        </select>
      </label>
      <p className="basis-full text-xs text-muted-foreground">{t("surugayaShops.settingsNote")}</p>
    </div>
  );
}

function ShippingText({ quote, t }: { quote: ShippingQuote; t: Translate }) {
  if (quote.status === "unknown") return <span className="text-muted-foreground">{t("surugayaShops.shippingUnknown")}</span>;
  if (quote.status === "needs_prefecture") {
    return <span className="text-muted-foreground">{t("surugayaShops.shippingRange", { min: formatJpy(quote.minJpy), max: formatJpy(quote.maxJpy) })}</span>;
  }
  return (
    <span className={cn(quote.campaign && GOOD)} title={quote.campaign?.text ?? (quote.approximate ? t("surugayaShops.shippingApproximate") : undefined)}>
      {quote.approximate && "≈"}
      {formatJpy(quote.feeJpy)}
      {quote.source === "typed" && <span className="ml-1 text-xs text-muted-foreground">{t("surugayaShops.shippingTyped")}</span>}
      {quote.campaign && <span className="ml-1 text-xs">{t("surugayaShops.campaign")}</span>}
    </span>
  );
}

function ShopList({ shops, settings, onOpen }: { shops: ShopSummary[]; settings: ShopSettings; onOpen: (code: string) => void }) {
  const { t, language } = useTranslation();
  const [query, setQuery] = useState("");
  const [worthOnly, setWorthOnly] = useState(true);
  const day = tokyoDay();
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return shops.filter((s) => (!worthOnly || s.worth_cards > 0) && (!q || s.store_name.toLowerCase().includes(q) || s.store_code.includes(q)));
  }, [shops, query, worthOnly]);

  const quoteFor = (s: ShopSummary) => quoteShipping({
    shipping: s.shipping,
    campaigns: s.campaigns,
    prefecture: settings.prefecture,
    subtotalJpy: s.worth_asks_jpy,
    typedJpy: readTypedShipping(s.store_code),
    day,
  });
  const stateBadge = (s: ShopSummary) => s.read_request_state && s.read_request_state !== "done"
    ? <Badge variant="outline" className="ml-2">{t(`surugayaShops.read.${s.read_request_state}`)}</Badge>
    : null;

  if (shops.length === 0) return <p className="text-sm text-muted-foreground">{t("surugayaShops.noShops")}</p>;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          className="h-11 w-full max-w-xs sm:h-8"
          placeholder={t("surugayaShops.searchShops")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
          <input type="checkbox" className="size-4" checked={worthOnly} onChange={(e) => setWorthOnly(e.target.checked)} />
          {t("surugayaShops.worthOnlyShops")}
        </label>
        <span className="text-xs text-muted-foreground">{t("surugayaShops.shopCount", { shown: shown.length, total: shops.length })}</span>
      </div>
      <ul className="flex flex-col gap-2 lg:hidden" data-testid="surugaya-shop-cards">
        {shown.map((s) => {
          const quote = quoteFor(s);
          return (
            <li key={s.store_code}>
              <button
                type="button"
                data-testid="surugaya-shop-row"
                aria-label={t("surugayaShops.openShop", { shop: s.store_name })}
                className="flex w-full min-w-0 flex-col gap-1 rounded-md border px-3 py-2 text-left text-sm hover:bg-muted/50"
                onClick={() => onOpen(s.store_code)}
              >
                <span className="flex min-w-0 items-center justify-between gap-2">
                  <span className="truncate font-medium">{s.store_name}</span>
                  <span className={cn("shrink-0 tabular-nums", s.worth_net_usd > 0 && GOOD)}>{formatUsd(s.worth_net_usd)}</span>
                </span>
                <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span>{t("surugayaShops.worthCardsShort", { count: s.worth_cards, asks: formatJpy(s.worth_asks_jpy) })}</span>
                  <span>{t("surugayaShops.shipping")}: <ShippingText quote={quote} t={t} /></span>
                  {stateBadge(s)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="hidden min-w-0 overflow-x-auto rounded-md border lg:block">
        <Table data-testid="surugaya-shop-table">
          <TableHeader>
            <TableRow>
              <TableHead>{t("surugayaShops.shop")}</TableHead>
              <TableHead className="text-right">{t("surugayaShops.worthCards")}</TableHead>
              <TableHead className="text-right">{t("surugayaShops.worthAsks")}</TableHead>
              <TableHead className="text-right">{t("surugayaShops.worthNet")}</TableHead>
              <TableHead>{t("surugayaShops.shipping")}</TableHead>
              <TableHead className="text-right">{t("surugayaShops.copiesRead")}</TableHead>
              <TableHead>{t("surugayaShops.lastRead")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((s) => (
              <TableRow
                key={s.store_code}
                data-testid="surugaya-shop-row"
                tabIndex={0}
                aria-label={t("surugayaShops.openShop", { shop: s.store_name })}
                className="cursor-pointer"
                onClick={() => onOpen(s.store_code)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpen(s.store_code);
                  }
                }}
              >
                <TableCell className="max-w-64">
                  <div className="truncate font-medium">{s.store_name}</div>
                  <div className="text-xs text-muted-foreground">
                    {s.store_code === ONLINE_SHOP ? t("surugayaShops.onlineShopNote") : s.store_code}
                    {stateBadge(s)}
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums">{s.worth_cards}</TableCell>
                <TableCell className="text-right tabular-nums">{formatJpy(s.worth_asks_jpy)}</TableCell>
                <TableCell className={cn("text-right tabular-nums", s.worth_net_usd > 0 && GOOD)}>{formatUsd(s.worth_net_usd)}</TableCell>
                <TableCell className="whitespace-nowrap"><ShippingText quote={quoteFor(s)} t={t} /></TableCell>
                <TableCell className="text-right tabular-nums">{s.copies_read}</TableCell>
                <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                  {s.newest_observed_at ? formatDate(s.newest_observed_at, language) : ""}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function ShopDetail({
  code,
  summary,
  settings,
  onBack,
  onRequested,
}: {
  code: string;
  summary: ShopSummary | null;
  settings: ShopSettings;
  onBack: () => void;
  onRequested: () => void;
}) {
  const { t, language } = useTranslation();
  const offers = useSupabaseQuery(
    ["surugaya-shop-offers", code],
    async () => {
      const { data, error } = await createClient().rpc("surugaya_store_offers", { p_store_code: code });
      if (error) throw error;
      return ((data ?? []) as unknown[]).map(parseShopOffer).filter((o): o is ShopOffer => o !== null);
    },
    { keepPreviousData: false },
  );
  const [chosen, setChosen] = useState<Set<string>>(() => readBasket(code));
  const [typed, setTyped] = useState<number | null>(() => readTypedShipping(code));
  const [worthOnly, setWorthOnly] = useState(true);
  const [query, setQuery] = useState("");
  const [requesting, setRequesting] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);

  const toggle = (key: string) => {
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      writeBasket(code, next);
      return next;
    });
  };
  const clearBasket = () => {
    setChosen(new Set());
    writeBasket(code, new Set());
  };

  const rows = useMemo(() => offers.data ?? [], [offers.data]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((o) => {
      if (worthOnly && !isWorthBuying(o, settings) && !chosen.has(offerKey(o))) return false;
      if (!q) return true;
      return [o.card_name, o.regional_name, o.set_code, o.card_number, o.product_id]
        .some((v) => v?.toLowerCase().includes(q));
    });
  }, [rows, worthOnly, settings, query, chosen]);
  const picked = useMemo(() => rows.filter((o) => chosen.has(offerKey(o))), [rows, chosen]);
  // A ticked copy the latest pass no longer read has sold or moved.
  const gone = chosen.size - picked.length;
  const worthCount = useMemo(() => rows.filter((o) => isWorthBuying(o, settings)).length, [rows, settings]);

  const itemsJpy = picked.reduce((s, o) => s + o.price_jpy, 0);
  const quote = quoteShipping({
    shipping: summary?.shipping ?? null,
    campaigns: summary?.campaigns ?? [],
    prefecture: settings.prefecture,
    subtotalJpy: itemsJpy,
    typedJpy: typed,
    day: tokyoDay(),
  });
  const basket = basketTotals({
    chosen: picked,
    feePct: settings.feePct,
    shippingJpy: quote.status === "known" ? quote.feeJpy : null,
    jpyToUsd: impliedJpyRate(rows),
  });

  const requestRead = async () => {
    setRequesting(true);
    setRequestError(null);
    const { error } = await createClient().rpc("request_surugaya_store_read", { p_store_code: code });
    setRequesting(false);
    if (error) setRequestError(formatMutationError(error));
    else onRequested();
  };

  const name = summary?.store_name ?? code;
  const external = shopUrl(code);
  const state = summary?.read_request_state ?? null;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" className="h-11 sm:h-8" onClick={onBack}>
          <ArrowLeft className="size-4" /> {t("surugayaShops.allShops")}
        </Button>
        <h2 className="text-base font-semibold">{name}</h2>
        {external && (
          <a href={external} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline-offset-2 hover:underline">
            {t("surugayaShops.onSurugaya")} <ExternalLink className="size-3.5" />
          </a>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span>
          {t("surugayaShops.copiesAtShop", { worth: worthCount, total: rows.length })}
          {summary?.listing_read_at
            ? ` · ${t("surugayaShops.readWholeOn", { date: formatDateTime(summary.listing_read_at, language) })}`
            : ` · ${t("surugayaShops.readByOfferPass")}`}
        </span>
        {code !== ONLINE_SHOP && (
          state === "pending" || state === "reading" ? (
            <Badge variant="outline">{t(`surugayaShops.read.${state}`)}</Badge>
          ) : (
            <Button variant="outline" size="sm" className="h-11 sm:h-8" data-testid="surugaya-read-whole" disabled={requesting} onClick={requestRead}>
              <RefreshCw className="size-4" /> {t("surugayaShops.readWhole")}
            </Button>
          )
        )}
        {state === "failed" && <span className={AMBER}>{t("surugayaShops.read.failed")}</span>}
        {requestError && <span role="alert" className="text-destructive">{requestError}</span>}
      </div>
      {code !== ONLINE_SHOP && <p className="text-xs text-muted-foreground">{t("surugayaShops.readWholeNote")}</p>}

      <BasketPanel
        basket={basket}
        quote={quote}
        typed={typed}
        gone={gone}
        onTyped={(yen) => {
          setTyped(yen);
          writeTypedShipping(code, yen);
        }}
        onClear={clearBasket}
        shippingReadAt={summary?.shipping_read_at ?? null}
        campaigns={summary?.campaigns.map((c) => c.text) ?? []}
      />

      <div className="flex flex-wrap items-center gap-3">
        <Input
          className="h-11 w-full max-w-xs sm:h-8"
          placeholder={t("surugayaShops.searchCards")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
          <input type="checkbox" className="size-4" checked={worthOnly} onChange={(e) => setWorthOnly(e.target.checked)} />
          {t("surugayaShops.worthOnlyCopies")}
        </label>
      </div>

      {offers.error ? (
        <QueryError error={offers.error} onRetry={offers.retry} />
      ) : offers.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("surugayaShops.loading")}</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("surugayaShops.noCopies")}</p>
      ) : (
        <OfferTable rows={shown} chosen={chosen} onToggle={toggle} settings={settings} />
      )}

      {basket.count > 0 && (
        <div
          data-testid="surugaya-basket-bar"
          className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-md border bg-background/95 px-3 py-2 text-sm shadow-lg backdrop-blur"
        >
          <span className="font-medium">{t("surugayaShops.orderCount", { count: basket.count })}</span>
          <span className="tabular-nums">
            {t("surugayaShops.total")} {basket.totalJpy === null ? "-" : formatJpy(basket.totalJpy)}
          </span>
          <span className={cn("tabular-nums", basket.netUsd === null ? undefined : basket.netUsd >= 0 ? GOOD : "text-destructive")}>
            {t("surugayaShops.net")} {basket.netUsd === null ? "-" : formatUsd(basket.netUsd)}
          </span>
        </div>
      )}
    </div>
  );
}

function BasketPanel({
  basket,
  quote,
  typed,
  gone,
  onTyped,
  onClear,
  shippingReadAt,
  campaigns,
}: {
  basket: ReturnType<typeof basketTotals>;
  quote: ShippingQuote;
  typed: number | null;
  gone: number;
  onTyped: (yen: number | null) => void;
  onClear: () => void;
  shippingReadAt: string | null;
  campaigns: string[];
}) {
  const { t, language } = useTranslation();
  const line = (label: string, value: React.ReactNode, className?: string) => (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("tabular-nums", className)}>{value}</span>
    </div>
  );
  return (
    <section
      aria-label={t("surugayaShops.order")}
      data-testid="surugaya-basket"
      className="grid gap-3 rounded-md border p-3 text-sm sm:grid-cols-[1fr_1fr]"
    >
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <span className="font-medium">{t("surugayaShops.orderCount", { count: basket.count })}</span>
          {basket.count > 0 && (
            <Button variant="ghost" size="sm" className="h-11 sm:h-7" onClick={onClear}>{t("surugayaShops.clear")}</Button>
          )}
        </div>
        {line(t("surugayaShops.cards"), formatJpy(basket.itemsJpy))}
        {line(t("surugayaShops.agentFeeLine"), formatJpy(basket.feeJpy))}
        {line(t("surugayaShops.shipping"), <ShippingText quote={quote} t={t} />)}
        {line(t("surugayaShops.total"), basket.totalJpy === null ? "-" : formatJpy(basket.totalJpy), "font-medium")}
        {gone > 0 && <p className={cn("text-xs", AMBER)}>{t("surugayaShops.gone", { count: gone })}</p>}
      </div>
      <div className="flex flex-col gap-1">
        {line(t("surugayaShops.totalUsd"), basket.totalUsd === null ? "-" : formatUsd(basket.totalUsd))}
        {line(t("surugayaShops.valueUsd"), formatUsd(basket.valueUsd))}
        {line(
          t("surugayaShops.netAfterShipping"),
          basket.netUsd === null ? "-" : `${formatUsd(basket.netUsd)}${basket.roiPct === null ? "" : ` (${basket.roiPct.toFixed(0)}%)`}`,
          basket.netUsd === null ? undefined : basket.netUsd >= 0 ? GOOD : "text-destructive",
        )}
        {basket.unvalued > 0 && <p className={cn("text-xs", AMBER)}>{t("surugayaShops.unvalued", { count: basket.unvalued })}</p>}
        <label className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          {t("surugayaShops.typeShipping")}
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            step={10}
            className="h-11 w-28 sm:h-8"
            defaultValue={typed ?? ""}
            onBlur={(e) => {
              const raw = e.target.value.trim();
              const n = Number(raw);
              onTyped(raw === "" || !Number.isInteger(n) || n < 0 ? null : n);
            }}
          />
        </label>
        <p className="text-xs text-muted-foreground">
          {shippingReadAt
            ? t("surugayaShops.shippingReadOn", { date: formatDate(shippingReadAt, language) })
            : t("surugayaShops.shippingNotRead")}
        </p>
        {campaigns.map((c) => (
          <p key={c} className={cn("text-xs", GOOD)}>{c}</p>
        ))}
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-2">{t("surugayaShops.orderNote")}</p>
    </section>
  );
}

const BASIS_KEYS = {
  near_mint: "surugayaShops.basis.near_mint",
  rank_c: "surugayaShops.basis.rank_c",
  skipped: "surugayaShops.basis.skipped",
  no_exit: "surugayaShops.basis.no_exit",
} as const;

function OfferTable({
  rows,
  chosen,
  onToggle,
  settings,
}: {
  rows: ShopOffer[];
  chosen: ReadonlySet<string>;
  onToggle: (key: string) => void;
  settings: ShopSettings;
}) {
  const { t } = useTranslation();
  const model = rows.map((o) => {
    const key = offerKey(o);
    return {
      o,
      key,
      picked: chosen.has(key),
      net: netUsd(o, settings.feePct),
      roi: roiPct(o, settings.feePct),
      cost: costUsd(o, settings.feePct),
      worth: isWorthBuying(o, settings),
      href: surugayaUrl(o.listing_url),
      name: o.card_name ?? o.regional_name ?? o.product_id,
    };
  });
  const netClass = (m: (typeof model)[number]) => (m.worth ? GOOD : m.net !== null && m.net < 0 ? "text-destructive" : undefined);
  const valueNote = (o: ShopOffer) => (
    <span className={cn("text-xs text-muted-foreground", o.exit_thin && AMBER)}>
      {o.value_basis ? t(BASIS_KEYS[o.value_basis]) : ""}
      {o.exit_location && ` · ${sourceLabel(o.exit_location)}`}
      {o.exit_sale_count !== null && o.exit_window_days !== null &&
        ` · ${t("surugayaShops.sales", { n: o.exit_sale_count, days: o.exit_window_days })}`}
    </span>
  );
  const pickBox = (m: (typeof model)[number]) => (
    <input
      type="checkbox"
      data-testid="surugaya-pick"
      className="size-5 sm:size-4"
      aria-label={t("surugayaShops.pickCard", { card: m.name })}
      checked={m.picked}
      onChange={() => onToggle(m.key)}
    />
  );
  const listingLink = (m: (typeof model)[number]) => m.href && (
    <a href={m.href} target="_blank" rel="noreferrer" aria-label={t("surugayaShops.openListing", { card: m.name })} className="inline-flex size-11 shrink-0 items-center justify-center text-primary lg:size-8">
      <ExternalLink className="size-4" />
    </a>
  );
  const cardCell = (m: (typeof model)[number]) => (
    <div className="flex min-w-0 items-center gap-2">
      {m.o.image_url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={m.o.image_url} alt="" loading="lazy" className="h-12 w-auto shrink-0 rounded-sm" />
      )}
      <div className="min-w-0">
        <div className="truncate font-medium" title={m.name}>{m.name}</div>
        <div className="truncate text-xs text-muted-foreground">
          {[m.o.set_code, m.o.card_number].filter(Boolean).join(" ")}
          {m.o.card_name && m.o.regional_name && m.o.card_name !== m.o.regional_name && ` · ${m.o.regional_name}`}
        </div>
      </div>
    </div>
  );
  const conditionCell = (o: ShopOffer) => (
    <div className="min-w-0">
      <div className="flex items-center gap-1">
        <Badge variant="outline">{o.condition_code}</Badge>
        {o.stock !== null && o.stock > 1 && <span className="text-xs text-muted-foreground">×{o.stock}</span>}
      </div>
      <div className="truncate text-xs text-muted-foreground" title={o.condition_text}>{o.condition_text}</div>
    </div>
  );
  return (
    <>
      <ul className="flex flex-col gap-2 lg:hidden" data-testid="surugaya-offer-cards">
        {model.map((m) => (
          <li
            key={m.key}
            data-testid="surugaya-offer-row"
            data-state={m.picked ? "selected" : undefined}
            className="flex min-w-0 gap-2 rounded-md border px-2 py-2 text-sm data-[state=selected]:bg-muted/60"
          >
            <label className="flex size-11 shrink-0 items-center justify-center">{pickBox(m)}</label>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              {cardCell(m)}
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                {conditionCell(m.o)}
                <div className="text-right">
                  <div className="tabular-nums">{formatJpy(m.o.price_jpy)}{m.cost !== null && <span className="text-xs text-muted-foreground"> · {formatUsd(m.cost)}</span>}</div>
                  <div className={cn("tabular-nums", netClass(m))}>
                    {m.net === null ? "-" : formatUsd(m.net)}{m.roi !== null && <span className="text-xs"> ({m.roi.toFixed(0)}%)</span>}
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-xs">
                  {m.o.value_usd !== null && <span className="tabular-nums">{t("surugayaShops.value")} {formatUsd(m.o.value_usd)} </span>}
                  {valueNote(m.o)}
                </span>
                {listingLink(m)}
              </div>
            </div>
          </li>
        ))}
      </ul>
      <div className="hidden min-w-0 overflow-x-auto rounded-md border lg:block">
        <Table data-testid="surugaya-offer-table">
          <TableHeader>
            <TableRow>
              <TableHead className="w-10"><span className="sr-only">{t("surugayaShops.pick")}</span></TableHead>
              <TableHead>{t("surugayaShops.card")}</TableHead>
              <TableHead>{t("surugayaShops.condition")}</TableHead>
              <TableHead className="text-right">{t("surugayaShops.price")}</TableHead>
              <TableHead className="text-right">{t("surugayaShops.cost")}</TableHead>
              <TableHead className="text-right">{t("surugayaShops.value")}</TableHead>
              <TableHead className="text-right">{t("surugayaShops.net")}</TableHead>
              <TableHead className="w-10"><span className="sr-only">{t("surugayaShops.listing")}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {model.map((m) => (
              <TableRow key={m.key} data-testid="surugaya-offer-row" data-state={m.picked ? "selected" : undefined}>
                <TableCell>{pickBox(m)}</TableCell>
                <TableCell className="min-w-48 max-w-80">{cardCell(m)}</TableCell>
                <TableCell className="max-w-40">{conditionCell(m.o)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatJpy(m.o.price_jpy)}</TableCell>
                <TableCell className="text-right tabular-nums">{m.cost === null ? "-" : formatUsd(m.cost)}</TableCell>
                <TableCell className="text-right">
                  <div className="tabular-nums">{m.o.value_usd === null ? "-" : formatUsd(m.o.value_usd)}</div>
                  {valueNote(m.o)}
                </TableCell>
                <TableCell className={cn("text-right tabular-nums", netClass(m))}>
                  <div>{m.net === null ? "-" : formatUsd(m.net)}</div>
                  <div className="text-xs">{m.roi === null ? "" : `${m.roi.toFixed(0)}%`}</div>
                </TableCell>
                <TableCell>{listingLink(m)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
