// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CardBrowser from "./CardBrowser";

const mocks = vi.hoisted(() => ({
  useCardData: vi.fn(),
  // GameProvider exposes React's stable state setter across renders.
  setPsaMode: vi.fn(),
  refetch: vi.fn(),
  from: vi.fn(),
  queryResolved: vi.fn(),
  tcgResult: { data: [] as Record<string, unknown>[], error: null as unknown },
  collectrResult: { data: [] as Record<string, unknown>[], error: null as unknown },
  useEnglishCounterparts: vi.fn(),
  language: "en" as "en" | "ja",
  activeGame: "pokemon" as "pokemon" | "mtg" | "pokemon_sealed",
  // A stable object, as the real hook's state is between loads.
  laneOptions: {
    entry: [{ source: "surugaya", region: "JP" }, { source: "tcgplayer", region: "NA" }],
    // Surugaya is an exit too (its buylist), as it is on cloud: picking it to
    // buy at must never make it the exit (#2927).
    exit: [
      { source: "130point", region: "NA" },
      { source: "cardladder", region: "NA" },
      { source: "cardrush", region: "JP" },
      { source: "surugaya", region: "JP" },
    ],
  },
  // MTG's shop filter options, per side (we buy at "sell", sell to "buy").
  cardSources: { sell: ["cardkingdom_mtg"], buy: ["cardkingdom_mtg", "expedition_gaming"] },
}));
const translate = (key: string, values?: Record<string, string | number>) => {
  if (values?.message) return `${key}: ${values.message}`;
  if (key.startsWith("marketEvidence.") && values) {
    return `${key} ${Object.values(values).join(" ")}`;
  }
  return key;
};

vi.mock("@/lib/i18n", () => ({ useTranslation: () => ({ t: translate }) }));
vi.mock("./LanguageContext", () => ({ useLanguage: () => ({ language: mocks.language }) }));
vi.mock("./GameContext", () => ({
  useGame: () => ({ activeGame: mocks.activeGame, psaMode: "psa", setPsaMode: mocks.setPsaMode }),
}));
vi.mock("./ExitBasisContext", () => ({
  useExitBasis: () => ({ exitPercentile: "p25", setExitPercentile: vi.fn() }),
}));
vi.mock("./CurrencyContext", () => ({
  useCurrency: () => ({
    displayCurrency: "none",
    convertPrice: (price: number) => ({ price, symbol: "$" }),
  }),
}));
vi.mock("./HeaderContext", () => ({ useHeader: () => ({ setHeaderActions: vi.fn() }) }));
vi.mock("./use-card-data", async () => {
  const { pokemonVariantLabel } = await import("@/lib/pokemon-variant");
  return {
    useAvailableCardSources: () => mocks.cardSources,
    useLaneSourceOptions: () => mocks.laneOptions,
    useCardData: mocks.useCardData,
    getCardDisplayName: (card: { regional_name: string; english_name?: string | null }, language: "en" | "ja") =>
      language === "en" && card.english_name ? card.english_name : card.regional_name,
    cardVariant: pokemonVariantLabel,
  };
});
// The mock forwards the real selection contract. An earlier version passed only
// the row, so grid tiles rendered here could never be selected and the tests
// could not see that grid mode had no selection at all.
vi.mock("./data-table", () => ({
  DataTable: ({ viewMode, data, columns, renderGridItem, sorting, rowSelection, onRowSelectionChange, getRowId }: { viewMode: "list" | "grid"; data: unknown[]; columns: { id?: string; cell?: unknown }[]; renderGridItem: (row: unknown, selection?: { selected: boolean; toggle: (value?: boolean) => void }) => React.ReactNode; sorting: { id: string; desc: boolean }[]; rowSelection?: Record<string, boolean>; onRowSelectionChange?: (next: Record<string, boolean>) => void; getRowId?: (row: unknown, index: number) => string }) => {
    const nameCell = columns.find((column) => column.id === "regional_name")?.cell;
    return (
      <div data-testid="browse-table" data-count={data.length} data-view-mode={viewMode} data-sort={`${sorting[0]?.id}:${sorting[0]?.desc ? "desc" : "asc"}`}>
        browse table
        {viewMode === "list" && typeof nameCell === "function"
          ? data.map((row, index) => (
              <div key={index}>{nameCell({ row: { original: row } })}</div>
            ))
          : null}
        {viewMode === "grid" ? data.map((row, index) => {
          const id = getRowId ? getRowId(row, index) : String(index);
          const selection = onRowSelectionChange
            ? {
                selected: !!rowSelection?.[id],
                toggle: (value?: boolean) => onRowSelectionChange({
                  ...(rowSelection ?? {}),
                  [id]: value ?? !rowSelection?.[id],
                }),
              }
            : undefined;
          return <div key={index}>{renderGridItem(row, selection)}</div>;
        }) : null}
      </div>
    );
  },
}));
vi.mock("./DecisionActions", () => ({ DecisionActions: () => <div><button>decision.watch</button><button aria-label="decision.dismissOpportunity" /></div> }));
vi.mock("./opportunity-exposures", () => ({ browserOpportunityPayloads: () => [], recordOpportunityExposures: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./DecisionWatchlist", () => ({ default: () => <div>watchlist surface</div> }));
vi.mock("./AddToPlanAction", () => ({ AddToPlanAction: ({ cards }: { cards: { id: number; name: string }[] }) => <button>add to plan ({cards.map((c) => c.name).join(", ")})</button> }));
vi.mock("./CardDetailModal", () => ({
  default: ({ card, open, onClose }: { card: { card: { card_id: string } } | null; open: boolean; onClose: () => void }) => open ? (
    <div role="dialog" aria-label="card detail">
      <span>{card?.card.card_id}</span>
      <button type="button" onClick={onClose}>close detail</button>
    </div>
  ) : null,
}));
vi.mock("./english-counterpart", () => ({
  EnglishCounterpartPanel: () => <div data-testid="counterpart-leak">counterpart leak</div>,
  isJapanesePokemonCard: () => true,
  useEnglishCounterparts: mocks.useEnglishCounterparts,
}));
vi.mock("./owned-inventory", () => ({
  ownedInventoryKey: ({ game, cardId }: { game: string; cardId?: string | number | null }) =>
    `${game}:${cardId ?? ""}`,
  useOwnedInventoryCounts: () => new Map(),
}));
// The observation lookup builds a Supabase client on mount; this suite has no
// Supabase env, so stub it like the owned-count hook above.
vi.mock("./card-observations", () => ({ useCardObservations: () => new Map() }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ from: mocks.from }),
}));

