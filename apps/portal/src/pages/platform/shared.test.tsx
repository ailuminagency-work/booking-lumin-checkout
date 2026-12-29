import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { initials, LxAvatar, LxBars } from "./shared";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("LxBars", () => {
  const data = [
    { label: "Jun 2026", value: 157882 },
    { label: "Jul 2026", value: 98098 },
    { label: "Aug 2026", value: 78941 },
    { label: "Sep 2026", value: 15788.2 },
    { label: "Oct 2026", value: 0 },
  ];

  it("gives each bar a height equal to its share of the largest value", () => {
    render(<LxBars data={data} />);
    const columns = [...screen.getByRole("img").children] as HTMLElement[];
    expect(columns).toHaveLength(5);
    const heights = columns.map(column => {
      const bar = column.querySelector<HTMLElement>(".lx-bar");
      return bar ? getComputedStyle(bar).height : null;
    });
    // 98098 / 157882 = 62.13%, 78941 / 157882 = 50%, a tenth is 10%. Nothing is drawn for zero.
    expect(heights).toEqual(["100%", "62.13%", "50%", "10%", null]);
    // The percentage is of the bar's own track, which holds nothing else; the label sits outside it.
    for (const column of columns) {
      const track = column.querySelector(".lx-bar-track")!;
      expect(track.querySelectorAll(".lx-bar-label")).toHaveLength(0);
      expect(column.querySelector(".lx-bar")?.parentElement ?? track).toBe(track);
      expect(column.querySelector(".lx-bar-label")).toHaveTextContent(/^\w{3} 2026$/);
    }
  });

  it("keeps the heights in the same ratio as the values", () => {
    render(<LxBars data={[{ label: "A", value: 31 }, { label: "B", value: 62 }, { label: "C", value: 124 }]} />);
    const [a, b, c] = [...document.querySelectorAll<HTMLElement>(".lx-bar")].map(bar => parseFloat(getComputedStyle(bar).height));
    expect([a, b, c]).toEqual([25, 50, 100]);
    expect(b! / a!).toBe(62 / 31);
    expect(c! / b!).toBe(124 / 62);
  });

  it("announces the formatted text of each value when it is given", () => {
    render(<LxBars data={[
      { label: "Aug 2026", value: 98098, text: "USD 980.98" },
      { label: "Sep 2026", value: 157882, text: "USD 1,578.82" },
    ]} />);
    expect(screen.getByRole("img")).toHaveAccessibleName("Monthly values: Aug 2026 USD 980.98, Sep 2026 USD 1,578.82");
    // The text only names the value; the height still comes from the number.
    expect(getComputedStyle(document.querySelector<HTMLElement>(".lx-bar")!).height).toBe("62.13%");
  });

  it("falls back to the number for callers that pass no text", () => {
    render(<LxBars data={[{ label: "Aug 2026", value: 98098 }, { label: "Sep 2026", value: 157882, text: "USD 1,578.82" }]} />);
    expect(screen.getByRole("img")).toHaveAccessibleName("Monthly values: Aug 2026 98098, Sep 2026 USD 1,578.82");
  });
});

describe("avatar initials", () => {
  it("keeps an emoji whole when a name starts with one", () => {
    const { container } = render(<LxAvatar name="😀 Smith" />);
    expect(container.querySelector(".lx-avatar")).toHaveTextContent(/^😀S$/u);
    expect(initials("🦊fox trot")).toBe("🦊T");
    // No half of a surrogate pair is left behind.
    expect(initials("😀 Smith")).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });

  it("keeps a multi-part emoji and an accented letter as one character", () => {
    expect(initials("👩‍🚀 Ride")).toBe("👩‍🚀R");
    expect(initials("🇫🇷 Atelier")).toBe("🇫🇷A");
    expect(initials("émilie özil")).toBe("ÉÖ");
  });

  it("still uses the first letters of the first two words", () => {
    expect(initials("ada lovelace byron")).toBe("AL");
    expect(initials("  Grace   Hopper ")).toBe("GH");
    expect(initials("Prince")).toBe("P");
    expect(initials("")).toBe("");
  });

  it("does not split a surrogate pair where Intl.Segmenter is missing", () => {
    vi.stubGlobal("Intl", Object.create(Intl, { Segmenter: { value: undefined } }));
    expect(initials("😀 Smith")).toBe("😀S");
    expect(initials("ada lovelace")).toBe("AL");
  });
});
