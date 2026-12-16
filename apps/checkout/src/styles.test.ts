import { readFileSync } from "node:fs";
import { createElement } from "react";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { branding } from "./config/demoTenant";
import { ConnectedCheckout } from "./connected/ConnectedCheckout";
import { contrast as hexContrast, parseCss, type CssRule } from "./test-utils/css-rules";

/**
 * Guards on the DECLARED values in the shared stylesheet. src/styles.css is one
 * global sheet for two audiences: the demo wizard (inside .demo-wizard) and
 * the real customer flows (hosted, detailing, rental, connected, the error
 * fallback). A redesign of the demo once changed :root and body and restyled
 * the real flows with it; these checks fail when that happens again.
 *
 * .checkout-shell is shared: the real connected request page carries it too,
 * so the demo's own rules live on .demo-wizard (see checkout-shell-scope.test.ts).
 *
 * Most checks read the rules as text — the rendered result was measured in a
 * browser when the rules were written. Where rules of two sheets compete for
 * one element (the primary button inside .checkout-shell), a declared value is
 * not evidence of what renders, so that check resolves the cascade instead (see
 * "what paints the primary button" below).
 */
const css = readFileSync("src/styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/@import\s+[^;]+;/g, "");

interface Rule {
  selectors: string[];
  declarations: Map<string, string>;
}

/** Split a selector list on the commas that are not inside parentheses. */
function splitSelectors(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of list) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === "," && depth === 0) {
      out.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  out.push(current);
  return out.map((selector) => selector.trim().replace(/\s+/g, " "));
}

/** Style rules outside any at-rule (media queries are skipped on purpose). */
function topLevelRules(source: string): Rule[] {
  const rules: Rule[] = [];
  let index = 0;
  while (index < source.length) {
    const open = source.indexOf("{", index);
    if (open === -1) break;
    const prelude = source.slice(index, open).trim();
    let depth = 1;
    let close = open + 1;
    while (close < source.length && depth > 0) {
      if (source[close] === "{") depth += 1;
      if (source[close] === "}") depth -= 1;
      close += 1;
    }
    if (!prelude.startsWith("@")) {
      const declarations = new Map<string, string>();
      for (const part of source.slice(open + 1, close - 1).split(";")) {
        const colon = part.indexOf(":");
        if (colon === -1) continue;
        declarations.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim().replace(/\s+/g, " "));
      }
      rules.push({ selectors: splitSelectors(prelude), declarations });
    }
    index = close;
  }
  return rules;
}

const rules = topLevelRules(css);

/** Declarations of every top-level rule that lists `selector`, later ones winning. */
function declared(selector: string): Map<string, string> {
  const merged = new Map<string, string>();
  for (const rule of rules) {
    if (!rule.selectors.includes(selector)) continue;
    for (const [property, value] of rule.declarations) merged.set(property, value);
  }
  return merged;
}