afterEach(cleanup);

beforeEach(() => {
  mocks.setPsaMode.mockReset();
  mocks.refetch.mockReset();
  mocks.from.mockReset();
  mocks.queryResolved.mockReset();
  mocks.tcgResult = { data: [], error: null };
  mocks.collectrResult = { data: [], error: null };
  mocks.useEnglishCounterparts.mockReset();
  mocks.useEnglishCounterparts.mockReturnValue({
    byCardId: new Map(),
    isLoading: false,
    error: undefined,
  });
  mocks.language = "en";
  mocks.activeGame = "pokemon";
  mocks.from.mockImplementation((table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "in", "eq"]) {
      builder[method] = vi.fn(() => builder);
    }
    builder.then = (
      onFulfilled: (value: unknown) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => Promise.resolve(
      table === "pokemon_tcgplayer_market" ? mocks.tcgResult : mocks.collectrResult,
    ).then((value) => {
      mocks.queryResolved(table);
      return onFulfilled(value);
    }, onRejected);
    return builder;
  });
  mocks.useCardData.mockReturnValue({
    data: [{
      key: "42:10",
      card: { card_id: "42", regional_name: "カード", english_name: "Card", set_code: "SV-P", card_number: "124", misc_info: null, image_url: null },
      psaGrade: 10,
      prices: { highestBuy: null, lowestSell: null },
      roi: null,
      signal: null,
    }], loading: false, error: null, availableTiers: [1], totalCount: 1,
    refetch: mocks.refetch, refresh: vi.fn(),
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockReturnValue({ matches: false }),
  });
});

