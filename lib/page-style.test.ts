import { describe, expect, it } from 'vitest';
import { CARD_DESIGNS } from './card';
import { layerSideVars, pageStyleCss } from './page-style';
import type { CardStyle } from './view-state';

const ALL_STYLES: CardStyle[] = ['vivid', 'soft', 'fade', 'blend'];

describe('pageStyleCss', () => {
  it('omits legacy cutout ring tokens and keeps clean --side-bg rules in both light-mode blocks', () => {
    for (const style of ALL_STYLES) {
      const css = pageStyleCss(style);
      expect(css).not.toContain('--pile-gap');
      expect(css).not.toContain('--others-ring');
      expect(css).toContain(':root:not([data-theme="dark"]) .layer[style*="--side-bg"] { background: var(--side-bg); }');
      expect(css).toContain(':root[data-theme="light"] .layer[style*="--side-bg"] { background: var(--side-bg); }');
    }
  });

  it('emits --top-bg, --stage-bg, and --side-bg across all card styles', () => {
    for (const style of ALL_STYLES) {
      const css = pageStyleCss(style);
      const design = CARD_DESIGNS[style];
      expect(css).toContain(`--top-bg:${design.bg}`);
      expect(css).toContain(`--stage-bg:${design.side ?? design.bg}`);
    }
    expect(layerSideVars('vivid', 0, 3)).toEqual({});
    expect(layerSideVars('soft', 0, 3)).toEqual({});
    expect(layerSideVars('fade', 0, 3)['--side-bg']).toContain('linear-gradient(');
    expect(layerSideVars('blend', 0, 3)['--side-bg']).toContain('linear-gradient(90deg, transparent var(--split)');
  });
});