/** WCAG 2 contrast ratio of two #rgb / #rrggbb colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string): number => {
    const digits = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex)?.[1];
    if (!digits) throw new Error(`not a hex colour: ${hex}`);
    const full = digits.length === 3 ? [...digits].map((d) => d + d).join("") : digits;
    const channel = (offset: number): number => {
      const value = Number.parseInt(full.slice(offset, offset + 2), 16) / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

const root = declared(":root");
const shell = declared(".demo-wizard");

describe("styles.css — real customer flows keep readable defaults", () => {
  it("falls back to an accent that white button text can sit on (4.5:1)", () => {
    // Hosted flows paint white text on --accent and ring focus with it; a
    // business's published accent replaces it inline, the default must hold up.
    expect(declared(".hosted-flow-card button").get("background")).toBe("var(--accent)");
    expect(declared(".hosted-flow-card button").get("color")).toBe("#fff");
    expect(declared(".hosted-flow-card button:focus-visible").get("outline")).toBe("3px solid var(--accent)");
    expect(declared("button:focus-visible").get("outline")).toBe("3px solid var(--accent)");

    const accent = root.get("--accent") ?? "";
    expect(contrast(accent, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps a primary button outside the shell on the accent with white text", () => {
    // The error fallback that replaces a crashed real flow uses .btn.primary.
    expect(declared(".btn.primary").get("background")).toBe("var(--accent)");
    expect(declared(".btn.primary").get("color")).toBe("#fff");
    // Inside .checkout-shell the fill belongs to customer-blueprints.css alone
    // (see "what paints the primary button" below).
    expect(declared(".checkout-shell .btn.primary").size).toBe(0);
  });

  it("never lets a real-flow form control drop below 16px (iOS zooms the page otherwise)", () => {
    expect(Number.parseFloat(declared("body").get("font-size") ?? "")).toBeGreaterThanOrEqual(16);
    for (const control of ["input", "select", "textarea"]) {
      const rule = declared(`.hosted-flow-card ${control}`);
      expect(rule.get("font"), control).toBe("inherit");
      expect(rule.get("font-size"), control).toBe("max(16px, 1em)");
      expect(Number.parseFloat(rule.get("min-height") ?? ""), control).toBeGreaterThanOrEqual(44);
    }
    // The demo wizard's text is 15px, but its entry fields keep the 16px floor.
    expect(shell.get("font-size")).toBe("15px");
    for (const type of ["text", "email", "tel"]) {
      expect(declared(`.form-field input[type="${type}"]`).get("font-size"), type).toBe("max(16px, 1em)");
    }
    expect(declared(".checkout-shell").get("font-size")).toBeUndefined();
  });
});

describe("styles.css — demo wizard contrast and focus", () => {
  it("writes the chosen date and time in ink that reads on the demo accent (4.5:1)", () => {
    const ink = shell.get("--on-accent") ?? "";
    expect(contrast(ink, branding.accentColor)).toBeGreaterThanOrEqual(4.5);

    // Resting and hover use one rule each, so a hover (which sticks after a
    // tap) can never fall back to a paler background under the same text.
    for (const selector of [
      ".calendar-day.selected",
      ".calendar-day.selected:hover",
      ".slot-btn.selected",
      '.slot-btn[aria-pressed="true"]',
      ".slot-btn.selected:hover:not(:disabled)",
    ]) {
      const rule = declared(selector);
      expect(rule.get("color"), selector).toBe("var(--on-accent)");
      expect(rule.get("background"), selector).toBe("var(--accent)");
      // The selection is also drawn as a solid ring, not by colour alone.
      expect(rule.get("box-shadow"), selector).toMatch(/inset 0 0 0 [12]px var\(--on-accent\)/);
      expect(rule.get("font-weight"), selector).toBe("700");
    }
  });

  it("gives text-entry controls an edge of at least 3:1 at rest", () => {
    const edge = shell.get("--field-border") ?? "";
    expect(contrast(edge, "#ffffff")).toBeGreaterThanOrEqual(3);
    expect(contrast(edge, root.get("--surface") ?? "")).toBeGreaterThanOrEqual(3);

    expect(declared('.form-field input[type="text"]').get("border")).toBe("1px solid var(--field-border)");
    expect(
      declared(
        '.demo-wizard :where(input:not([type="checkbox"], [type="radio"]), select, textarea)',
      ).get("border"),
    ).toBe("1px solid var(--field-border)");
  });

  it("fills ticked boxes with a colour that is its own 3:1 edge", () => {
    expect(declared(".checkbox-field input").get("accent-color")).toBe("var(--accent-strong)");
    expect(declared(".choice-row input").get("accent-color")).toBe("var(--accent-strong)");
    expect(contrast(shell.get("--accent-strong") ?? "", "#ffffff")).toBeGreaterThanOrEqual(3);
  });

  it("keeps focused controls clear of the sticky Back / Continue bar", () => {
    expect(declared(".wizard-controls").get("position")).toBe("sticky");
    expect(shell.get("--wizard-bar-height")).toContain("var(--touch)");
    for (const control of ["a", "button", "input", "select", "textarea", "[tabindex]"]) {
      expect(declared(`.demo-wizard ${control}`).get("scroll-margin-bottom"), control).toContain(
        "var(--wizard-bar-height)",
      );
    }
    // The bar's own buttons are always visible; a margin would make focusing them scroll the page.
    expect(declared(".demo-wizard .wizard-controls button").get("scroll-margin-bottom")).toBe("0");
  });

  it("dims a month arrow that has nowhere to go without disabling it", () => {
    // Only the chevron is dimmed: opacity on the button would fade its focus ring to about 1.8:1.
    expect(declared('.calendar-nav[aria-disabled="true"] svg').get("opacity")).toBe("0.35");
    expect(declared('.calendar-nav[aria-disabled="true"]').get("opacity")).toBeUndefined();
    expect(declared('.calendar-nav[aria-disabled="true"]').get("cursor")).toBe("not-allowed");
  });
});

/* ------------------------------------------------------------------------- *
 * What paints the primary button. Inside .checkout-shell two sheets compete
 * for it with selectors of equal weight, so the later sheet decides; a
 * declaration that loses that way never renders. This resolves the cascade the
 * way the browser does for these rules: every top-level rule of every sheet
 * the page loads, in load order, matched against the rendered component
 * (jsdom), the winner picked by !important, specificity, then order. Rules
 * inside media queries are not resolved; the checks below require that none
 * of them paints the button. Hover is not covered (jsdom has no hover state).
 * ------------------------------------------------------------------------- */