describe("CardBrowser surfaces", () => {
  it("does not fetch or render English counterpart data in ordinary browsing", async () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);

    render(<CardBrowser />);

    await waitFor(() => expect(screen.getByTestId("browse-table").getAttribute("data-view-mode")).toBe("grid"));
    expect(mocks.useEnglishCounterparts).not.toHaveBeenCalled();
    expect(screen.queryByTestId("counterpart-leak")).toBeNull();
  });

  it("exposes independent inclusive Japanese-exclusivity toggles and defaults to all cards", () => {
    render(<CardBrowser />);

    expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      japanExclusivity: new Set(),
    }));
    const artwork = screen.getByRole("button", { name: "cardBrowser.jpExclusiveArtwork" });
    const stamps = screen.getByRole("button", { name: "cardBrowser.jpExclusiveStamps" });
    expect(artwork.getAttribute("aria-pressed")).toBe("false");
    expect(stamps.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(artwork);
    expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      japanExclusivity: new Set(["artwork"]),
    }));
    fireEvent.click(stamps);
    expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      japanExclusivity: new Set(["artwork", "stamps"]),
    }));
    expect(screen.queryByTestId("japan-exclusive-master-list-download")).toBeNull();
  });

  it("gates the browse on sold evidence only when asked, and defaults to off", () => {
    // The exit leg decides whether an ROI is evidence or arithmetic over a
    // guess. Collectr and PriceCharting are `valuation` and are the exit on
    // the great majority of Pokemon rows, so this must default OFF - turning
    // it on by default would silently hide most of the catalog.
    render(<CardBrowser />);

    expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      soldEvidenceOnly: false,
    }));

    fireEvent.click(screen.getByRole("button", { name: "cardBrowser.soldEvidenceOnly" }));
    expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      soldEvidenceOnly: true,
    }));

    fireEvent.click(screen.getByRole("button", { name: "cardBrowser.soldEvidenceOnly" }));
    expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      soldEvidenceOnly: false,
    }));
  });

  it("defaults the opportunity display to highest ROI first", () => {
    render(<CardBrowser />);

    expect(screen.getByTestId("browse-table").getAttribute("data-sort")).toBe("roi:desc");
  });

  it("switches from Browse to Watchlist without changing the hook count", () => {
    render(<CardBrowser />);
    expect(screen.getByText("browse table")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "decision.watchlist" }));

    expect(screen.getByText("watchlist surface")).toBeTruthy();
  });

  it("defaults phones to the grid with Watch and optional Dismiss on every card", async () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);

    render(<CardBrowser />);

    await waitFor(() => expect(screen.getByTestId("browse-table").getAttribute("data-view-mode")).toBe("grid"));
    expect(screen.getByText("124/SV-P")).toBeTruthy();
    expect(screen.getByRole("button", { name: "decision.watch" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "decision.dismissOpportunity" })).toBeTruthy();
  });

  it.each([
    { viewport: "desktop", width: 1440, mobile: false, language: "en", expectedName: "Card" },
    { viewport: "desktop", width: 1440, mobile: false, language: "ja", expectedName: "カード" },
    { viewport: "phone", width: 390, mobile: true, language: "en", expectedName: "Card" },
    { viewport: "phone", width: 390, mobile: true, language: "ja", expectedName: "カード" },
  ] as const)("renders the same typed projection for compound and residual payloads on $viewport in $language", async ({ width, mobile, language, expectedName }) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    vi.mocked(window.matchMedia).mockReturnValue({ matches: mobile } as MediaQueryList);
    mocks.language = language;

    for (const miscInfo of ["SA,ミラー,1ED", "SA"]) {
      mocks.useCardData.mockReturnValue({
        ...mocks.useCardData(),
        data: [{
          key: "42:10",
          card: {
            card_id: "42",
            regional_name: "カード",
            english_name: "Card",
            set_code: "SV-P",
            card_number: "124",
            misc_info: miscInfo,
            edition: "first",
            foil_treatment: "mirror",
            image_url: null,
          },
          psaGrade: 10,
          prices: { highestBuy: null, lowestSell: null },
          roi: null,
          signal: null,
        }],
      });

      const view = render(<CardBrowser />);
      await waitFor(() => expect(screen.getByTestId("browse-table").getAttribute("data-view-mode")).toBe(mobile ? "grid" : "list"));
      expect(screen.getByText("SA,ミラー,1ED")).toBeTruthy();
      expect(screen.getByText(expectedName)).toBeTruthy();
      view.unmount();
    }
  });

  it.each([
    { viewport: "desktop", width: 1440, mobile: false },
    { viewport: "phone", width: 390, mobile: true },
  ] as const)("keeps the MTG misc label unchanged on $viewport", async ({ width, mobile }) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    vi.mocked(window.matchMedia).mockReturnValue({ matches: mobile } as MediaQueryList);
    mocks.activeGame = "mtg";
    mocks.useCardData.mockReturnValue({
      ...mocks.useCardData(),
      data: [{
        key: "7",
        card: {
          card_id: "7",
          regional_name: "Black Lotus",
          set_code: "LEA",
          card_number: "232",
          misc_info: "Showcase,etched",
          image_url: null,
        },
        prices: { highestBuy: null, lowestSell: null },
        roi: null,
      }],
    });

    render(<CardBrowser />);

    await waitFor(() => expect(screen.getByTestId("browse-table").getAttribute("data-view-mode")).toBe(mobile ? "grid" : "list"));
    expect(screen.getByText("Showcase,etched")).toBeTruthy();
  });

  // An English and a Japanese copy of one printing are two rows with the same
  // name, set and number. The Language column hides below xl and the grid tile
  // never had one, so the badge is what tells the two deals apart.
  it.each([
    { viewport: "desktop", width: 1440, mobile: false },
    { viewport: "phone", width: 390, mobile: true },
  ] as const)("tells EN and JP copies of one MTG printing apart on $viewport", async ({ width, mobile }) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    vi.mocked(window.matchMedia).mockReturnValue({ matches: mobile } as MediaQueryList);
    mocks.activeGame = "mtg";
    const printing = { regional_name: "Swords to Plowshares", set_code: "J13", card_number: "1", misc_info: null, image_url: null, foil_type: "STANDARD" };
    mocks.useCardData.mockReturnValue({
      ...mocks.useCardData(),
      data: [
        { key: "11", card: { ...printing, card_id: "11", language: "en", is_foil: true }, prices: { highestBuy: null, lowestSell: null }, roi: null },
        { key: "12", card: { ...printing, card_id: "12", language: "jp", is_foil: false }, prices: { highestBuy: null, lowestSell: null }, roi: null },
      ],
    });

    render(<CardBrowser />);

    await waitFor(() => expect(screen.getByTestId("browse-table").getAttribute("data-view-mode")).toBe(mobile ? "grid" : "list"));
    const languages = screen.getAllByTestId("mtg-language-badge");
    expect(languages.map((badge) => badge.textContent)).toEqual(["EN", "JP"]);
    expect(languages.map((badge) => badge.getAttribute("aria-label"))).toEqual(["cardLanguage.en", "cardLanguage.jp"]);
    // Only the foil copy carries a finish badge; nonfoil is the default reading.
    expect(screen.getAllByTestId("mtg-foil-badge").map((badge) => badge.textContent)).toEqual(["foil.foil"]);
  });

  it("names a special MTG foil treatment instead of a bare foil badge", async () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: false } as MediaQueryList);
    mocks.activeGame = "mtg";
    mocks.useCardData.mockReturnValue({
      ...mocks.useCardData(),
      data: [{
        key: "13",
        card: { card_id: "13", regional_name: "Card", set_code: "WHO", card_number: "1", misc_info: null, image_url: null, language: "en", is_foil: true, foil_type: "サージ" },
        prices: { highestBuy: null, lowestSell: null },
        roi: null,
      }],
    });

    render(<CardBrowser />);

    expect((await screen.findByTestId("mtg-foil-badge")).textContent).toBe("サージ");
  });

  it("does not badge Pokemon cards with an MTG language", async () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
    mocks.useCardData.mockReturnValue({
      ...mocks.useCardData(),
      data: [{
        key: "14:0",
        card: { card_id: "14", regional_name: "Card", set_code: "SV-P", card_number: "1", misc_info: null, image_url: null, language: "jp" },
        psaGrade: 0,
        prices: { highestBuy: null, lowestSell: null },
        roi: null,
        signal: null,
      }],
    });

    render(<CardBrowser />);

    await screen.findByText("Card");
    expect(screen.queryByTestId("mtg-language-badge")).toBeNull();
  });

  it("calls out Collectr-only raw estimates on phones", async () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
    mocks.useCardData.mockReturnValue({
      ...mocks.useCardData(),
      data: [{
        key: "42:0",
        card: { card_id: "42", regional_name: "Card", set_code: "SV-P", card_number: "124", misc_info: null, image_url: null },
        psaGrade: 0,
        prices: { highestBuy: null, lowestSell: null },
        roi: null,
        signal: null,
      }],
    });
    mocks.collectrResult = { data: [{ card_id: 42, price: 81.21 }], error: null };

    render(<CardBrowser />);

    expect(await screen.findByText("marketEvidence.collectrOnlyBadge")).toBeTruthy();
  });

  it("shows the direction and size of a significant raw-market gap", async () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
    mocks.useCardData.mockReturnValue({
      ...mocks.useCardData(),
      data: [{
        key: "42:0",
        card: { card_id: "42", regional_name: "Card", set_code: "SV-P", card_number: "124", misc_info: null, image_url: null },
        psaGrade: 0,
        prices: { highestBuy: null, lowestSell: null },
        roi: null,
        signal: null,
      }],
    });
    mocks.tcgResult = { data: [{ card_id: 42, market_usd: 100 }], error: null };
    mocks.collectrResult = { data: [{ card_id: 42, price: 150 }], error: null };

    render(<CardBrowser />);

    expect(await screen.findByText("marketEvidence.discrepancyAboveBadge 50")).toBeTruthy();
  });

  it("does not mislabel a TCGPlayer query failure as Collectr-only", async () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
    mocks.useCardData.mockReturnValue({
      ...mocks.useCardData(),
      data: [{
        key: "42:0",
        card: { card_id: "42", regional_name: "Card", set_code: "SV-P", card_number: "124", misc_info: null, image_url: null },
        psaGrade: 0,
        prices: { highestBuy: null, lowestSell: null },
        roi: null,
        signal: null,
      }],
    });
    mocks.tcgResult = { data: [], error: { message: "temporary failure" } };
    mocks.collectrResult = { data: [{ card_id: 42, price: 81.21 }], error: null };

    render(<CardBrowser />);

    await waitFor(() => expect(mocks.queryResolved).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("marketEvidence.collectrOnlyBadge")).toBeNull();
  });

  it.each(["pointer", "Enter", "Space"])("opens phone card details with %s activation", async (activation) => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
    render(<CardBrowser />);

    await waitFor(() => expect(screen.getByTestId("browse-table").getAttribute("data-view-mode")).toBe("grid"));
    const card = screen.getByRole("button", { name: "cardBrowser.openDetails" });
    expect(card.getAttribute("tabindex")).toBe("0");
    if (activation === "pointer") fireEvent.click(card);
    else fireEvent.keyDown(card, { key: activation === "Space" ? " " : activation });

    expect(screen.getByRole("dialog", { name: "card detail" })).toBeTruthy();
  });

  it("does not open phone card details from a nested decision control key press", async () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
    render(<CardBrowser />);

    await waitFor(() => expect(screen.getByTestId("browse-table").getAttribute("data-view-mode")).toBe("grid"));
    fireEvent.keyDown(screen.getByRole("button", { name: "decision.watch" }), { key: "Enter" });

    expect(screen.queryByRole("dialog", { name: "card detail" })).toBeNull();
  });

  it("uses one labeled search column on phones", () => {
    render(<CardBrowser />);

    expect(screen.getByText("cardBrowser.nameLabel")).toBeTruthy();
    expect(screen.getByText("cardBrowser.cardNumberLabel")).toBeTruthy();
    expect(screen.getByText("cardBrowser.setCodeLabel")).toBeTruthy();
    expect(screen.getByTestId("browser-search-grid").className).toContain("grid-cols-1");
  });

  it("keeps price filters full-width on phones and names the refresh action", () => {
    render(<CardBrowser />);

    const priceFilters = screen.getByTestId("browser-price-filters");
    expect(priceFilters.className).toContain("w-full");
    expect(priceFilters.className).toContain("grid-cols-1");
    expect(priceFilters.className).toContain("sm:grid-cols-2");
    expect(priceFilters.className).toContain("lg:grid-cols-4");
    // flex-1 has a zero basis, so the row never wrapped it and squeezed it to
    // the leftover width on desktop (#486).
    expect(priceFilters.className).not.toMatch(/(^|\s)(\w+:)?flex-1(\s|$)/);
    for (const label of [
      "cardBrowser.minBuyPrice",
      "cardBrowser.minSellPrice",
      "cardBrowser.roiFloor",
      "cardBrowser.roiCeiling",
    ]) {
      expect(screen.getByRole("spinbutton", { name: label }).className).toContain("w-full");
    }

    const refresh = screen.getByRole("button", { name: "refresh.confirm" });
    expect(refresh.getAttribute("title")).toBe("refresh.confirm");
  });

  it("retains results and offers an accessible retry when external-id lookup fails", () => {
    mocks.useCardData.mockReturnValue({
      data: [{
        key: "42:10",
        card: { card_id: "42", regional_name: "Card", set_code: "SV-P", card_number: "124", misc_info: null, image_url: null },
        psaGrade: 10,
        prices: { highestBuy: null, lowestSell: null },
        roi: null,
        signal: null,
      }],
      loading: false,
      error: {
        name: "ExternalIdentifierLookupError",
        code: "external_identifier_lookup_failed",
        message: "External identifier lookup is temporarily unavailable.",
      },
      availableTiers: [1],
      totalCount: 1,
      refetch: mocks.refetch,
      refresh: vi.fn(),
    });

    render(<CardBrowser />);

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("common.externalIdentifierLookupError");
    expect(alert.textContent).toContain("common.externalIdentifierLookupHelp");
    expect(document.body.textContent).not.toContain("permission denied");
    expect(screen.getByTestId("browse-table").getAttribute("data-count")).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: "common.retry" }));
    expect(mocks.refetch).toHaveBeenCalledOnce();
  });
});

