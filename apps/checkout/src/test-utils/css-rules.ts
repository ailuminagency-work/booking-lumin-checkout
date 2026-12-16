import { readFileSync } from "node:fs";

/**
 * Test helper: read the DECLARED rules of the checkout's stylesheets as text.
 * jsdom does not load these files or resolve custom properties, so the rendered
 * result is measured in a browser; these guards keep the declarations that the
 * measurements depend on from drifting.
 */
export interface CssRule {
  file: string;
  /** The enclosing @media / @supports prelude, or null at the top level. */
  media: string | null;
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

function parseDeclarations(body: string): Map<string, string> {
  const declarations = new Map<string, string>();
  for (const part of body.split(";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    declarations.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim().replace(/\s+/g, " "));
  }
  return declarations;
}

/** Every style rule of a stylesheet, including those inside @media blocks. */
export function parseCss(source: string, file = ""): CssRule[] {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@import\s+[^;]+;/g, "");
  const rules: CssRule[] = [];
  const walk = (block: string, media: string | null) => {
    let index = 0;
    while (index < block.length) {
      const open = block.indexOf("{", index);
      if (open === -1) break;
      const prelude = block.slice(index, open).trim();
      let depth = 1;
      let close = open + 1;
      while (close < block.length && depth > 0) {
        if (block[close] === "{") depth += 1;
        if (block[close] === "}") depth -= 1;
        close += 1;
      }
      const body = block.slice(open + 1, close - 1);
      if (prelude.startsWith("@")) {
        if (/^@(media|supports)\b/.test(prelude)) walk(body, prelude);
      } else {
        rules.push({ file, media, selectors: splitSelectors(prelude), declarations: parseDeclarations(body) });
      }
      index = close;
    }
  };
  walk(text, null);
  return rules;
}

/** Read and parse a stylesheet relative to the app root (vitest's cwd). */
export function readCss(path: string): CssRule[] {
  return parseCss(readFileSync(path, "utf8"), path);
}

/** Merged declarations of every top-level rule that lists exactly `selector`, later ones winning. */
export function declaredIn(rules: readonly CssRule[], selector: string): Map<string, string> {
  const merged = new Map<string, string>();
  for (const rule of rules) {
    if (rule.media !== null || !rule.selectors.includes(selector)) continue;
    for (const [property, value] of rule.declarations) merged.set(property, value);
  }
  return merged;
}

/** WCAG 2 contrast ratio of two #rgb / #rrggbb colours. */
export function contrast(a: string, b: string): number {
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
