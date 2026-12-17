// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MercariFeedFreshness } from "@/lib/mercari-freshness";
import { LanguageProvider } from "./LanguageContext";
import {
  MercariFreshnessAlert,
  MercariFreshnessLine,
  MercariFreshnessRequestError,
  useMercariFreshness,
  type MercariFreshnessLoader,
} from "./MercariFreshness";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function delivering(): MercariFeedFreshness {
  return {
    lead_published_at: minutesAgo(18),
    lead_scan_at: minutesAgo(18),
    status_recheck_queued_rows: 255,
    status_confirmed_at: minutesAgo(20),
  };
}

// The line and the banner as the Mercari tab composes them: one read, two
// pieces.
function Freshness({ loader }: { loader: MercariFreshnessLoader }) {
  const reading = useMercariFreshness(loader);
  return (
    <>
      <MercariFreshnessAlert reading={reading} />
      <MercariFreshnessLine reading={reading} />
    </>
  );
}

function show(loader: MercariFreshnessLoader) {
  return render(
    <LanguageProvider>
      <Freshness loader={loader} />
    </LanguageProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Mercari freshness line and banner", () => {
  it("says when the newest scan and re-check arrived, with the exact time on hover, and warns of nothing", async () => {
    show(vi.fn(async () => delivering()));

    const scan = await screen.findByText("Newest scan 18 min ago");
    expect(scan.getAttribute("title")).toBeTruthy();
    expect(screen.getByText("On-sale re-check 20 min ago").getAttribute("title")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // #3195: the publication timer kept publishing for four days while no new
  // scan arrived, and the feed looked ordinary.
  it("warns that scans have stopped even while the laptop still publishes", async () => {
    show(vi.fn(async () => ({
      ...delivering(),
      lead_published_at: minutesAgo(5),
      lead_scan_at: minutesAgo(4 * 24 * 60 + 7),
    })));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Mercari scans have stopped");
    expect(alert.textContent).toMatch(/since .+ JST \(4 d ago\)/);
    expect(alert.textContent).toContain("may already be sold");
    expect(screen.getByText("Newest scan 4 d ago").className).toContain("text-destructive");
  });

  it("says no new scan in 14 days, or none ever, rather than an age", async () => {
    show(vi.fn(async () => ({ ...delivering(), lead_scan_at: null })));
    expect(await screen.findByText("No new scan in 14 days")).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toContain("in 14 days");
    cleanup();

    show(vi.fn(async () => ({
      lead_published_at: null,
      lead_scan_at: null,
      status_recheck_queued_rows: null,
      status_confirmed_at: null,
    })));
    expect(await screen.findByText("No scan published yet")).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toContain("No lead scan has been published");
    expect(screen.queryByText(/On-sale re-check/)).toBeNull();
  });

  it("warns that re-checks have stopped while scans continue", async () => {
    show(vi.fn(async () => ({ ...delivering(), status_confirmed_at: minutesAgo(3 * 60 + 5) })));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("On-sale re-checks have stopped");
    expect(alert.textContent).toContain("Listings waiting for a re-check: 255.");
    expect(alert.textContent).toContain("(3 h ago)");
    expect(screen.getByText("On-sale re-check 3 h ago").className).toContain("text-amber");
    expect(screen.getByText("Newest scan 18 min ago").className).not.toContain("text-destructive");
  });
});

describe("useMercariFreshness", () => {
  it("serves the line and the banner from one read", async () => {
    const loader = vi.fn(async () => ({ ...delivering(), lead_scan_at: minutesAgo(600) }));
    show(loader);
    expect(await screen.findByText("Newest scan 10 h ago")).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toContain("Mercari scans have stopped");
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("shows nothing on a refused session or access, which the feed already explains", async () => {
    const loader = vi.fn(async (): Promise<MercariFeedFreshness> => {
      throw new MercariFreshnessRequestError(403);
    });
    const { container } = show(loader);
    await act(async () => {});
    expect(loader).toHaveBeenCalledTimes(1);
    expect(container.textContent).toBe("");
  });

  it("says freshness could not be loaded when the read fails", async () => {
    show(vi.fn(async (): Promise<MercariFeedFreshness> => {
      throw new MercariFreshnessRequestError(500);
    }));
    expect(await screen.findByText("Feed freshness could not be loaded")).toBeTruthy();
  });

  it("reads again when the page comes back into view, and keeps the last answer if that read fails", async () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const loader = vi.fn<MercariFreshnessLoader>()
      .mockResolvedValueOnce(delivering())
      .mockRejectedValueOnce(new MercariFreshnessRequestError(500));
    show(loader);
    expect(await screen.findByText("Newest scan 18 min ago")).toBeTruthy();

    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(loader).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Newest scan 18 min ago")).toBeTruthy();
    expect(screen.queryByText("Feed freshness could not be loaded")).toBeNull();
  });
});
