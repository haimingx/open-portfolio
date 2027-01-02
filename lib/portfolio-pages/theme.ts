import { CARD_DESIGNS, cardRamp, eraColor, fadeBackground } from '@/lib/card';
import { eraSideVars, layerSideVars, pageStyleCss } from '@/lib/page-style';
import type { CardStyle } from '@/lib/view-state';
import { PAGE_PALETTES, type PageColorMode, type PagePalette } from './spec';

export type PageDesign = (typeof CARD_DESIGNS)[CardStyle];

// Single source of truth: custom portfolio pages share the exact 4 host CARD_DESIGNS palettes.
export const PAGE_DESIGNS: Record<PagePalette, PageDesign> = CARD_DESIGNS;

export function isPagePalette(value: string | null | undefined): value is PagePalette {
  return typeof value === 'string' && (PAGE_PALETTES as readonly string[]).includes(value);
}

const splitBackground = (color: string) =>
  `linear-gradient(90deg, transparent var(--split), ${color} var(--split))`;

export function pageSideBackground(palette: PagePalette, color: string): string | null {
  const d = CARD_DESIGNS[palette];
  if (d.layout === 'fade') return fadeBackground(color, d.bg);
  if (d.layout === 'side') return splitBackground(color);
  return null;
}

export function pageRamp(
  palette: PagePalette,
  layerCount: number,
): Array<{ color: string; ink: string }> {
  const d = CARD_DESIGNS[palette];
  return cardRamp(palette, layerCount).map((color) => ({ color, ink: d.text[0] }));
}

export function pageEraColor(palette: PagePalette, band: number): { color: string; ink: string } {
  const d = CARD_DESIGNS[palette];
  const color = eraColor(palette, band);
  return { color, ink: color === d.restBg ? d.restInk : d.text[0] };
}

export const pageLayerSideVars = (
  palette: PagePalette,
  index: number,
  count: number,
): Record<string, string> => layerSideVars(palette, index, count);

export const pageEraSideVars = (palette: PagePalette, band: number): Record<string, string> =>
  eraSideVars(palette, band);

export function pageSwatchBackground(d: PageDesign): string {
  const bands = `linear-gradient(180deg, ${d.ramp[2]} 0 50%, ${d.ramp[5]} 50%)`;
  if (d.layout === 'flow') {
    return `${d.head ?? d.bg} top / 100% 40% no-repeat, ${bands} bottom / 100% 60% no-repeat`;
  }
  if (d.layout === 'fade') {
    return `linear-gradient(90deg, ${d.bg} 30%, transparent 64%), ${bands}`;
  }
  return `${d.side ?? d.bg} left / 42% 100% no-repeat, ${bands}`;
}

const SAFE_SELECTOR_RE = /^(?::root|[.#a-zA-Z][a-zA-Z0-9_\-.#[\]="':\s>]*)$/;

const LIGHT_SURFACE_VARS = [
  'color-scheme:light',
  '--paper:#FFFFFF',
  '--ink:#0B1410',
  '--muted:#5C6863',
  '--rule:#E3E8E5',
  '--wash:#F2F5F3',
  '--health-critical:#B3261E',
  '--health-low:#C8473D',
];

const DARK_SURFACE_VARS = [
  'color-scheme:dark',
  '--paper:#0E1412',
  '--ink:#E6EEE9',
  '--muted:#98A69F',
  '--rule:#27322D',
  '--wash:#18201C',
  '--health-critical:#FF6B6B',
  '--health-low:#FFA39B',
];

const DARK_HOST_RAMP_VARS = [
  '--l1:#143C2E',
  '--l2:#17664A',
  '--l3:#0FA968',
  '--l4:#38CF7A',
  '--l5:#7FDD3A',
  '--l6:#BDE531',
  '--f1:#FFFFFF',
  '--f2:#FFFFFF',
  '--f3:#0B1410',
  '--f4:#0B1410',
  '--f5:#0B1410',
  '--f6:#0B1410',
  '--l7:#D9F27C',
  '--f7:#0B1410',
  '--top-bg:#0E1412',
  '--lead-bg:none',
  '--stage-bg:none',
  '--others-bg:none',
  '--others-ink:#98A69F',
  '--others-rule:#27322D',
  '--others-name:#E6EEE9',
];

function lightPaletteVars(palette: PagePalette, includeSurface: boolean): string {
  const d = CARD_DESIGNS[palette];
  const top = d.layout === 'flow';
  const vars = [
    ...(includeSurface ? LIGHT_SURFACE_VARS : []),
    ...d.ramp.map((color, i) => `--l${i + 1}:${color}`),
    ...d.text.map((color, i) => `--f${i + 1}:${color}`),
    `--top-bg:${d.bg}`,
    `--lead-bg:${top ? (d.head ?? d.bg) : 'none'}`,
    `--stage-bg:${d.side ?? d.bg}`,
    `--others-bg:${pageSideBackground(palette, d.restBg) ?? d.restBg}`,
    `--others-ink:${d.restInk}`,
    '--others-rule:transparent',
    `--others-name:${top ? d.restInk : d.ink}`,
    `--l7:${d.restBg}`,
    `--f7:${d.restInk}`,
  ];
  return `{ ${vars.join(';')} }`;
}

function darkPaletteVars(includeSurface: boolean): string {
  const vars = [...(includeSurface ? DARK_SURFACE_VARS : []), ...DARK_HOST_RAMP_VARS];
  return `{ ${vars.join(';')} }`;
}

/**
 * Generates host palette CSS: delegates directly to host pageStyleCss() for `:root` so
 * public `/p/[slug]` pages respect the site-wide ThemeToggle 1:1 with `/[address]` and `/vs/`,
 * and scopes tokens cleanly to isolated Studio preview surfaces when a container selector is passed.
 */
export function scopedPageStyleCss(
  palette: PagePalette,
  colorMode: PageColorMode = 'auto',
  selector = ':root',
): string {
  const safeSelector = selector.trim();
  if (!SAFE_SELECTOR_RE.test(safeSelector)) {
    throw new Error(`Invalid CSS selector "${selector}".`);
  }

  if (safeSelector === ':root') {
    return pageStyleCss(palette);
  }

  const lightBlock = lightPaletteVars(palette, true);
  const darkBlock = darkPaletteVars(true);
  const sideRule = (prefix: string) =>
    `${prefix} .layer[style*="--side-bg"] { background: var(--side-bg); }`;

  if (colorMode === 'light') {
    return `${safeSelector} ${lightBlock}
${sideRule(safeSelector)}`;
  }
  if (colorMode === 'dark') {
    return `${safeSelector} ${darkBlock}`;
  }
  return `@media (prefers-color-scheme: light) {
  :root:not([data-theme="dark"]) ${safeSelector} ${lightBlock}
  ${sideRule(`:root:not([data-theme="dark"]) ${safeSelector}`)}
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) ${safeSelector} ${darkBlock}
}
:root[data-theme="light"] ${safeSelector} ${lightBlock}
${sideRule(`:root[data-theme="light"] ${safeSelector}`)}
:root[data-theme="dark"] ${safeSelector} ${darkBlock}`;
}