describe("CardBrowser lane sources", () => {
  it("browses the stored summaries until a lane is restricted", () => {
    render(<CardBrowser />);
    expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({ laneSources: null }));
    expect(screen.getByTestId("browser-buy-at").textContent).toContain("cardBrowser.buyAtAll");
    expect(screen.getByTestId("browser-sell-to").textContent).toContain("cardBrowser.sellToAll");
  });

  // #2927: the old "Source" menu defaulted to the buylist side, so choosing
  // Surugaya listed cards to SELL to Surugaya. Buy at is the entry, always.
  it("buys at the chosen shop and keeps every exit open", async () => {
    render(<CardBrowser />);
    await act(async () => {});
    fireEvent.click(screen.getByTestId("browser-buy-at"));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Surugaya" }));
    await waitFor(() => expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      requiredSource: "surugaya",
      sourceSide: "sell",
      laneSources: { entry: ["surugaya"], exit: null },
    })));
    expect(screen.getByTestId("browser-buy-at").textContent).toBe("cardBrowser.buyAtPrefixSurugaya");
  });

  it("recomputes each card's lane without an unticked exit, keeping every other exit", async () => {
    render(<CardBrowser />);
    await act(async () => {});
    fireEvent.click(screen.getByTestId("browser-sell-to"));
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: /^130point/ }));
    // cardladder is a real exit; an "all but 130point" selection must keep it.
    await waitFor(() => expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      laneSources: { entry: null, exit: ["cardladder", "cardrush", "surugaya"] },
    })));
    expect(screen.getByTestId("browser-sell-to").textContent).toContain("cardBrowser.sellToWithout");
  });

  it("sells to one site after unticking every site and ticking it", async () => {
    render(<CardBrowser />);
    await act(async () => {});
    fireEvent.click(screen.getByTestId("browser-sell-to"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "cardBrowser.sellToClear" }));
    await waitFor(() => expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      laneSources: { entry: null, exit: [] },
    })));
    expect(screen.getByTestId("browser-sell-to").textContent).toContain("cardBrowser.sellToNone");
    fireEvent.click(screen.getByTestId("browser-sell-to"));
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: /^Cardrush/ }));
    await waitFor(() => expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      laneSources: { entry: null, exit: ["cardrush"] },
    })));
    expect(screen.getByTestId("browser-sell-to").textContent).toBe("cardBrowser.sellToPrefixCardrush");
  });

  it("ticks and unticks every site of a region from its heading", async () => {
    render(<CardBrowser />);
    await act(async () => {});
    fireEvent.click(screen.getByTestId("browser-sell-to"));
    const jp = await screen.findByRole("menuitemcheckbox", { name: /^cardBrowser\.regionJP/ });
    expect(jp.getAttribute("data-tick")).toBe("all");
    fireEvent.click(jp);
    // Unticking JP leaves exactly the NA sites, cardladder included.
    await waitFor(() => expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      laneSources: { entry: null, exit: ["130point", "cardladder"] },
    })));
    expect(screen.getByTestId("browser-sell-to").textContent).toContain("cardBrowser.sellToRegionOnly");
    const jpAfter = await screen.findByRole("menuitemcheckbox", { name: /^cardBrowser\.regionJP/ });
    expect(jpAfter.getAttribute("data-tick")).toBe("none");
    expect(screen.getByRole("menuitemcheckbox", { name: /^Cardrush/ }).getAttribute("aria-checked")).toBe("false");
    // Ticking the heading again brings every JP site back, so nothing restricts the lane.
    fireEvent.click(jpAfter);
    await waitFor(() => expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      laneSources: null,
    })));
    expect(screen.getByTestId("browser-sell-to").textContent).toContain("cardBrowser.sellToAll");
  });

  it("marks a region whose sites are only partly ticked, with the count", async () => {
    render(<CardBrowser />);
    await act(async () => {});
    fireEvent.click(screen.getByTestId("browser-sell-to"));
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: /^130point/ }));
    const na = await screen.findByRole("menuitemcheckbox", { name: /^cardBrowser\.regionNA/ });
    await waitFor(() => expect(na.getAttribute("data-tick")).toBe("some"));
    expect(na.textContent).toContain("cardBrowser.sellToRegionCount");
    // A partly ticked region ticks every site when its heading is pressed.
    fireEvent.click(na);
    await waitFor(() => expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      laneSources: null,
    })));
  });

  it("offers Buy at and Sell to for Pokemon singles only; MTG gets one shop menu on either side", async () => {
    mocks.activeGame = "mtg";
    render(<CardBrowser />);
    await act(async () => {});
    expect(screen.queryByTestId("browser-sell-to")).toBeNull();
    expect(screen.queryByTestId("browser-buy-at")).toBeNull();
    expect(screen.getByTestId("browser-shop").textContent).toContain("cardBrowser.shopAll");
    fireEvent.click(screen.getByTestId("browser-shop"));
    const sellToGroup = await screen.findByText("cardBrowser.shopSellToGroup");
    const expedition = screen.getByRole("menuitemradio", { name: "Expedition Gaming" });
    expect(sellToGroup.closest('[role="group"]')?.contains(expedition)).toBe(true);
    fireEvent.click(expedition);
    await waitFor(() => expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      requiredSource: "expedition_gaming",
      sourceSide: "buy",
      laneSources: null,
    })));
    expect(screen.getByTestId("browser-shop").textContent).toBe("cardBrowser.sellToPrefixExpedition Gaming");
  });
});

