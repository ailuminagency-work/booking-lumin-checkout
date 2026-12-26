import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { AdaptedShell } from '@lumin/flow-ui';
import { PAID_SIMPLE_ACCENT_COLORS } from '@lumin/runtime-client';
import { SiteProfile } from '@lumin/workflow';
import { contrast } from './test-utils/css-rules';

/**
 * The embedded booking widget is drawn on the business's own website, light or
 * dark, in the colours the owner saved and reviewed in the owner previews. These
 * guards read the DECLARED rules of customer-runtime.css as text (jsdom does not
 * resolve custom properties); the rendered result was measured in Chromium with
 * light, dark and minimum-contrast profiles and every allowed accent.
 *
 * The contract: every colour is the owner's (--site-surface, --site-text,
 * --site-primary, --site-ink, --site-line; --site-secondary for shadows only), and
 * text and focusable controls are only ever drawn on fills whose contrast the
 * SiteProfile contract guarantees.
 */
type Rule = {selectors: string[]; declarations: Map<string,string>; media: string | null};
function parse(source: string): Rule[] {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  const walk = (block: string, media: string | null) => {
    let index = 0;
    while (index < block.length) {
      const open = block.indexOf('{', index);
      if (open === -1) break;
      const prelude = block.slice(index, open).trim();
      let depth = 1, close = open + 1;
      while (close < block.length && depth > 0) {
        if (block[close] === '{') depth++;
        if (block[close] === '}') depth--;
        close++;
      }
      const body = block.slice(open + 1, close - 1);
      if (prelude.startsWith('@')) walk(body, prelude);
      else {
        const declarations = new Map<string,string>();
        for (const part of body.split(';')) {
          const colon = part.indexOf(':');
          if (colon > 0) declarations.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim().replace(/\s+/g, ' '));
        }
        let depthParen = 0, current = '';
        const selectors: string[] = [];
        for (const ch of prelude) {
          if (ch === '(') depthParen++;
          if (ch === ')') depthParen--;
          if (ch === ',' && depthParen === 0) {selectors.push(current); current = '';} else current += ch;
        }
        selectors.push(current);
        rules.push({selectors: selectors.map(s => s.trim().replace(/\s+/g, ' ')), declarations, media});
      }
      index = close;
    }
  };
  walk(text, null);
  return rules;
}
const source = readFileSync('src/customer-runtime.css', 'utf8');
const rules = parse(source);
const shared = parse(readFileSync('../../packages/flow-ui/src/adapted-journey.css', 'utf8'));
const theme = ['--site-surface', '--site-text', '--site-primary', '--site-ink', '--site-line'];
const colourProperty = /^(color|background(-color|-image)?|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?|outline(-color)?|box-shadow|accent-color|caret-color|fill|stroke|text-decoration(-color)?|column-rule(-color)?)$/;
const declared = (property: string) => rules.flatMap(rule => {
  const value = rule.declarations.get(property);
  return value === undefined ? [] : [{rule, value}];
});

