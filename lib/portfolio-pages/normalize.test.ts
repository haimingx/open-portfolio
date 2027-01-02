import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('server-only', () => ({}));

import {
  createOrReplacePortfolioPageTool,
  patchPortfolioPageTool,
} from '@/lib/portfolio-agent/tools/server/page-builder';
import {
  normalizeCreatePageInput,
  normalizePatchOps,
  normalizeRawPageBlock,
  normalizeThemeInput,
  normalizeWalletInputsRaw,
  unwrapJsonValue,
} from './normalize';
import { PageSpecV1Schema } from './spec';

describe('zero-retry LLM tool input normalizers', () => {
  it('unwraps JSON-stringified objects and arrays cleanly while leaving plain strings untouched', () => {
    expect(unwrapJsonValue('{"palette":"fade"}')).toEqual({ palette: 'fade' });
    expect(unwrapJsonValue('[{"op":"set_meta"}]')).toEqual([{ op: 'set_meta' }]);
    expect(unwrapJsonValue('plain text')).toBe('plain text');
    expect(unwrapJsonValue('{not-valid-json}')).toBe('{not-valid-json}');
  });

  it('normalizes theme shorthands, flat palette/colorMode, and casing', () => {
    expect(normalizeThemeInput('VIVID')).toEqual({ palette: 'vivid' });
    expect(normalizeThemeInput('{"palette":"Soft","colorMode":"DARK"}')).toEqual({
      palette: 'soft',
      colorMode: 'dark',
    });
    expect(normalizeThemeInput(undefined, { palette: 'Fade', colorMode: 'Auto' })).toEqual({
      palette: 'fade',
      colorMode: 'auto',
    });
  });

  it('normalizes wallets from empty arrays, bare strings, or {address}/{wallet} objects', () => {
    expect(normalizeWalletInputsRaw([])).toEqual([]);
    expect(normalizeWalletInputsRaw(['vitalik.eth', { address: 'griff.eth', label: 'Peer' }])).toEqual([
      { wallet: 'vitalik.eth' },
      { wallet: 'griff.eth', label: 'Peer' },
    ]);
    expect(
      normalizeWalletInputsRaw('[{"id":"W1","address":"0x1111111111111111111111111111111111111111"}]'),
    ).toEqual([{ id: 'w1', wallet: '0x1111111111111111111111111111111111111111' }]);
  });

  it('normalizes snake_case block types, singular protocol fold, protocols[], unicode ops, token-chart, and auto-IDs', () => {
    const used = new Set<string>();
    const tokenBlock = normalizeRawPageBlock(
      { type: 'token_chart', symbol: '$eth', span: 'HALF' },
      used,
    );
    expect(tokenBlock).toMatchObject({
      id: 'token_1',
      type: 'token-chart',
      symbol: 'ETH',
      span: 'half',
    });

    const compareBlock = normalizeRawPageBlock(
      { type: 'wallet_compare', firstWalletId: 'W1', secondWalletId: 'W2' },
      used,
    );
    expect(compareBlock).toMatchObject({
      id: 'compare_1',
      type: 'wallet-compare',
      firstWalletId: 'w1',
      secondWalletId: 'w2',
    });

    const kpiBlock = normalizeRawPageBlock(
      {
        type: 'kpi_strip',
        metrics: [
          'total_net_worth',
          'total_debt',
          { metric: 'lowest_health_factor', protocol: 'Compound', protocols: ['Aave', 'Morpho', 'aave'] },
        ],
      },
      used,
    );
    expect(kpiBlock).toMatchObject({
      id: 'kpi_1',
      type: 'kpi-strip',
      metrics: [
        'total_net_worth',
        'total_debt',
        { metric: 'lowest_health_factor', protocols: ['Aave', 'Morpho', 'Compound'] },
      ],
    });

    const rulesBlock = normalizeRawPageBlock(
      {
        type: 'watchlist-rules',
        rules: [
          { label: 'HF floor', metric: 'lowest_health_factor', protocols: 'Aave, Morpho', op: '≥', target: 1.5 },
        ],
      },
      used,
    );
    expect(rulesBlock).toMatchObject({
      id: 'rules_1',
      type: 'watchlist-rules',
      rules: [
        {
          id: 'rule_1',
          metric: 'lowest_health_factor',
          protocols: ['Aave', 'Morpho'],
          op: '>=',
          target: 1.5,
        },
      ],
    });
  });

  it('normalizes create inputs with stringified blocks and empty wallets into valid PageSpecV1', () => {
    const norm = normalizeCreatePageInput({
      title: 'ETH Spot Desk',
      theme: 'soft',
      wallets: '[]',
      blocks: JSON.stringify([
        { type: 'token-chart', symbol: '$eth' },
        { type: 'market-benchmark', symbols: ['$eth', 'btc', 'sol'] },
      ]),
    });

    expect(norm.wallets).toEqual([]);
    expect(norm.theme).toEqual({ palette: 'soft' });
    const parsed = PageSpecV1Schema.safeParse({
      schemaVersion: 1,
      title: norm.title,
      theme: { palette: norm.theme?.palette ?? 'vivid', colorMode: 'auto' },
      wallets: norm.wallets,
      blocks: norm.blocks,
    });
    expect(parsed.success).toBe(true);
  });

  it('normalizes patch ops from stringified JSON, set_theme shorthand, and flat set_meta fields', () => {
    const ops = normalizePatchOps(
      JSON.stringify([
        { op: 'set_theme', palette: 'Fade', colorMode: 'dark' },
        { op: 'set_meta', title: 'Updated', palette: 'blend' },
        { op: 'upsert_block', block: { type: 'token-chart', symbol: '$sol' } },
        { op: 'remove_block', id: 'old_block' },
      ]),
      ['old_block', 'token_1'],
    );

    expect(ops).toEqual([
      { op: 'set_meta', theme: { palette: 'fade', colorMode: 'dark' } },
      { op: 'set_meta', title: 'Updated', theme: { palette: 'blend' } },
      {
        op: 'upsert_block',
        block: { id: 'token_2', type: 'token-chart', symbol: 'SOL' },
      },
      { op: 'remove_block', blockId: 'old_block' },
    ]);
  });

  it('keeps both page-builder tool inputSchemas 100% Zod v4 JSON-Schema convertible (zero transforms)', () => {
    expect(() => z.toJSONSchema(createOrReplacePortfolioPageTool.inputSchema)).not.toThrow();
    expect(() => z.toJSONSchema(patchPortfolioPageTool.inputSchema)).not.toThrow();
  });
});
