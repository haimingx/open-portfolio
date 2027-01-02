import { describe, expect, it } from 'vitest';
import { CARD_DESIGNS } from '@/lib/card';
import { pageStyleCss } from '@/lib/page-style';
import { CARD_STYLES } from '@/lib/view-state';
import { PAGE_PALETTES } from './spec';
import {
  isPagePalette,
  PAGE_DESIGNS,
  pageEraColor,
  pageLayerSideVars,
  pageRamp,
  pageSwatchBackground,
  scopedPageStyleCss,
} from './theme';

describe('portfolio page themes', () => {
  it('matches host CARD_STYLES and CARD_DESIGNS 1:1 with zero off-brand palettes', () => {
    expect([...PAGE_PALETTES]).toEqual([...CARD_STYLES]);
    expect(PAGE_DESIGNS).toBe(CARD_DESIGNS);
    expect(isPagePalette('mono')).toBe(false);
    expect(isPagePalette('neon')).toBe(false);

    for (const palette of PAGE_PALETTES) {
      expect(isPagePalette(palette)).toBe(true);
      const design = PAGE_DESIGNS[palette];
      expect(design.ramp).toHaveLength(6);
      expect(design.text).toHaveLength(6);
      expect(pageSwatchBackground(design)).toContain('linear-gradient');
      expect(pageRamp(palette, 3)).toHaveLength(3);
      expect(pageEraColor(palette, 6).color).toBe(design.restBg);
    }

    expect(pageLayerSideVars('fade', 0, 2)).toHaveProperty('--side-bg');
    expect(pageLayerSideVars('vivid', 0, 2)).toEqual({});
  });

  it('delegates :root styling directly to host pageStyleCss and scopes Studio preview selectors cleanly', () => {
    expect(scopedPageStyleCss('vivid', 'auto', ':root')).toBe(pageStyleCss('vivid'));
    expect(scopedPageStyleCss('fade', 'dark', ':root')).toBe(pageStyleCss('fade'));

    const studioLight = scopedPageStyleCss('blend', 'light', '.studio-preview-surface');
    expect(studioLight).toContain('.studio-preview-surface {');
    expect(studioLight).toContain('.studio-preview-surface .layer[style*="--side-bg"]');
    expect(studioLight).not.toContain(':root');

    const studioDark = scopedPageStyleCss('soft', 'dark', '.studio-preview-surface');
    expect(studioDark).toContain('.studio-preview-surface { color-scheme:dark');
    expect(studioDark).not.toContain(':root');
  });

  it('rejects unsafe CSS selectors in scopedPageStyleCss', () => {
    expect(() => scopedPageStyleCss('vivid', 'light', '.x { background: red }')).toThrow(
      /Invalid CSS selector/i,
    );
    expect(() => scopedPageStyleCss('vivid', 'light', '.x; @import url(evil)')).toThrow(
      /Invalid CSS selector/i,
    );
  });
});