describe("CardBrowser MTG language", () => {
  it("offers the language control for MTG only", async () => {
    render(<CardBrowser />);
    expect(screen.queryByTestId("browser-mtg-language")).toBeNull();
    cleanup();

    mocks.activeGame = "mtg";
    render(<CardBrowser />);
    await act(async () => {});
    expect(screen.getByTestId("browser-mtg-language").textContent).toContain("cardBrowser.mtgLanguageAll");
  });

  it("defaults to every language and sends the chosen catalog code to the data hook", async () => {
    mocks.activeGame = "mtg";
    render(<CardBrowser />);
    await act(async () => {});
    expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({ mtgLanguage: "all" }));

    const trigger = screen.getByTestId("browser-mtg-language");
    // The same 44px phone target as the other filter menus.
    expect(trigger.className).toContain("h-11");
    expect(trigger.className).toContain("sm:h-8");
    fireEvent.click(trigger);
    const items = await screen.findAllByRole("menuitemradio");
    expect(items.map((item) => item.getAttribute("data-language"))).toEqual(["all", "en", "jp"]);
    for (const item of items) expect(item.className).toContain("min-h-11");

    fireEvent.click(items[2]);
    await waitFor(() => expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      mtgLanguage: "jp",
    })));
    expect(screen.getByTestId("browser-mtg-language").textContent).toContain("cardBrowser.mtgLanguageOnly");
  });

  it("returns to every language when the game changes", async () => {
    mocks.activeGame = "mtg";
    const { rerender } = render(<CardBrowser />);
    await act(async () => {});
    fireEvent.click(screen.getByTestId("browser-mtg-language"));
    fireEvent.click((await screen.findAllByRole("menuitemradio"))[1]);
    await waitFor(() => expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      mtgLanguage: "en",
    })));

    mocks.activeGame = "pokemon";
    rerender(<CardBrowser />);
    mocks.activeGame = "mtg";
    rerender(<CardBrowser />);
    await waitFor(() => expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      activeGame: "mtg",
      mtgLanguage: "all",
    })));
  });
});

