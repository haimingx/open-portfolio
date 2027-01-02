import { describe, expect, it } from 'vitest';
import { PageSpecV1Schema } from './spec';
import { buildPageFromTemplate, PAGE_TEMPLATE_IDS } from './templates';

const W1 = {
  id: 'w1',
  address: '0x1111111111111111111111111111111111111111',
  ensName: 'vitalik.eth',
  label: 'Main',
};
const W2 = {
  id: 'w2',
  address: '0x2222222222222222222222222222222222222222',
  ensName: 'treasury.eth',
  label: 'Treasury',
};

describe('starter templates', () => {
  it('produces valid PageSpecV1 objects for every starter template', () => {
    for (const templateId of PAGE_TEMPLATE_IDS) {
      const wallets = templateId === 'head-to-head-brief' ? [W1, W2] : [W1];
      const spec = buildPageFromTemplate({ templateId, wallets });
      const check = PageSpecV1Schema.safeParse(spec);
      expect(check.success, `Template ${templateId} failed validation`).toBe(true);
      expect(spec.subtitle).toBeTruthy();
      expect(spec.subtitle).not.toMatch(/snapshot|\b\d{4}-\d{2}-\d{2}\b/i);
      expect(spec.blocks.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('applies title, subtitle, narrative, and theme overrides and clips long titles cleanly', () => {
    const longTitle = 'A'.repeat(110);
    const spec = buildPageFromTemplate({
      templateId: 'multi-wallet-treasury',
      wallets: [W1, W2],
      title: longTitle,
      subtitle: 'Custom subtitle',
      narrativeMarkdown: 'Custom **markdown** summary.',
      theme: { palette: 'blend', colorMode: 'dark' },
    });

    expect(spec.title.length).toBeLessThanOrEqual(80);
    expect(spec.subtitle).toBe('Custom subtitle');
    expect(spec.theme).toEqual({ palette: 'blend', colorMode: 'dark' });
    const narrative = spec.blocks.find((b) => b.type === 'narrative');
    expect(narrative && narrative.type === 'narrative' ? narrative.markdown : '').toBe(
      'Custom **markdown** summary.',
    );
  });

  it('supports wallets: [] privacy-first reusable templates for all 4 templates while rejecting 1-wallet head-to-head', () => {
    for (const templateId of PAGE_TEMPLATE_IDS) {
      const templateSpec = buildPageFromTemplate({ templateId, wallets: [] });
      expect(templateSpec.wallets).toEqual([]);
      expect(PageSpecV1Schema.safeParse(templateSpec).success).toBe(true);
    }

    expect(() =>
      buildPageFromTemplate({ templateId: 'head-to-head-brief', wallets: [W1] }),
    ).toThrow(/at least 2 wallets/i);
  });
});
