import { bandStep, CARD_DESIGNS, fadeBackground } from '@/lib/card';
import { PAGE_PALETTES, type PageColorMode, type PagePalette } from './spec';

export interface PageDesign {
  name: string;
  group: 'Top' | 'Side';
  layout: 'flow' | 'fade' | 'side';
  ink: string;
  muted: string;
  ring: string;
  bg: string;
  head?: string;
  side?: string;
  ramp: string[];
  text: string[];
  restBg: string;
  restInk: string;
}

const MONO_DESIGN: PageDesign = {
  name: 'Mono',
  group: 'Top',
  layout: 'flow',
  ink: '#0B1410',
  muted: '#55615C',
  ring: '#9AA5A0',
  bg: '#F7F8F7',
  head: 'linear-gradient(180deg, #FFFFFF 0%, #EEF1EF 100%)',
  ramp: ['#F3F5F4', '#E4E9E6', '#CFD6D2', '#B2BCB7', '#8D9A93', '#4E5C56'],
  text: ['#0B1410', '#0B1410', '#0B1410', '#0B1410', '#0B1410', '#FFFFFF'],
  restBg: '#18211E',
  restInk: '#FFFFFF',
};

export const PAGE_DESIGNS: Record<PagePalette, PageDesign> = {
  ...CARD_DESIGNS,
  mono: MONO_DESIGN,
};

export function isPagePalette(value: string | null | undefined): value is PagePalette {
  return typeof value === 'string' && (PAGE_PALETTES as readonly string[]).includes(value);
}

const splitBackground = (color: string) =>
  `linear-gradient(90deg, transparent var(--split), ${color} var(--split))`;

export function pageSideBackground(palette: PagePalette, color: string): string | null {
  const d = PAGE_DESIGNS[palette];
  if (d.layout === 'fade') return fadeBackground(color, d.bg);
  if (d.layout === 'side') return splitBackground(color);
  return null;
}

export function pageRamp(
  palette: PagePalette,
  layerCount: number,
): Array<{ color: string; ink: string }> {
  const d = PAGE_DESIGNS[palette];
  return Array.from({ length: layerCount }, (_, i) => {
    const idx = bandStep(i, layerCount) - 1;
    return { color: d.ramp[idx], ink: d.text[idx] ?? d.ink };
  });
}

export function pageEraColor(palette: PagePalette, band: number): { color: string; ink: string } {
  const d = PAGE_DESIGNS[palette];
  const colors = [...d.ramp, d.restBg];
  const inks = [...d.text, d.restInk];
  const clamped = Math.max(0, Math.min(band, colors.length - 1));
  return { color: colors[clamped], ink: inks[clamped] ?? d.ink };
}

const sideVars = (palette: PagePalette, color: string): Record<string, string> => {
  const bg = pageSideBackground(palette, color);
  return bg ? { '--side-bg': bg } : {};
};

export const pageLayerSideVars = (
  palette: PagePalette,
  index: number,
  count: number,
): Record<string, string> =>
  sideVars(palette, PAGE_DESIGNS[palette].ramp[bandStep(index, count) - 1]);

export const pageEraSideVars = (palette: PagePalette, band: number): Record<string, string> =>
  sideVars(palette, pageEraColor(palette, band).color);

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

const DARK_DEFAULT_RAMP_VARS = [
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

const DARK_MONO_RAMP_VARS = [
  '--l1:#18201D',
  '--l2:#232D29',
  '--l3:#33403A',
  '--l4:#4A5A53',
  '--l5:#6F8078',
  '--l6:#A8B7B0',
  '--f1:#E6EEE9',
  '--f2:#E6EEE9',
  '--f3:#FFFFFF',
  '--f4:#FFFFFF',
  '--f5:#0B1410',
  '--f6:#0B1410',
  '--l7:#DCE4E0',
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
  const d = PAGE_DESIGNS[palette];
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

function darkPaletteVars(palette: PagePalette, includeSurface: boolean): string {
  const rampVars = palette === 'mono' ? DARK_MONO_RAMP_VARS : DARK_DEFAULT_RAMP_VARS;
  const vars = [...(includeSurface ? DARK_SURFACE_VARS : []), ...rampVars];
  return `{ ${vars.join(';')} }`;
}

/**
 * Generates palette & light/dark CSS scoped either to `:root` (public `/p/[slug]` pages)
 * or to a contained preview surface selector (e.g. `.studio-preview-surface`) without leaking tokens.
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

  const isRoot = safeSelector === ':root';
  const lightBlock = lightPaletteVars(palette, !isRoot || colorMode === 'light');
  const darkBlock = darkPaletteVars(palette, !isRoot || colorMode === 'dark');
  const sideRule = (prefix: string) =>
    `${prefix} .layer[style*="--side-bg"] { background: var(--side-bg); }`;

  if (isRoot) {
    if (colorMode === 'light') {
      return `:root:not([data-theme="dark"]) ${lightBlock}
${sideRule(':root:not([data-theme="dark"])')}
:root[data-theme="dark"] ${darkBlock}`;
    }
    if (colorMode === 'dark') {
      return `:root:not([data-theme="light"]) ${darkBlock}
:root[data-theme="light"] ${lightBlock}
${sideRule(':root[data-theme="light"]')}`;
    }
    // Auto mode follows OS preference and respects manual <ThemeToggle /> overrides on :root[data-theme].
    return `@media (prefers-color-scheme: light) {
  :root:not([data-theme="dark"]) ${lightBlock}
  ${sideRule(':root:not([data-theme="dark"])')}
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) ${darkBlock}
}
:root[data-theme="light"] ${lightBlock}
${sideRule(':root[data-theme="light"]')}
:root[data-theme="dark"] ${darkBlock}`;
  }

  // Scoped container selector (e.g. `.studio-preview-surface`): never touches `:root`.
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
