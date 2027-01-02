import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/reference', () => ({
  getChains: vi.fn(async () => []),
  getTokenCatalog: vi.fn(async () => ({ meta: {}, logos: {} })),
}));

import { z } from 'zod';
import type { Portfolio } from '@/lib/types';
import { BLOCK_META } from './block-meta';
import { isStablecoinSymbol } from './classify';
import { PAGE_BLOCK_TYPES } from './constants';
import { resolvePortfolioPageData } from './resolve';
import type { ResolvedPageMasthead } from './resolved-types';
import { buildToolPageBlockInputSchema, PageSpecV1Schema } from './spec';
import { buildFolioShareMeta } from './view-helpers';

const THIS_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)));
const REPO_ROOT = resolve(THIS_DIR, '../..');

function listTsFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((entry) => /\.(ts|tsx)$/.test(entry) && !entry.endsWith('.test.ts') && !entry.endsWith('.test.tsx'))
    .map((entry) => join(dir, entry));
}

/**
 * Strips block/line comments so commented references cannot trigger false positives,
 * then extracts every runtime (non-`import type` / non-`export type`) module specifier.
 */
function extractRuntimeImportSpecifiers(source: string): string[] {
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  const specifiers: string[] = [];

  // Static `import ... from '...'` and `export ... from '...'` statements.
  const staticRe =
    /(?:^|;)\s*(import|export)\s+(?!type\b)([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/gm;
  let match: RegExpExecArray | null;
  while ((match = staticRe.exec(stripped)) !== null) {
    const clause = match[2].trim();
    // Handle `import { type Foo, type Bar } from '...'` where every specifier is type-only.
    if (clause.startsWith('{') && clause.endsWith('}')) {
      const members = clause
        .slice(1, -1)
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);
      if (members.length > 0 && members.every((m) => /^type\s+/.test(m))) {
        continue;
      }
    }
    specifiers.push(match[3]);
  }

  // Side-effect `import '...'` statements.
  const sideEffectRe = /(?:^|;)\s*import\s+['"]([^'"]+)['"]/gm;
  while ((match = sideEffectRe.exec(stripped)) !== null) {
    specifiers.push(match[1]);
  }

  // Dynamic `import('...')` expressions.
  const dynamicRe = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((match = dynamicRe.exec(stripped)) !== null) {
    specifiers.push(match[1]);
  }

  return specifiers;
}

const FORBIDDEN_CLIENT_MODULES = [
  'zod',
  'server-only',
  'drizzle-orm',
  'node:',
  '@/lib/portfolio-agent/context',
  '@/lib/portfolio-agent/tools/server',
  '@/lib/portfolio-pages/spec',
  '@/lib/portfolio-pages/resolve',
  '@/lib/portfolio-pages/resolve-wallets',
  '@/lib/portfolio-pages/resolve-metrics',
  '@/lib/portfolio-pages/resolve-blocks',
  '@/lib/portfolio-pages/entities',
  '@/lib/portfolio-pages/public-loader',
  '@/lib/portfolio-pages/e2e-fixtures',
  '@/lib/portfolio-pages/store',
  '@/lib/portfolio-pages/normalize',
];

const FORBIDDEN_RELATIVE_IN_PORTFOLIO_PAGES = new Set([
  './spec',
  './resolve',
  './resolve-wallets',
  './resolve-metrics',
  './resolve-blocks',
  './entities',
  './public-loader',
  './e2e-fixtures',
  './store',
  './normalize',
]);

describe('Folio bundle hygiene & layering invariants', () => {
  it('keeps all client Folio blocks, views, and Studio canvas free of server/schema/zod runtime imports', () => {
    const clientTargets = [
      ...listTsFiles(join(REPO_ROOT, 'components/portfolio-blocks')),
      join(REPO_ROOT, 'components/agent/page-studio-canvas.tsx'),
      join(REPO_ROOT, 'app/folio/[slug]/custom-page-view.tsx'),
      join(REPO_ROOT, 'app/folio/[slug]/edit/folio-editor-view.tsx'),
    ];
    expect(clientTargets.length).toBeGreaterThan(10);

    for (const file of clientTargets) {
      const source = readFileSync(file, 'utf8');
      const rel = relative(REPO_ROOT, file);
      const imports = extractRuntimeImportSpecifiers(source);

      for (const spec of imports) {
        const forbidden = FORBIDDEN_CLIENT_MODULES.some(
          (bad) => spec === bad || spec.startsWith(`${bad}/`) || (bad.endsWith(':') && spec.startsWith(bad)),
        );
        expect(
          forbidden,
          `Client Folio module "${rel}" must not runtime-import "${spec}"`,
        ).toBe(false);
      }
    }
  });

  it('keeps pure client-safe lib/portfolio-pages modules free of server/zod/resolver imports', () => {
    const pureModules = [
      'constants.ts',
      'block-meta.ts',
      'lens-url.ts',
      'theme.ts',
      'wallet-identity.ts',
      'view-helpers.ts',
      'client-api.ts',
      'resolved-types.ts',
      'classify.ts',
    ];

    for (const name of pureModules) {
      const file = join(THIS_DIR, name);
      const source = readFileSync(file, 'utf8');
      const imports = extractRuntimeImportSpecifiers(source);

      for (const spec of imports) {
        const forbidden =
          FORBIDDEN_RELATIVE_IN_PORTFOLIO_PAGES.has(spec) ||
          FORBIDDEN_CLIENT_MODULES.some(
            (bad) => spec === bad || spec.startsWith(`${bad}/`) || (bad.endsWith(':') && spec.startsWith(bad)),
          );
        expect(
          forbidden,
          `Client-safe module "lib/portfolio-pages/${name}" must not runtime-import "${spec}"`,
        ).toBe(false);
      }
    }
  });

  it('keeps classify.ts acyclic (never imports aggregate.ts) and preserves USD₮0 stablecoin classification', () => {
    const classifySource = readFileSync(join(THIS_DIR, 'classify.ts'), 'utf8');
    expect(classifySource).not.toMatch(/from\s+['"]\.\/aggregate['"]/);
    expect(isStablecoinSymbol('USDC')).toBe(true);
    expect(isStablecoinSymbol('USD₮0')).toBe(true);
    expect(isStablecoinSymbol('USDe')).toBe(true);
    expect(isStablecoinSymbol('ETH')).toBe(false);
  });

  it('keeps leaf portfolio blocks decoupled from components/agent/cards and verifies deleted legacy helpers', () => {
    const blockFiles = listTsFiles(join(REPO_ROOT, 'components/portfolio-blocks'));
    for (const file of blockFiles) {
      const source = readFileSync(file, 'utf8');
      const rel = relative(REPO_ROOT, file);
      const imports = extractRuntimeImportSpecifiers(source);
      for (const spec of imports) {
        expect(
          spec.startsWith('@/components/agent/cards'),
          `Block module "${rel}" must not import "${spec}"`,
        ).toBe(false);
      }
    }

    expect(existsSync(join(REPO_ROOT, 'components/agent/cards/sparkline.tsx'))).toBe(false);
    expect(existsSync(join(REPO_ROOT, 'components/agent/cards/explorer.ts'))).toBe(false);
  });

  it('registers metadata for every canonical PageBlockType in BLOCK_META and serializes tool block schema to JSON Schema', () => {
    expect(Object.keys(BLOCK_META).sort()).toEqual([...PAGE_BLOCK_TYPES].sort());
    for (const type of PAGE_BLOCK_TYPES) {
      expect(BLOCK_META[type].idPrefix.length).toBeGreaterThan(0);
      expect(BLOCK_META[type].defaultTitle.length).toBeGreaterThan(0);
      if (BLOCK_META[type].maxPerPage !== undefined) {
        expect(BLOCK_META[type].maxPerPage).toBeGreaterThan(0);
      }
    }
    const jsonSchema = z.toJSONSchema(buildToolPageBlockInputSchema());
    expect(jsonSchema).toBeTruthy();
    expect(JSON.stringify(jsonSchema)).toContain('total_net_worth');
    expect(JSON.stringify(jsonSchema)).toContain('token-chart');
  });
});

describe('v11 purity & parity fixes', () => {
  it('evaluates wallet_age watchlist rules from injected options.now rather than wall-clock Date.now()', async () => {
    const addr = '0x1111111111111111111111111111111111111111';
    const firstSeenMs = Date.UTC(2020, 0, 1);
    const twoYearsLater = firstSeenMs + 2 * 365.25 * 86_400_000;
    const oneYearLater = firstSeenMs + 1 * 365.25 * 86_400_000;

    const makeWallet = (generatedAt: number): Portfolio => ({
      address: addr,
      name: 'alice.eth',
      total: 10_000,
      debt: 0,
      generatedAt,
      chains: [
        {
          id: 'eth',
          name: 'Ethereum',
          logoUrl: null,
          value: 10_000,
          share: 100,
          firstSeen: firstSeenMs,
        },
      ],
      tokens: [],
      positions: [],
      failedChains: [],
    });

    const spec = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'Deterministic Age Folio',
      wallets: [{ id: 'w1', address: addr, ensName: 'alice.eth' }],
      hero: { mode: 'minimal', scope: 'primary', showCurve: false },
      blocks: [
        {
          id: 'watch-1',
          type: 'watchlist-rules',
          rules: [{ id: 'r1', label: 'Mature wallet', metric: 'wallet_age', op: '>=', target: 1.5 }],
        },
      ],
    });

    const passRes = await resolvePortfolioPageData(spec, {
      getPortfolio: async () => makeWallet(twoYearsLater),
      getHistory: async () => [],
      now: twoYearsLater,
    });
    const failRes = await resolvePortfolioPageData(spec, {
      getPortfolio: async () => makeWallet(oneYearLater),
      getHistory: async () => [],
      now: oneYearLater,
    });

    const passBlock = passRes.blocks[0];
    const failBlock = failRes.blocks[0];
    expect(passBlock.type).toBe('watchlist-rules');
    expect(failBlock.type).toBe('watchlist-rules');
    if (passBlock.type === 'watchlist-rules' && failBlock.type === 'watchlist-rules') {
      expect(passBlock.rules[0]?.status).toBe('pass');
      expect(failBlock.rules[0]?.status).toBe('warn');
    }
  });

  it('produces consistent Market Folio share text with live primaryToken price', () => {
    const masthead: ResolvedPageMasthead = {
      title: 'ETH Spot Monitor',
      subtitle: 'Live market price & benchmark view',
      mode: 'value',
      scope: 'primary',
      showCurve: false,
      displayMode: 'market',
      isLensOverridden: false,
      isAddressOverridden: false,
      isTokenOverridden: false,
      lensError: null,
      activeAddresses: [],
      activeTokens: ['ETH'],
      defaultWallets: [],
      defaultTokens: ['ETH'],
      hasWalletBlocks: false,
      requiresComparePair: false,
      hasTokenBlocks: true,
      primaryToken: {
        symbol: 'ETH',
        name: 'Ethereum',
        logoUrl: null,
        source: 'market',
        chainName: null,
        priceUsd: 3_120.5,
        price24hAgoUsd: 3_047,
        change24hUsd: 73.5,
        change24hPct: 2.4,
        updatedAt: null,
        highUsd: null,
        lowUsd: null,
        points7d: [],
      },
      marketSymbols: ['ETH'],
      scopedProtocols: [],
      generatedAt: Date.UTC(2027, 0, 2),
      totalUsd: 0,
      debtUsd: 0,
      tokensUsd: 0,
      positionsUsd: 0,
      chainCount: 0,
      failedChains: [],
      wallets: [],
      story: null,
      compare: null,
      curvePoints: [],
      heroLayers: [],
      heroOthers: null,
    };

    const meta = buildFolioShareMeta({
      slug: 'eth-spot',
      masthead,
      origin: 'https://openportfolio.app',
    });

    expect(meta.shareUrl).toBe('https://openportfolio.app/folio/eth-spot');
    expect(meta.shareText).toContain('ETH Spot Monitor');
    expect(meta.shareText).toContain('$3,120.50');
    expect(meta.sharePost).toContain('https://x.com/intent/post?');
  });
});