describe("CardBrowser MTG printed-only-in", () => {
  it("offers the Printed in control for MTG only", async () => {
    render(<CardBrowser />);
    expect(screen.queryByTestId("browser-mtg-printed-only-in")).toBeNull();
    cleanup();

    mocks.activeGame = "mtg";
    render(<CardBrowser />);
    await act(async () => {});
    expect(screen.getByTestId("browser-mtg-printed-only-in").textContent)
      .toContain("cardBrowser.mtgPrintedOnlyIn.all.button");
  });

  it("defaults to any printing and sends the choice to the data hook beside the language", async () => {
    mocks.activeGame = "mtg";
    render(<CardBrowser />);
    await act(async () => {});
    expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      mtgLanguage: "all",
      mtgPrintedOnlyIn: "all",
    }));

    const trigger = screen.getByTestId("browser-mtg-printed-only-in");
    expect(trigger.className).toContain("h-11");
    expect(trigger.className).toContain("sm:h-8");
    fireEvent.click(trigger);
    const items = await screen.findAllByRole("menuitemradio");
    expect(items.map((item) => item.getAttribute("data-printed-only-in"))).toEqual(["all", "jp", "en"]);
    for (const item of items) expect(item.className).toContain("min-h-11");

    fireEvent.click(items[1]);
    await waitFor(() => expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      mtgPrintedOnlyIn: "jp",
      mtgLanguage: "all",
    })));
    expect(screen.getByTestId("browser-mtg-printed-only-in").textContent)
      .toContain("cardBrowser.mtgPrintedOnlyIn.jp.button");
  });

  it("returns to any printing when the game changes", async () => {
    mocks.activeGame = "mtg";
    const { rerender } = render(<CardBrowser />);
    await act(async () => {});
    fireEvent.click(screen.getByTestId("browser-mtg-printed-only-in"));
    fireEvent.click((await screen.findAllByRole("menuitemradio"))[2]);
    await waitFor(() => expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      mtgPrintedOnlyIn: "en",
    })));

    mocks.activeGame = "pokemon";
    rerender(<CardBrowser />);
    mocks.activeGame = "mtg";
    rerender(<CardBrowser />);
    await waitFor(() => expect(mocks.useCardData).toHaveBeenLastCalledWith(expect.objectContaining({
      activeGame: "mtg",
      mtgPrintedOnlyIn: "all",
    })));
  });
});

