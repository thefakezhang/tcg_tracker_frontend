// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  tables: {} as Record<string, () => unknown>,
  orFilters: [] as string[],
}));

vi.mock("@/lib/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  }),
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ from: (table: string) => mocks.tables[table](), rpc: mocks.rpc }),
}));

import MtgMatchesTab, { fetchMtgMatches, mtgMatchSearchFilter, reportedCrumbs } from "./MtgMatchesTab";

type Row = Record<string, unknown>;

// A table honouring the builder calls the tab makes, and clamping every
// response to `cap` rows as PostgREST's max_rows does.
function fakeTable(source: Row[], cap = 1000) {
  return () => {
    let rows = [...source];
    let from = 0;
    let to = Number.POSITIVE_INFINITY;
    let withCount = false;
    const orders: string[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {
      select: (_cols: string, opts?: { count?: string }) => {
        withCount = !!opts?.count;
        return b;
      },
      eq: (c: string, v: unknown) => {
        rows = rows.filter((r) => r[c] === v);
        return b;
      },
      or: (f: string) => {
        mocks.orFilters.push(f);
        return b;
      },
      not: (c: string) => {
        rows = rows.filter((r) => r[c] != null);
        return b;
      },
      gt: (c: string, v: string) => {
        rows = rows.filter((r) => String(r[c]) > v);
        return b;
      },
      in: (c: string, list: unknown[]) => {
        rows = rows.filter((r) => list.includes(r[c]));
        return b;
      },
      order: (c: string) => {
        orders.push(c);
        return b;
      },
      range: (f: number, t: number) => {
        from = f;
        to = t;
        return b;
      },
      limit: (n: number) => {
        to = from + n - 1;
        return b;
      },
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        const sorted = [...rows].sort((a, z) => {
          for (const c of orders) {
            if (a[c] === z[c]) continue;
            return String(a[c]) < String(z[c]) ? -1 : 1;
          }
          return 0;
        });
        const page = sorted.slice(from, Math.min(to + 1, from + cap));
        return Promise.resolve({ data: page, error: null, count: withCount ? rows.length : null }).then(resolve, reject);
      },
    };
    return b;
  };
}

function match(id: number, over: Row = {}): Row {
  return {
    match_id: id,
    source: "hareruya_mtg",
    name: `CARD ${String(id).padStart(4, "0")}`,
    set_code: "WOT",
    card_number: String(id),
    art_type: "NON_FULL_ART",
    foil_type: "STANDARD",
    misc_info: "UNKNOWN",
    language: "en",
    is_foil: false,
    card_uid: `${String(id).padStart(8, "0")}-0000-4000-8000-000000000000`,
    note: null,
    updated_at: null,
    ...over,
  };
}

function definition(m: Row, over: Row = {}): Row {
  return {
    card_uid: m.card_uid,
    regional_name: m.name,
    set_code: m.set_code,
    card_number: m.card_number,
    misc_info: "UNKNOWN",
    language: "en",
    is_foil: false,
    foil_type: "STANDARD",
    ...over,
  };
}

beforeEach(() => {
  mocks.orFilters.length = 0;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("fetchMtgMatches", () => {
  it("reads past the row cap to the requested page and attaches each target", async () => {
    // 4,944 rows live on cloud; a page larger than the server's cap must still
    // come back whole, and the count is the table's, not the page's.
    const rows = Array.from({ length: 450 }, (_, i) => match(i + 1));
    mocks.tables.mtg_card_matches = fakeTable(rows, 70);
    mocks.tables.mtg_card_definitions_v = fakeTable(rows.map((r) => definition(r)), 70);
    const { matches, total } = await fetchMtgMatches("", "", 200);
    expect(total).toBe(450);
    expect(matches.map((m) => m.match_id)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1));
    expect(matches.every((m) => m.target?.card_uid === m.card_uid)).toBe(true);
  });
});

describe("fetchMtgMatches, a row read twice", () => {
  it("lists it once", async () => {
    // A confirm landing between two page reads shifts the offsets, so the
    // second page can repeat the first page's last row.
    const rows = Array.from({ length: 3 }, (_, i) => match(i + 1));
    let call = 0;
    mocks.tables.mtg_card_matches = () => {
      const pages = [[rows[0], rows[1]], [rows[1], rows[2]], []];
      const b = fakeTable([])();
      b.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: pages[call++], error: null, count: 3 }).then(resolve);
      return b;
    };
    mocks.tables.mtg_card_definitions_v = fakeTable(rows.map((r) => definition(r)));
    const { matches } = await fetchMtgMatches("", "", 200);
    expect(matches.map((m) => m.match_id)).toEqual([1, 2, 3]);
  });
});

