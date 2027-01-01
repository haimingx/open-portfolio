import { describe, expect, it } from 'vitest';
import { CARD_DESIGNS } from './card';
import { pageStyleCss } from './page-style';
import type { CardStyle } from './view-state';

const ALL_STYLES: CardStyle[] = ['vivid', 'soft', 'fade', 'blend'];

describe('pageStyleCss', () => {
  it('sets a solid --pile-gap alongside --side-bg in both light-mode blocks', () => {
    for (const style of ALL_STYLES) {
      const css = pageStyleCss(style);
      expect(css).toContain(
        ':root:not([data-theme="dark"]) .layer[style*="--side-bg"] { background: var(--side-bg); --pile-gap: var(--top-bg); }',
      );
      expect(css).toContain(
        ':root[data-theme="light"] .layer[style*="--side-bg"] { background: var(--side-bg); --pile-gap: var(--top-bg); }',
      );
    }
  });

  it('keeps --top-bg a solid color for every card style and matching --stage-bg on fade', () => {
    for (const style of ALL_STYLES) {
      const css = pageStyleCss(style);
      const bg = CARD_DESIGNS[style].bg;
      expect(css).toContain(`--top-bg:${bg}`);
      expect(bg).not.toContain('gradient');
    }
    const fadeCss = pageStyleCss('fade');
    expect(fadeCss).toContain(`--stage-bg:${CARD_DESIGNS.fade.bg}`);
    const blendCss = pageStyleCss('blend');
    expect(blendCss).toContain('--stage-bg:linear-gradient(');
    expect(blendCss).not.toContain('--pile-gap: var(--stage-bg)');
  });
});
