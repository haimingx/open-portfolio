import { describe, expect, it } from 'vitest';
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
  it('supports vivid, soft, fade, blend, and mono palettes with matching ramp & ink arrays', () => {
    for (const palette of PAGE_PALETTES) {
      expect(isPagePalette(palette)).toBe(true);
      const design = PAGE_DESIGNS[palette];
      expect(design.ramp).toHaveLength(6);
      expect(design.text).toHaveLength(6);
      expect(pageSwatchBackground(design)).toContain('linear-gradient');
      expect(pageRamp(palette, 3)).toHaveLength(3);
      expect(pageEraColor(palette, 6).color).toBe(design.restBg);
    }

    expect(isPagePalette('neon')).toBe(false);
    expect(pageLayerSideVars('fade', 0, 2)).toHaveProperty('--side-bg');
    expect(pageLayerSideVars('mono', 0, 2)).toEqual({});
  });

  it('generates scoped CSS for both :root and isolated studio preview containers', () => {
    const rootAuto = scopedPageStyleCss('mono', 'auto', ':root');
    expect(rootAuto).toContain(':root[data-theme="light"]');
    expect(rootAuto).toContain(':root[data-theme="dark"]');
    expect(rootAuto).toContain('--l6:#4E5C56');
    expect(rootAuto).toContain('--l1:#18201D');

    const rootDark = scopedPageStyleCss('fade', 'dark', ':root');
    expect(rootDark).toContain(':root:not([data-theme="light"])');

    const studioLight = scopedPageStyleCss('blend', 'light', '.studio-preview-surface');
    expect(studioLight).toContain('.studio-preview-surface {');
    expect(studioLight).toContain('.studio-preview-surface .layer[style*="--side-bg"]');
    expect(studioLight).not.toContain(':root');

    const studioDark = scopedPageStyleCss('mono', 'dark', '.studio-preview-surface');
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