describe("mtgMatchSearchFilter", () => {
  it("searches the reported text and the target's uid prefix", () => {
    const f = mtgMatchSearchFilter("f7ac9cf0")!;
    expect(f).toContain("name.ilike.%f7ac9cf0%");
    expect(f).toContain(
      "and(card_uid.gte.f7ac9cf0-0000-0000-0000-000000000000,card_uid.lte.f7ac9cf0-ffff-ffff-ffff-ffffffffffff)",
    );
  });

  it("keeps a name's comma and parentheses out of the or() syntax", () => {
    expect(mtgMatchSearchFilter("Zyym, Mesmeric (Lord)")).toBe(
      "name.ilike.%Zyym  Mesmeric  Lord %,set_code.ilike.%Zyym  Mesmeric  Lord %,card_number.ilike.%Zyym  Mesmeric  Lord %",
    );
    expect(mtgMatchSearchFilter("  ")).toBeNull();
  });
});

describe("reportedCrumbs", () => {
  it("drops the parser's defaults and keeps what the source wrote", () => {
    expect(reportedCrumbs({ set_code: "WOT", card_number: "25", art_type: "NON_FULL_ART", foil_type: "STANDARD", misc_info: "UNKNOWN", is_foil: false })).toEqual(["WOT", "25"]);
    expect(reportedCrumbs({ set_code: "MH3", card_number: "1", art_type: "FULL_ART", foil_type: "サージ", misc_info: "Pスタンプ", is_foil: false })).toEqual(["MH3", "1", "FULL_ART", "サージ", "Pスタンプ"]);
    // On a foil the treatment is the foil badge's label, not a crumb.
    expect(reportedCrumbs({ set_code: "MH3", card_number: "1", art_type: "NON_FULL_ART", foil_type: "サージ", misc_info: "UNKNOWN", is_foil: true })).toEqual(["MH3", "1"]);
  });
});

describe("MtgMatchesTab", () => {
  function seed() {
    const rows = [
      match(1, { name: "RHYSTIC STUDY", set_code: "WOT", card_number: "25", source: "cardrush" }),
      match(2, { name: "FLOODED STRAND", set_code: "ZNE", card_number: "1", language: "jp", is_foil: true }),
    ];
    mocks.tables.mtg_card_matches = fakeTable(rows);
    mocks.tables.mtg_card_definitions_v = fakeTable([
      definition(rows[0]),
      definition(rows[1], { language: "jp", is_foil: true }),
    ]);
    return rows;
  }

  it("lists each remembered match with the card it routes to, and every source", async () => {
    seed();
    render(<MtgMatchesTab />);
    await waitFor(() => expect(screen.getAllByTestId("mtg-match-row")).toHaveLength(2));
    const [strand, study] = screen.getAllByTestId("mtg-match-row");
    expect(within(strand).getAllByText("FLOODED STRAND")).toHaveLength(2);
    expect(within(strand).getByText("00000002")).toBeTruthy();
    expect(within(strand).getAllByTestId("mtg-language-badge").map((b) => b.textContent)).toEqual(["JP", "JP"]);
    expect(within(strand).getAllByTestId("mtg-foil-badge")).toHaveLength(2);
    expect(within(study).getAllByText("WOT · 25")).toHaveLength(2);
    expect(screen.getByTestId("mtg-matches-count").textContent).toBe('matches.count {"n":"2"}');
    // The chips come from the distinct walk, so both sources are offered.
    await waitFor(() => expect(screen.getByRole("button", { name: "cardrush" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "hareruya_mtg" })).toBeTruthy();
  });

  it("forgets a match only on the second tap, then reloads", async () => {
    seed();
    mocks.rpc.mockResolvedValue({ error: null });
    render(<MtgMatchesTab />);
    await waitFor(() => expect(screen.getAllByTestId("mtg-match-row")).toHaveLength(2));
    const study = screen.getAllByTestId("mtg-match-row")[1];
    fireEvent.click(within(study).getByTestId("mtg-match-remove"));
    expect(mocks.rpc).not.toHaveBeenCalled();
    fireEvent.click(within(study).getByTestId("mtg-match-confirm-remove"));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("card_index_remove_mtg_match", { p_match_id: 1 }));
  });

  it("says so when forgetting fails", async () => {
    seed();
    mocks.rpc.mockResolvedValue({ error: { message: "permission denied" } });
    render(<MtgMatchesTab />);
    await waitFor(() => expect(screen.getAllByTestId("mtg-match-row")).toHaveLength(2));
    const strand = screen.getAllByTestId("mtg-match-row")[0];
    fireEvent.click(within(strand).getByTestId("mtg-match-remove"));
    fireEvent.click(within(strand).getByTestId("mtg-match-confirm-remove"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("permission denied"));
  });
});