interface Sheet {
  path: string;
  rules: CssRule[];
}
const loadSheet = (path: string): Sheet => ({ path, rules: parseCss(readFileSync(path, "utf8"), path) });

/**
 * The sheets in the order the page loads them. main.tsx imports App first, and
 * App's step components bring their own sheets, so those come before the sheets
 * main.tsx imports itself (in its import order). The connected request page is
 * a lazy chunk: its sheet arrives after all of them.
 */
const mainSheets = [
  ...readFileSync("src/main.tsx", "utf8").matchAll(/^import\s+"\.\/([\w./-]+\.css)";$/gm),
].map((match) => `src/${match[1]}`);
const demoPage = ["src/steps/configurator-panels.css", "src/steps/service-selection.css", ...mainSheets].map(
  loadSheet,
);
const connectedPage = [...demoPage, loadSheet("src/connected/connected-checkout.css")];

type Specificity = [number, number, number];
const compare = (a: Specificity, b: Specificity) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** Index of the bracket that closes the one at `open`, skipping quoted text. */
function closing(text: string, open: number): number {
  const [opener, closer] = text[open] === "(" ? ["(", ")"] : ["[", "]"];
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === opener) depth += 1;
    else if (ch === closer && --depth === 0) return i;
  }
  throw new Error(`unbalanced ${opener} in ${text}`);
}

function nameEnd(text: string, start: number): number {
  let i = start;
  while (i < text.length && /[\w\\-]/.test(text[i]!)) i += text[i] === "\\" ? 2 : 1;
  return i;
}

/** Selectors 4 specificity: :where() adds nothing, :is()/:not()/:has() their weightiest argument. */
function specificity(selector: string): Specificity {
  const total: Specificity = [0, 0, 0];
  let i = 0;
  while (i < selector.length) {
    const ch = selector[i]!;
    if (ch === "#" || ch === ".") {
      total[ch === "#" ? 0 : 1] += 1;
      i = nameEnd(selector, i + 1);
    } else if (ch === "[") {
      total[1] += 1;
      i = closing(selector, i) + 1;
    } else if (ch === ":") {
      const element = selector[i + 1] === ":";
      const start = i + (element ? 2 : 1);
      const end = nameEnd(selector, start);
      const name = selector.slice(start, end).toLowerCase();
      const close = selector[end] === "(" ? closing(selector, end) : null;
      i = close === null ? end : close + 1;
      if (element || ["before", "after", "first-line", "first-letter"].includes(name)) total[2] += 1;
      else if (name === "where") continue;
      else if (close !== null && ["is", "not", "has"].includes(name)) {
        const [a, b, c] = splitSelectors(selector.slice(end + 1, close))
          .map(specificity)
          .reduce((x, y) => (compare(x, y) >= 0 ? x : y));
        total[0] += a;
        total[1] += b;
        total[2] += c;
      } else total[1] += 1;
    } else if (/[a-z]/i.test(ch)) {
      total[2] += 1;
      i = nameEnd(selector, i);
    } else {
      i += 1; // combinators, whitespace, *
    }
  }
  return total;
}

