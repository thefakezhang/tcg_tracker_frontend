// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { MtgPrintingBadges } from "./MtgPrintingBadges";

afterEach(cleanup);

describe("MtgPrintingBadges Japan-only badge", () => {
  it("marks a printing that exists only in Japanese, on either of its language rows", () => {
    for (const language of ["jp", "en"]) {
      render(<MtgPrintingBadges card={{ language, is_foil: false, foil_type: null, printed_only_in: "jp" }} />);
      const badge = screen.getByTestId("mtg-japan-only-badge");
      expect(badge.textContent).toBe("mtgPrinting.japanOnly");
      expect(badge.getAttribute("title")).toBe("mtgPrinting.japanOnlyHint");
      cleanup();
    }
  });

  it("puts nothing on an English-only or an ordinary printing", () => {
    for (const printed_only_in of ["en", null, undefined] as const) {
      render(<MtgPrintingBadges card={{ language: "en", is_foil: false, foil_type: null, printed_only_in }} />);
      expect(screen.queryByTestId("mtg-japan-only-badge")).toBeNull();
      expect(screen.getByTestId("mtg-language-badge").textContent).toBe("EN");
      cleanup();
    }
  });

  it("keeps the old shape working for a caller that does not read the column", () => {
    render(<MtgPrintingBadges card={{ language: "jp", is_foil: true, foil_type: null }} />);
    expect(screen.queryByTestId("mtg-japan-only-badge")).toBeNull();
    expect(screen.getByTestId("mtg-foil-badge")).not.toBeNull();
  });
});
