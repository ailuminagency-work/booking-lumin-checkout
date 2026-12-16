import { describe, expect, it } from "vitest";
import { contrast, declaredIn, readCss, type CssRule } from "./test-utils/css-rules";

/**
 * `.checkout-shell` is shared: the demo wizard (App.tsx Shell) AND the real
 * connected request page (connected/ConnectedCheckout.tsx) carry it. The demo's
 * own look (15px text, mint gradient, dark label ink, sticky-bar scroll margins,
 * demo tokens) must therefore live on the demo-only `.demo-wizard` class.
 * Measured in Chromium when written: with these rules on .checkout-shell the
 * connected page's primary button read 2.61:1, its fields 15.2px with a 1.28:1
 * edge; after the change 5.59:1, 16px and 4.31:1.
 */
const styles = readCss("src/styles.css");
const blueprints = readCss("src/customer-blueprints.css");
const selection = readCss("src/steps/service-selection.css");
const panels = readCss("src/steps/configurator-panels.css");
const connected = readCss("src/connected/connected-checkout.css");
const all: CssRule[] = [...styles, ...blueprints, ...selection, ...panels, ...connected];

/** Selectors that reach the shared shell without being limited to the demo. */
const sharedShellSelectors = all.flatMap((rule) =>
  rule.selectors
    .filter((selector) => selector.includes(".checkout-shell") && !selector.includes(".demo-wizard"))
    .map((selector) => ({ selector, rule })),
);

describe("shared .checkout-shell rules carry nothing demo-only", () => {
  it("finds the shared rules to check", () => {
    expect(sharedShellSelectors.length).toBeGreaterThan(20);
  });

  it("sets no demo text size, scroll margin or demo token", () => {
    for (const { selector, rule } of sharedShellSelectors) {
      const declared = rule.declarations;
      expect(declared.get("font-size"), selector).not.toBe("15px");
      expect(declared.has("scroll-margin-bottom"), selector).toBe(false);
      for (const token of ["--on-accent", "--field-border", "--wizard-bar-height", "--accent-strong"]) {
        expect(declared.has(token), `${selector} ${token}`).toBe(false);
      }
    }
  });

  it("leaves the primary button's label colour and mint gradient to the demo", () => {
    for (const { selector, rule } of sharedShellSelectors) {
      if (!selector.includes(".btn.primary")) continue;
      expect(rule.declarations.has("color"), selector).toBe(false);
      expect(rule.declarations.get("background") ?? "", selector).not.toMatch(/#4ad3c8|#33c0b5/);
    }
    // Outside the demo a primary button is the accent with white text: 5.6:1 on
    // the shell's accent mix, where the demo's dark ink read 2.6:1.
    expect(declaredIn(styles, ".btn.primary").get("color")).toBe("#fff");
    expect(declaredIn(styles, ".demo-wizard .btn.primary").get("color")).toBe("#102d30");
  });

  it("uses the demo's dark label ink only on demo-only controls", () => {
    for (const { selector, rule } of sharedShellSelectors) {
      if (rule.declarations.get("color") !== "#102d30") continue;
      expect(selector).toMatch(/calendar-day|slot-btn/);
    }
  });

  it("keeps the demo's own rules on .demo-wizard", () => {
    const demo = declaredIn(styles, ".demo-wizard");
    expect(demo.get("font-size")).toBe("15px");
    expect(demo.get("--wizard-bar-height")).toContain("var(--touch)");
    expect(declaredIn(styles, ".demo-wizard button").get("scroll-margin-bottom")).toContain(
      "var(--wizard-bar-height)",
    );
  });
});

describe("words split only where they cannot fit (D-CKD-01)", () => {
  it("breaks long words in the shell only when they overflow a whole line", () => {
    // `anywhere` also shrinks every flex cell below its longest word, which
    // split "$150.00", "When" and "Receipt" on phones.
    expect(declaredIn(blueprints, ".checkout-shell").get("overflow-wrap")).toBe("break-word");
  });

  it("lets free-text values, not labels or amounts, break anywhere", () => {
    const anywhere = all.flatMap((rule) =>
      rule.declarations.get("overflow-wrap") === "anywhere" ? rule.selectors : [],
    );
    expect(anywhere).toContain(".checkout-shell .receipt-row dd");
    for (const selector of anywhere) {
      expect(selector).not.toMatch(/^\.checkout-shell$|price-line|receipt-row dt|section-head|star-rating|pay-badge/);
    }
    const amount = declaredIn(styles, ".price-line-amount");
    expect(amount.get("white-space")).toBe("nowrap");
    expect(amount.get("flex")).toBe("0 0 auto");
  });
});

describe("focus rings in the shell (D-CKD-04)", () => {
  it("draws the shared ring at 3:1 or more on white and on the shell surface", () => {
    const ring = declaredIn(blueprints, ".checkout-shell :focus-visible").get("outline") ?? "";
    const colour = /#[0-9a-f]{6}\b/i.exec(ring)?.[0] ?? "";
    const surface = declaredIn(blueprints, ".checkout-shell").get("--surface") ?? "";
    expect(colour).not.toBe("");
    expect(contrast(colour, "#ffffff")).toBeGreaterThanOrEqual(3);
    expect(contrast(colour, surface)).toBeGreaterThanOrEqual(3);
  });

  it("never overrides it with the pale accent on the step disclosures", () => {
    for (const rule of [...selection, ...panels]) {
      for (const property of ["outline", "outline-color"]) {
        expect(rule.declarations.get(property) ?? "", rule.selectors.join(", ")).not.toContain("var(--accent)");
      }
    }
  });
});

describe("connected request page fields (real customers)", () => {
  const field = declaredIn(connected, ".checkout-shell.connected-request .request-field input");
  const select = declaredIn(connected, ".checkout-shell.connected-request .request-field select");
  const shell = declaredIn(blueprints, ".checkout-shell");

  it("keeps the entry text at 16px or more, so iOS Safari does not zoom", () => {
    for (const rule of [field, select]) {
      expect(rule.get("font")).toBe("inherit");
      expect(rule.get("font-size")).toBe("max(16px, 1rem)");
    }
  });

  it("draws each field's edge at 3:1 or more against the white panel and its own fill", () => {
    const panel = declaredIn(connected, ".checkout-shell.connected-request .request-panel").get("background");
    expect(panel).toBe("#fff");
    expect(field.get("background")).toBe("var(--surface)");
    const fill = shell.get("--surface") ?? "";
    for (const rule of [field, select]) {
      const edge = /^1px solid (#[0-9a-f]{6})$/i.exec(rule.get("border") ?? "")?.[1] ?? "";
      expect(edge, "a solid hex border").not.toBe("");
      expect(contrast(edge, "#ffffff")).toBeGreaterThanOrEqual(3);
      expect(contrast(edge, fill)).toBeGreaterThanOrEqual(3);
    }
  });
});