/** element.matches, with :is()/:where() lists jsdom cannot parse tried one argument at a time. */
function matchesSelector(element: Element, selector: string): boolean {
  try {
    return element.matches(selector);
  } catch (error) {
    const group = /:(?:is|where)\(/.exec(selector);
    if (!group) throw error;
    const open = group.index + group[0].length - 1;
    const close = closing(selector, open);
    return splitSelectors(selector.slice(open + 1, close)).some((argument) =>
      matchesSelector(element, selector.slice(0, group.index) + argument + selector.slice(close + 1)),
    );
  }
}

interface Declaration {
  property: string;
  value: string;
  important: boolean;
  selector: string;
  file: string;
  specificity: Specificity;
  /** Which rule, in load order (declarations of one rule share it). */
  rule: number;
  /** Position among all declarations, in load order. */
  position: number;
}

/** Declarations of every top-level rule that matches `element`, in load order. */
function matchedDeclarations(element: Element, sheets: Sheet[]): Declaration[] {
  const out: Declaration[] = [];
  let rule = 0;
  for (const { path, rules } of sheets) {
    for (const { media, selectors, declarations } of rules) {
      rule += 1;
      if (media !== null) continue;
      const matching = selectors.filter((selector) => matchesSelector(element, selector));
      if (matching.length === 0) continue;
      const selector = matching.reduce((a, b) => (compare(specificity(a), specificity(b)) >= 0 ? a : b));
      for (const [property, raw] of declarations) {
        out.push({
          property,
          value: raw.replace(/\s*!\s*important$/i, ""),
          important: /!\s*important$/i.test(raw),
          selector,
          file: path,
          specificity: specificity(selector),
          rule,
          position: out.length,
        });
      }
    }
  }
  return out;
}

/** Declarations in media-query rules that match `element` and set one of `properties`. */
function mediaDeclarations(element: Element, sheets: Sheet[], properties: string[]): string[] {
  return sheets.flatMap(({ path, rules }) =>
    rules
      .filter(({ media, selectors }) => media !== null && selectors.some((s) => matchesSelector(element, s)))
      .flatMap(({ media, selectors, declarations }) =>
        [...declarations.keys()]
          .filter((property) => properties.includes(property))
          .map((property) => `${path} ${media} ${selectors.join(", ")} { ${property} }`),
      ),
  );
}

/** The declared properties that set each painted property (a shorthand sets its longhands). */
const SETTERS: Record<string, string[]> = {
  "background-color": ["background", "background-color"],
  "background-image": ["background", "background-image"],
  color: ["color"],
  "box-shadow": ["box-shadow"],
  "--accent": ["--accent"],
};

/** The declarations that set `property`, the one that renders first. */
function ranked(declarations: Declaration[], property: string): Declaration[] {
  return declarations
    .filter((declaration) => SETTERS[property]!.includes(declaration.property))
    .sort(
      (a, b) =>
        Number(b.important) - Number(a.important) ||
        compare(b.specificity, a.specificity) ||
        b.position - a.position,
    );
}

/** A custom property as `element` sees it: inline style or cascade, inherited up to :root. */
function customProperty(element: Element, name: string, sheets: Sheet[]): string | null {
  for (let node: Element | null = element; node; node = node.parentElement) {
    const inline = (node as HTMLElement).style?.getPropertyValue(name).trim();
    if (inline) return inline;
    const [declared] = ranked(matchedDeclarations(node, sheets), name);
    if (declared) return declared.value;
  }
  return null;
}

const channels = (hex: string): number[] => {
  const digits = hex.slice(1);
  const full = digits.length === 3 ? [...digits].map((d) => d + d).join("") : digits;
  return [0, 2, 4].map((offset) => Number.parseInt(full.slice(offset, offset + 2), 16));
};
const toHex = (rgb: number[]) => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/** The colour a declared value paints, for the forms these rules use: #hex, var(), color-mix(in srgb, …). */
function colourOf(value: string, element: Element, sheets: Sheet[]): string {
  const resolved = value.replace(/var\((--[\w-]+)\)/g, (whole, name: string) =>
    customProperty(element, name, sheets) ?? whole,
  );
  if (/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(resolved)) return toHex(channels(resolved));
  const mix = /^color-mix\(in srgb, (#[0-9a-f]{3,6}), (#[0-9a-f]{3,6}) (\d+(?:\.\d+)?)%\)$/i.exec(resolved);
  if (!mix) throw new Error(`no evaluator for "${value}" (resolved: "${resolved}")`);
  const share = Number(mix[3]) / 100;
  const [first, second] = [channels(mix[1]!), channels(mix[2]!)];
  return toHex(first.map((channel, index) => channel * (1 - share) + second[index]! * share));
}

const PAINT = ["background-color", "background-image", "color", "box-shadow"];

/** What paints `element`: the winning declaration per property, and the evidence around it. */
function paintOf(element: Element, sheets: Sheet[]) {
  const declarations = matchedDeclarations(element, sheets);
  const win = (property: string) => {
    const [winner] = ranked(declarations, property);
    if (!winner) throw new Error(`nothing sets ${property}`);
    return { selector: winner.selector, file: winner.file, property: winner.property, value: winner.value };
  };
  // A declaration that matches but loses to one of the same weight that merely
  // loads later never renders: it is dead, and a test that reads it is wrong.
  const deadByLoadOrder = PAINT.flatMap((property) => {
    const [winner, ...losers] = ranked(declarations, property);
    return losers
      .filter(
        (loser) =>
          loser.rule !== winner!.rule &&
          loser.important === winner!.important &&
          compare(loser.specificity, winner!.specificity) === 0,
      )
      .map((loser) => `${property}: ${loser.selector} (${loser.file}) loses to ${winner!.selector} (${winner!.file})`);
  });
  const fill = win("background-color");
  const ink = win("color");
  return {
    fill,
    image: win("background-image"),
    shadow: win("box-shadow"),
    ink,
    fillColour: colourOf(fill.value, element, sheets),
    inkColour: colourOf(ink.value, element, sheets),
    deadByLoadOrder,
    inMediaQueries: mediaDeclarations(element, sheets, ["background", ...PAINT]),
    selectors: [...new Set(declarations.map((declaration) => declaration.selector))],
  };
}

describe("styles — what paints the primary button (the cascade of the sheets the page loads)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("loads customer-blueprints.css after styles.css", () => {
    expect(mainSheets).toEqual(["src/styles.css", "src/customer-blueprints.css"]);
  });

  it("paints the demo wizard's button with the shell's mix of the mint accent and the demo's dark ink", () => {
    vi.stubEnv("VITE_RUNTIME_ENV", "demo");
    vi.stubEnv("VITE_RUNTIME_MODE", "demo");
    render(createElement(App));
    const button = screen.getByRole("button", { name: "Continue" });
    expect(button).toHaveClass("btn", "primary");
    const paint = paintOf(button, demoPage);

    const shell = { selector: ".checkout-shell .btn.primary", file: "src/customer-blueprints.css" };
    expect(paint.fill).toEqual({ ...shell, property: "background", value: "color-mix(in srgb, var(--accent), #fff 6%)" });
    expect(paint.image).toEqual(paint.fill); // the shorthand: a flat fill, no gradient
    expect(paint.shadow).toMatchObject({ ...shell, property: "box-shadow" });
    expect(paint.ink).toEqual({ selector: ".demo-wizard .btn.primary", file: "src/styles.css", property: "color", value: "#102d30" });

    // The demo's accent arrives inline from the tenant branding (App.tsx). The
    // resulting fill is the one Chromium renders today: color(srgb 0.2885 0.8009 0.7641).
    expect(customProperty(button, "--accent", demoPage)).toBe(branding.accentColor);
    expect(paint.fillColour).toBe("#4accc3");
    expect(hexContrast(paint.inkColour, paint.fillColour)).toBeGreaterThanOrEqual(4.5);

    expect(paint.deadByLoadOrder).toEqual([]);
    expect(paint.inMediaQueries).toEqual([]);
  });

  it("paints the connected request page's button with the same mix of its own accent and a white label", async () => {
    const tenantId = "11111111-1111-4111-8111-111111111111";
    const row = { id: "22222222-2222-4222-8222-222222222222", tenant_id: tenantId, name: "Preview service", currency: "USD", base_price: 1000, duration_minutes: 60, active: true };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify([row]), { status: 200, headers: { "Content-Type": "application/json" } })),
    );
    render(
      createElement(ConnectedCheckout, {
        config: { url: "https://example.supabase.co", publishableKey: "sb_publishable_synthetic_fixture", tenantId },
      }),
    );
    const button = await screen.findByRole("button", { name: "Save unconfirmed request" });
    const paint = paintOf(button, connectedPage);

    expect(paint.fill).toEqual({
      selector: ".checkout-shell .btn.primary",
      file: "src/customer-blueprints.css",
      property: "background",
      value: "color-mix(in srgb, var(--accent), #fff 6%)",
    });
    expect(paint.ink).toEqual({ selector: ".btn.primary", file: "src/styles.css", property: "color", value: "#fff" });
    // No accent is set inline here: the real flows' indigo fallback from :root.
    expect(customProperty(button, "--accent", connectedPage)).toBe("#4f46e5");
    expect(paint.fillColour).toBe("#5a51e7");
    expect(hexContrast(paint.inkColour, paint.fillColour)).toBeGreaterThanOrEqual(4.5);
    // Nothing demo-only reaches the real page.
    expect(paint.selectors.filter((selector) => selector.includes(".demo-wizard"))).toEqual([]);

    expect(paint.deadByLoadOrder).toEqual([]);
    expect(paint.inMediaQueries).toEqual([]);
  });
});