describe("CardBrowser grid selection", () => {
  // The grid is the default on phones and what the operator normally browses in,
  // but selection lived only in the table's checkbox column - so every
  // selection-driven action was unreachable from the view most used.
  it("selects cards from grid tiles and reaches the same actions as the list", async () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);

    render(<CardBrowser />);

    await waitFor(() => expect(screen.getByTestId("browse-table").getAttribute("data-view-mode")).toBe("grid"));

    const box = screen.getByRole("checkbox", { name: /cardBrowser.selectCard/ });
    expect((box as HTMLInputElement).checked).toBe(false);

    fireEvent.click(box);

    expect((screen.getByRole("checkbox", { name: /cardBrowser.selectCard/ }) as HTMLInputElement).checked).toBe(true);
    // The dialog needs names, not ids: a quantity cannot be answered for "card 42".
    expect(screen.getByRole("button", { name: "add to plan (Card)" })).toBeTruthy();
  });

  it("does not open the card detail when the tile checkbox is clicked", async () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);

    render(<CardBrowser />);

    await waitFor(() => expect(screen.getByTestId("browse-table").getAttribute("data-view-mode")).toBe("grid"));

    fireEvent.click(screen.getByRole("checkbox", { name: /cardBrowser.selectCard/ }));

    // The detail surface renders the card's own heading; ticking must not open it.
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