describe('customer runtime colours come only from the owner theme', () => {
  it('finds the rules to check', () => {
    expect(rules.length).toBeGreaterThan(30);
    expect(declared('color').length).toBeGreaterThan(5);
  });

  it('declares no fixed colour, gradient or tint of its own', () => {
    const text = source.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(text).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(text).not.toMatch(/\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i);
    expect(text).not.toMatch(/gradient\(/i);
    for (const rule of rules) for (const [property, value] of rule.declarations) {
      if (!colourProperty.test(property)) continue;
      const vars = [...value.matchAll(/var\((--[\w-]+)\)/g)].map(m => m[1]!);
      for (const name of vars) {
        const allowed = property === 'box-shadow' ? [...theme, '--site-secondary'] : theme;
        expect(allowed, `${rule.selectors[0]} ${property}: ${value}`).toContain(name);
      }
      // What remains may only be lengths, keywords and the colour-mix used for the raised shadow.
      const rest = value.replace(/var\(--[\w-]+\)/g, '').replace(/color-mix\(in srgb,/g, '(')
        .replace(/[\d.]+(px|em|%)?/g, '').replace(/[(),]/g, ' ').trim().split(/\s+/).filter(Boolean);
      for (const word of rest)
        expect(['solid', 'dashed', 'none', 'transparent', 'currentcolor', 'inherit', 'inset', '-'], `${rule.selectors[0]} ${property}: ${value}`)
          .toContain(word.toLowerCase());
    }
  });

  it('never redefines the theme and keeps every rule inside the widget', () => {
    for (const rule of rules) {
      for (const property of rule.declarations.keys()) expect(property.startsWith('--site-'), property).toBe(false);
      for (const selector of rule.selectors) {
        expect(selector, selector).toContain('.customer-runtime');
        expect(selector).not.toMatch(/(^|\s|,)(html|body|:root|:host)\b/);
      }
      expect(rule.declarations.get('position') ?? '').not.toBe('fixed');
      expect(rule.declarations.has('z-index')).toBe(false);
    }
    expect(source).not.toMatch(/@import|url\(/);
  });

  it('draws text only on fills with a guaranteed contrast and never fades it', () => {
    const pair: Record<string,string> = {
      'var(--site-surface)': 'var(--site-text)',
      'var(--site-text)': 'var(--site-surface)',
      'var(--site-primary)': 'var(--site-ink)',
    };
    for (const rule of rules) {
      const fill = rule.declarations.get('background') ?? rule.declarations.get('background-color');
      const color = rule.declarations.get('color');
      const name = rule.selectors.join(', ');
      if (fill !== undefined) {
        expect(Object.keys(pair), name).toContain(fill);
        // A rule that paints a fill also states the text drawn on it.
        expect(color, name).toBe(pair[fill]);
      } else if (color !== undefined) {
        expect(color, name).toBe('var(--site-text)');
      }
      expect(rule.declarations.has('background-image'), name).toBe(false);
      if (rule.declarations.has('opacity')) expect(rule.selectors.every(s => s.endsWith(':disabled')), name).toBe(true);
    }
  });

  it('frames secondary controls and time options in the text colour on the surface', () => {
    const control = (selector: string) => rules.filter(r => r.media === null && r.selectors.includes(selector))
      .reduce((all, r) => new Map([...all, ...r.declarations]), new Map<string,string>());
    for (const selector of ['.adapted-journey .customer-runtime button:not(.primary)',
      '.adapted-journey .customer-runtime .booking-times button[data-testid=booking-option]']) {
      const rule = control(selector);
      expect(rule.get('border'), selector).toBe('1px solid var(--site-text)');
      expect(rule.get('background'), selector).toBe('var(--site-surface)');
    }
    expect(control('.adapted-journey .customer-runtime button.primary').get('background')).toBe('var(--site-primary)');
  });

  it('keeps the shared focus ring in the text colour and never removes or recolours it', () => {
    const ring = shared.find(rule => rule.selectors.some(s => s.endsWith(':focus-visible') && s.includes('.journey-surface')));
    expect(ring?.declarations.get('outline')).toBe('3px solid var(--site-text)');
    for (const rule of rules) for (const [property, value] of rule.declarations) {
      if (!property.startsWith('outline')) continue;
      expect(value, rule.selectors[0]).not.toMatch(/none|transparent/);
      if (property === 'outline' || property === 'outline-color') expect(value, rule.selectors[0]).toContain('var(--site-text)');
    }
  });

  it('marks the current step by fill, frame and weight, and done steps by their frame', () => {
    const step = rules.find(r => r.selectors.includes('.adapted-journey .customer-runtime .phase-track li[aria-current=step]'))!;
    expect(step.declarations.get('background')).toBe('var(--site-text)');
    expect(step.declarations.get('color')).toBe('var(--site-surface)');
    expect(step.declarations.get('border')).toBe('2px solid var(--site-text)');
    expect(step.declarations.get('font-weight')).toBe('700');
    const done = rules.find(r => r.selectors.includes('.adapted-journey .customer-runtime .phase-track li.done'))!;
    expect(done.declarations.get('border-color')).toBe('var(--site-text)');
  });
});

// The pairs above are only as strong as the saved theme. Every saved theme
// passes SiteProfile, so SiteProfile must accept a theme exactly when its text
// reads at 4.5:1 or more on its surface and its accent stands out at 3:1 or
// more. Checked for every accent the product offers on light and dark surfaces,
// for the weakest profiles the schema still accepts, and on either side of both
// thresholds. The ratios are computed here, not with the schema's own helper.
const surfaces = [['#ffffff', '#111827'], ['#faf8f0', '#191919'], ['#0f172a', '#f8fafc'], ['#111111', '#eeeeee']] as const;
const base = {origin: 'https://site.example.test', platform: 'generic', headingFont: 'Georgia', bodyFont: 'Arial',
  secondary: '#012830', radius: 14, spacing: 12, button: 'rounded', input: 'outlined', card: 'flat', motion: 'none',
  mobile: 390, tablet: 810, desktop: 1200, componentRefs: []} as const;
type Theme = {primary: string; surface: string; text: string};
// Just under and just over each threshold, with the other pair well clear of its own.
const edges = [
  {name: 'text just under 4.5:1', accepted: false, theme: {primary: '#4f46e5', surface: '#ffffff', text: '#787878'}},
  {name: 'text just over 4.5:1', accepted: true, theme: {primary: '#4f46e5', surface: '#ffffff', text: '#767676'}},
  {name: 'primary just under 3:1', accepted: false, theme: {primary: '#979797', surface: '#ffffff', text: '#111827'}},
  {name: 'primary just over 3:1', accepted: true, theme: {primary: '#949494', surface: '#ffffff', text: '#111827'}},
] as const;
const candidates: Theme[] = [
  ...PAID_SIMPLE_ACCENT_COLORS.flatMap(primary => surfaces.map(([surface, text]) => ({primary, surface, text}))),
  {primary: '#949494', surface: '#ffffff', text: '#767676'},
  {primary: '#6e6e6e', surface: '#1b1b1b', text: '#8c8c8c'},
  {primary: '#ffffff', surface: '#767676', text: '#000000'},
  ...edges.map(edge => edge.theme),
];
const profileOf = (theme: Theme) => ({...base, ...theme});
const accepts = (theme: Theme) => SiteProfile.safeParse(profileOf(theme)).success;
const label = (theme: Theme) => `${theme.primary} and text ${theme.text} on ${theme.surface}`;
const textRatio = (theme: Theme) => contrast(theme.text, theme.surface);
const primaryRatio = (theme: Theme) => contrast(theme.primary, theme.surface);

describe('SiteProfile accepts a theme exactly when its text and accent contrast hold', () => {
  it('has edge themes on the side of the threshold their names give', () => {
    for (const {name, theme} of edges) {
      const [measured, threshold] = name.startsWith('text') ? [textRatio(theme), 4.5] : [primaryRatio(theme), 3];
      expect(measured >= threshold, name).toBe(name.includes('over'));
      expect(Math.abs(measured - threshold), name).toBeLessThan(0.1);
      // The other pair is well clear, so only the named threshold decides.
      expect(name.startsWith('text') ? primaryRatio(theme) : textRatio(theme), name).toBeGreaterThan(6);
    }
  });

  it.each(edges.map(edge => [edge.name, edge] as const))('%s', (_, {theme, accepted}) => {
    expect(accepts(theme)).toBe(accepted);
  });

  it.each(candidates.map(theme => [label(theme), theme] as const))('%s', (_, theme) => {
    expect(accepts(theme)).toBe(textRatio(theme) >= 4.5 && primaryRatio(theme) >= 3);
  });

  it('accepts each allowed accent on light surfaces and some on dark ones', () => {
    for (const accent of PAID_SIMPLE_ACCENT_COLORS)
      expect(candidates.some(t => t.primary === accent && t.surface === '#ffffff' && accepts(t))).toBe(true);
    expect(candidates.some(t => t.surface === '#0f172a' && accepts(t))).toBe(true);
  });
});

describe('every accepted theme gets a button ink that reads on its accent', () => {
  const accepted = candidates.filter(accepts);
  it.each(accepted.map(theme => [label(theme), theme] as const))('%s', (_, theme) => {
    const view = render(<AdaptedShell profile={SiteProfile.parse(profileOf(theme))} state="READY"><p>Sample</p></AdaptedShell>);
    const ink = view.getByTestId('adapted-journey').style.getPropertyValue('--site-ink');
    // Primary actions: the ink AdaptedShell chose, on the accent.
    expect(contrast(ink, theme.primary)).toBeGreaterThanOrEqual(4.5);
    view.unmount();
  });
});
