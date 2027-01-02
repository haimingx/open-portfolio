import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createPortfolioCardRegistry } from '@/components/agent/cards';
import { Layers, StoryLayers } from '@/components/layers';
import type { AgentCardPart } from '@/lib/agent-core/client';
import type { ResolvedPortfolioPageData } from '@/lib/portfolio-pages/resolved-types';
import { PageSpecV1Schema, type PageSpecV1 } from '@/lib/portfolio-pages/spec';
import type { Story } from '@/lib/story';
import type { ChainTotal } from '@/lib/types';
import { ChainStrataBar, ChainStrataBlock } from './chain-strata-block';
import { DefiRiskBlock } from './defi-risk-block';
import { HoldingsTableBlock } from './holdings-table-block';
import { KpiStripBlock } from './kpi-strip-block';
import { NarrativeBlock } from './narrative-block';
import { PageMasthead } from './page-masthead';
import { PortfolioPageRenderer } from './page-renderer';
import {
  AssetBadge,
  formatChainName,
  formatSignedCompactUsd,
  formatSignedPct,
  HoldingAmount,
  safeWalletSegment,
  UnpricedDash,
} from './primitives';
import { EditorialSparkline, formatSparkDateTimeUtc, formatSparkDayUtc } from './sparkline';
import { TrendChartBlock } from './trend-chart-block';
import { WalletCompareBlock } from './wallet-compare-block';

const ADDR_A = '0x1111111111111111111111111111111111111111';
const ADDR_B = '0x2222222222222222222222222222222222222222';

const SAMPLE_LAYERS: ChainTotal[] = [
  { id: 'arb', name: 'Arbitrum', logoUrl: null, value: 10_000, share: 10, firstSeen: Date.UTC(2023, 0, 1) },
  { id: 'base', name: 'Base', logoUrl: null, value: 25_000, share: 25, firstSeen: Date.UTC(2023, 7, 1) },
  { id: 'eth', name: 'Ethereum', logoUrl: null, value: 65_000, share: 65, firstSeen: Date.UTC(2019, 2, 5) },
];

const SAMPLE_OTHERS = {
  chains: [
    { id: 'op', name: 'OP', logoUrl: null, value: 800, share: 0.8, firstSeen: Date.UTC(2023, 3, 1) },
    { id: 'matic', name: 'Polygon', logoUrl: null, value: 400, share: 0.4, firstSeen: Date.UTC(2022, 1, 1) },
  ],
  value: 1_200,
  share: 1.2,
};

const SAMPLE_STORY: Story = {
  since: Date.UTC(2019, 2, 5),
  age: '7 years',
  chains: 3,
  eras: [
    { year: 2023, chains: [SAMPLE_LAYERS[0], SAMPLE_LAYERS[1]], grow: 2 },
    { year: 2019, chains: [SAMPLE_LAYERS[2]], grow: 4 },
  ],
};

function makeFullSpec(): PageSpecV1 {
  return PageSpecV1Schema.parse({
    schemaVersion: 1,
    title: 'Multi-Wallet Treasury Brief',
    subtitle: 'Combined treasury allocation, risk, and 7-day curve.',
    theme: { palette: 'fade', colorMode: 'auto' },
    wallets: [
      { id: 'w1', address: ADDR_A, ensName: 'alice.eth', label: 'Core' },
      { id: 'w2', address: ADDR_B, ensName: 'bob.eth', label: 'Vault' },
    ],
    hero: { mode: 'value', scope: 'combined', showCurve: true },
    blocks: [
      { id: 'strata', type: 'chain-strata', title: 'Chain Allocation', walletId: 'all', variant: 'layers' },
      { id: 'kpis', type: 'kpi-strip', title: 'Treasury Snapshot', walletId: 'all', metrics: ['total_net_worth', 'total_debt', 'seven_day_change_pct'] },
      { id: 'trend', type: 'trend-chart', title: '7-Day Trend', walletId: 'all' },
      { id: 'holdings', type: 'holdings-table', title: 'Top Holdings', walletId: 'all', kind: 'all', limit: 15 },
      { id: 'risk', type: 'defi-risk', title: 'Risk Posture', walletId: 'all', showHealthySummary: true },
      { id: 'cmp', type: 'wallet-compare', title: 'Core vs Vault', firstWalletId: 'w1', secondWalletId: 'w2' },
      { id: 'notes', type: 'narrative', title: 'Thesis', tone: 'callout', markdown: 'Keep **HF >= 1.50** at all times.' },
    ],
  });
}

function makeFullData(): ResolvedPortfolioPageData {
  return {
    resolvedAt: 1_700_000_000_000,
    masthead: {
      title: 'Multi-Wallet Treasury Brief',
      subtitle: 'Combined treasury allocation, risk, and 7-day curve.',
      mode: 'value',
      scope: 'combined',
      showCurve: true,
      displayMode: 'wallet',
      isLensOverridden: false,
      isAddressOverridden: false,
      isTokenOverridden: false,
      lensError: null,
      activeAddresses: [ADDR_A, ADDR_B],
      activeTokens: [],
      defaultWallets: [
        { id: 'w1', address: ADDR_A, ensName: 'alice.eth', label: 'Core' },
        { id: 'w2', address: ADDR_B, ensName: 'bob.eth', label: 'Vault' },
      ],
      defaultTokens: [],
      hasWalletBlocks: true,
      requiresComparePair: false,
      hasTokenBlocks: false,
      primaryToken: null,
      marketSymbols: [],
      scopedProtocols: [],
      generatedAt: 1_700_000_000_000,
      totalUsd: 101_200,
      debtUsd: 1_500,
      tokensUsd: 90_000,
      positionsUsd: 11_200,
      chainCount: 5,
      failedChains: [],
      wallets: [
        {
          id: 'w1',
          address: ADDR_A,
          ensName: 'alice.eth',
          label: 'Core',
          displayLabel: 'Core',
          path: 'alice.eth',
          totalUsd: 71_200,
          debtUsd: 1_500,
          chainCount: 3,
          age: '7 years',
        },
        {
          id: 'w2',
          address: ADDR_B,
          ensName: 'bob.eth',
          label: 'Vault',
          displayLabel: 'Vault',
          path: 'bob.eth',
          totalUsd: 30_000,
          debtUsd: 0,
          chainCount: 2,
          age: '4 years',
        },
      ],
      story: null,
      compare: null,
      curvePoints: [
        { time: '2026-12-25T00:00:00Z', value: 94_000 },
        { time: '2026-12-28T00:00:00Z', value: 98_500 },
        { time: '2027-01-01T00:00:00Z', value: 101_200 },
      ],
      heroLayers: SAMPLE_LAYERS,
      heroOthers: SAMPLE_OTHERS,
    },
    blocks: [
      {
        id: 'strata',
        type: 'chain-strata',
        title: 'Chain Allocation',
        walletId: 'all',
        variant: 'layers',
        totalUsd: 101_200,
        chains: [...SAMPLE_LAYERS, ...SAMPLE_OTHERS.chains],
        layers: SAMPLE_LAYERS,
        others: SAMPLE_OTHERS,
        story: null,
      },
      {
        id: 'kpis',
        type: 'kpi-strip',
        title: 'Treasury Snapshot',
        walletId: 'all',
        items: [
          { key: 'total_net_worth-0', metric: 'total_net_worth', label: 'Net Worth', formatted: '$101,200' },
          { key: 'total_debt-1', metric: 'total_debt', label: 'Total Debt', formatted: '$1,500', sublabel: '1.5% of net worth' },
          { key: 'seven_day_change_pct-2', metric: 'seven_day_change_pct', label: '7d Change', formatted: '+7.7%', tone: 'positive' },
        ],
      },
      {
        id: 'trend',
        type: 'trend-chart',
        title: '7-Day Trend',
        walletId: 'all',
        points: [
          { time: '2026-12-25T00:00:00Z', value: 94_000 },
          { time: '2026-12-28T00:00:00Z', value: 98_500 },
          { time: '2027-01-01T00:00:00Z', value: 101_200 },
        ],
        summary: {
          pointsCount: 3,
          startTime: '2026-12-25T00:00:00Z',
          endTime: '2027-01-01T00:00:00Z',
          startUsd: 94_000,
          endUsd: 101_200,
          deltaUsd: 7_200,
          deltaPct: 7.66,
          high: { time: '2027-01-01T00:00:00Z', valueUsd: 101_200 },
          low: { time: '2026-12-25T00:00:00Z', valueUsd: 94_000 },
          maxDrawdownPct: 0,
          maxDrawdownAt: null,
        },
      },
      {
        id: 'holdings',
        type: 'holdings-table',
        title: 'Top Holdings',
        walletId: 'all',
        kind: 'all',
        filter: 'all',
        chainFilter: null,
        chainDisplayName: null,
        totalUsd: 101_200,
        totalMatchedCount: 11,
        tokens: Array.from({ length: 10 }, (_, idx) => ({
          key: `eth:0xtok${idx}`,
          symbol: idx === 0 ? 'ETH' : `TOK${idx}`,
          chains: idx === 0 ? ['eth', 'base'] : ['eth'],
          amount: idx === 7 ? 0.0000012 : 100 - idx * 5,
          priceUsd: idx === 7 ? null : 100,
          valueUsd: idx === 7 ? 0 : (10 - idx) * 1000,
          sharePct: idx === 7 ? 0 : Number((10 - idx).toFixed(1)),
          logoUrl: null,
          unpriced: idx === 7,
        })),
        positions: [
          {
            key: 'eth:0xaave:0',
            protocol: 'Aave V3',
            kind: 'Lending',
            chain: 'eth',
            assets: ['ETH', 'USDC'],
            netUsd: 11_200,
            debtUsd: 1_500,
            health: 1.08,
            sharePct: 11.1,
            protocolLogoUrl: null,
          },
        ],
        chainNames: { eth: 'Ethereum', base: 'Base' },
        chainLogos: { eth: null, base: null },
      },
      {
        id: 'risk',
        type: 'defi-risk',
        title: 'Risk Posture',
        walletId: 'all',
        chainFilter: null,
        showHealthySummary: true,
        totalUsd: 101_200,
        totalDebtUsd: 1_500,
        largestHolding: { name: 'ETH', valueUsd: 50_000, sharePct: 49.4 },
        largestChain: { id: 'eth', name: 'Ethereum', sharePct: 64.2 },
        criticalCount: 1,
        lowHealthCount: 0,
        unpricedCount: 1,
        zeroPriceCount: 0,
        failedChains: [],
        debtPositions: [
          {
            key: 'eth:0xaave:0',
            protocol: 'Aave V3',
            chain: 'eth',
            chainName: 'Ethereum',
            kind: 'Lending',
            netUsd: 11_200,
            debtUsd: 1_500,
            health: 1.08,
            liquidationBufferPct: 7.4,
            severity: 'critical',
            supplied: [{ symbol: 'ETH', valueUsd: 12_700 }],
            borrowed: [{ symbol: 'USDC', valueUsd: 1_500 }],
          },
        ],
      },
      {
        id: 'cmp',
        type: 'wallet-compare',
        title: 'Core vs Vault',
        first: {
          id: 'w1',
          address: ADDR_A,
          path: 'alice.eth',
          label: 'Core',
          totalUsd: 71_200,
          debtUsd: 1_500,
          debtRatioPct: 2.1,
          chainCount: 3,
          positionCount: 1,
          criticalCount: 1,
          lowHealthCount: 0,
          failedChains: [],
          age: '7 years',
          topTokens: [{ symbol: 'ETH', valueUsd: 50_000 }],
        },
        second: {
          id: 'w2',
          address: ADDR_B,
          path: 'bob.eth',
          label: 'Vault',
          totalUsd: 30_000,
          debtUsd: 0,
          debtRatioPct: 0,
          chainCount: 2,
          positionCount: 0,
          criticalCount: 0,
          lowHealthCount: 0,
          failedChains: [],
          age: '4 years',
          topTokens: [{ symbol: 'USDC', valueUsd: 30_000 }],
        },
        verdict: { value: 1, chains: 1, age: 1 },
        sharedChains: ['eth', 'base'],
        onlyFirstChains: ['arb'],
        onlySecondChains: [],
        sharedTokens: [{ symbol: 'USDC', firstValueUsd: 20_000, secondValueUsd: 30_000 }],
        onlyFirstTopTokens: [{ symbol: 'ETH', valueUsd: 50_000 }],
        onlySecondTopTokens: [],
      },
      {
        id: 'notes',
        type: 'narrative',
        title: 'Thesis',
        tone: 'callout',
        markdown: 'Keep **HF >= 1.50** at all times. <script>alert(1)</script>',
      },
    ],
  };
}

describe('shared primitives and sparkline', () => {
  it('formats chains, signed deltas, wallet segments, micro amounts, and badges', () => {
    expect(formatChainName('eth')).toBe('Ethereum');
    expect(formatChainName('matic')).toBe('Polygon');
    expect(formatChainName('custom')).toBe('CUSTOM');
    expect(formatSignedPct(3.456)).toBe('+3.46%');
    expect(formatSignedPct(-1.2)).toBe('−1.20%');
    expect(formatSignedCompactUsd(15_000_000)).toBe('+$15.0M');
    expect(formatSignedCompactUsd(-500)).toBe('−$500');
    expect(safeWalletSegment('vitalik.eth')).toBe('vitalik.eth');
    expect(safeWalletSegment('javascript:alert(1)')).toBeNull();
    expect(formatSparkDayUtc('2026-12-25T00:00:00Z')).toBe('Dec 25');
    expect(formatSparkDateTimeUtc('2026-12-29T16:00:00Z')).toBe('Dec 29 · 16:00 UTC');

    const tinyHtml = renderToStaticMarkup(createElement(HoldingAmount, { amount: 0.0000012 }));
    expect(tinyHtml).toContain('<sub class="zeros">5</sub>');

    const unpricedHtml = renderToStaticMarkup(createElement(UnpricedDash));
    expect(unpricedHtml).toContain('aria-label="Unpriced"');

    const monogramHtml = renderToStaticMarkup(createElement(AssetBadge, { label: 'weth', logoUrl: null }));
    expect(monogramHtml).toContain('>WE<');

    const sparkHtml = renderToStaticMarkup(
      createElement(EditorialSparkline, {
        points: [
          { time: '2026-12-25T00:00:00Z', value: 100 },
          { time: '2026-12-28T00:00:00Z', value: 120 },
          { time: '2027-01-01T00:00:00Z', value: 115 },
        ],
        formatAxisValue: (v) => `$${v}`,
      }),
    );
    expect(sparkHtml).toContain('agent-spark-svg');
    expect(sparkHtml).toContain('agent-spark-yaxis');
    expect(sparkHtml).toContain('Dec 25');
  });
});

describe('read-only Layers and StoryLayers reuse', () => {
  it('renders non-button <div> strata when onSelect is omitted and interactive <button> strata when provided', () => {
    const readonlyHtml = renderToStaticMarkup(
      createElement(Layers, {
        layers: SAMPLE_LAYERS,
        others: SAMPLE_OTHERS,
        card: 'fade',
      }),
    );
    expect(readonlyHtml).not.toContain('<button');
    expect(readonlyHtml).toContain('<div class="layer" data-readonly="true"');
    expect(readonlyHtml).toContain('<div class="others" data-readonly="true"');
    expect(readonlyHtml).toContain('Ethereum');
    expect(readonlyHtml).toContain('Other 2 chains');

    const interactiveHtml = renderToStaticMarkup(
      createElement(Layers, {
        layers: SAMPLE_LAYERS,
        others: SAMPLE_OTHERS,
        card: 'vivid',
        selected: null,
        entering: false,
        onSelect: vi.fn(),
      }),
    );
    expect(interactiveHtml).toContain('<button class="layer"');
    expect(interactiveHtml).toContain('<button class="others"');

    const storyHtml = renderToStaticMarkup(
      createElement(StoryLayers, { story: SAMPLE_STORY, card: 'soft' }),
    );
    expect(storyHtml).not.toContain('<button');
    expect(storyHtml).toContain('2019');
    expect(storyHtml).toContain('2023');
  });
});

describe('PageMasthead hero modes and text deduplication', () => {
  it('renders value mode with ambient curve, story mode, minimal mode, and compare mode with mirrored vs-lead + vs-layers', () => {
    const data = makeFullData();

    // Multi-wallet value mode renders ambient curve SVG directly (no empty placeholder) and wallet pills without repetition
    const valueHtml = renderToStaticMarkup(
      createElement(PageMasthead, { masthead: data.masthead, mode: 'public' }),
    );
    expect(valueHtml).toContain('class="lead"');
    expect(valueHtml).toContain('Multi-Wallet Treasury Brief');
    expect(valueHtml).toContain('value-curve-line');
    expect(valueHtml).toContain('Core');
    expect(valueHtml).toContain('Vault');
    expect(valueHtml).toContain('As of ');

    // Single-wallet masthead whose title matches wallet ENS omits redundant duplicate title line
    const singleNoDupHtml = renderToStaticMarkup(
      createElement(PageMasthead, {
        masthead: {
          ...data.masthead,
          title: 'alice.eth',
          subtitle: null,
          wallets: [{ ...data.masthead.wallets[0], label: null, displayLabel: 'alice.eth' }],
        },
        mode: 'public',
      }),
    );
    expect(singleNoDupHtml).not.toContain('pb-masthead-heading');
    expect(singleNoDupHtml).toContain('alice.eth');

    // Story mode
    const storyHtml = renderToStaticMarkup(
      createElement(PageMasthead, {
        masthead: { ...data.masthead, mode: 'story', story: SAMPLE_STORY },
        mode: 'public',
      }),
    );
    expect(storyHtml).toContain('7 years');
    expect(storyHtml).toContain('On-chain since');

    // Minimal mode
    const minimalHtml = renderToStaticMarkup(
      createElement(PageMasthead, {
        masthead: { ...data.masthead, mode: 'minimal', showCurve: false },
        mode: 'public',
      }),
    );
    expect(minimalHtml).toContain('pb-lead-minimal');
    expect(minimalHtml).toContain('Net worth $101,200');

    // Compare mode reuses host .vs-lead + .vs-layers and suppresses redundant "Core vs Vault" caption
    const compareHtml = renderToStaticMarkup(
      createElement(PageMasthead, {
        masthead: {
          ...data.masthead,
          title: 'Core vs Vault',
          subtitle: null,
          mode: 'compare',
          compare: {
            first: data.masthead.wallets[0],
            second: data.masthead.wallets[1],
            verdict: { value: 1, chains: 1, age: 1 },
            firstCurve: data.masthead.curvePoints,
            secondCurve: data.masthead.curvePoints,
            firstLayers: SAMPLE_LAYERS,
            firstOthers: SAMPLE_OTHERS,
            secondLayers: SAMPLE_LAYERS.slice(1),
            secondOthers: null,
          },
        },
        mode: 'public',
      }),
    );
    expect(compareHtml).toContain('class="vs-lead"');
    expect(compareHtml).toContain('class="vs-layers"');
    expect(compareHtml).toContain('vs-side mirror');
    expect(compareHtml).toContain('vs-strata mirror');
    expect(compareHtml).not.toContain('pb-vs-caption');
  });
});

describe('all 7 shared blocks and PortfolioPageRenderer (public & studio modes)', () => {
  it('renders all 7 blocks in public mode with seamless first strata and zero Studio controls', () => {
    const spec = makeFullSpec();
    const data = makeFullData();

    const html = renderToStaticMarkup(
      createElement(PortfolioPageRenderer, { spec, data, mode: 'public' }),
    );

    expect(html).toContain('data-render-mode="public"');
    expect(html).toContain('pb-strata-seamless');
    expect(html).toContain('<main class="sheet pb-sheet"');
    expect(html).toContain('data-block-type="kpi-strip"');
    expect(html).toContain('data-block-type="chain-strata"');
    expect(html).toContain('data-block-type="trend-chart"');
    expect(html).toContain('data-block-type="holdings-table"');
    expect(html).toContain('data-block-type="defi-risk"');
    expect(html).toContain('data-block-type="wallet-compare"');
    expect(html).toContain('data-block-type="narrative"');
    // Holdings expansion button appears when > 9 tokens exist
    expect(html).toContain('Show all 10 tokens');
    // Unpriced dash rendered for unpriced token
    expect(html).toContain('aria-label="Unpriced"');
    // SafeMarkdown strips raw script tags
    expect(html).not.toContain('<script>');
    // Zero Studio controls in public mode
    expect(html).not.toContain('pb-studio-controls');
  });

  it('exposes Studio block-control hooks with proper first/last/single-block disabled guards in mode="studio"', () => {
    const spec = makeFullSpec();
    const data = makeFullData();

    const studioHtml = renderToStaticMarkup(
      createElement(PortfolioPageRenderer, {
        spec,
        data,
        mode: 'studio',
        onMoveBlock: vi.fn(),
        onRemoveBlock: vi.fn(),
        onAskBlock: vi.fn(),
      }),
    );

    expect(studioHtml).toContain('data-render-mode="studio"');
    expect(studioHtml).not.toContain('<main ');
    expect(studioHtml).toContain('data-testid="studio-block-controls-strata"');
    expect(studioHtml).toContain('data-testid="studio-block-controls-notes"');
    expect(studioHtml).toContain('aria-label="Move block up"');
    expect(studioHtml).toContain('aria-label="Move block down"');
    expect(studioHtml).toContain('aria-label="Ask AI about this block"');
    expect(studioHtml).toContain('aria-label="Remove block"');

    // Single-block studio disables up, down, and remove
    const singleSpec: PageSpecV1 = { ...spec, blocks: [spec.blocks[1]] };
    const singleData: ResolvedPortfolioPageData = { ...data, blocks: [data.blocks[1]] };
    const singleStudioHtml = renderToStaticMarkup(
      createElement(PortfolioPageRenderer, {
        spec: singleSpec,
        data: singleData,
        mode: 'studio',
        onMoveBlock: vi.fn(),
        onRemoveBlock: vi.fn(),
        onAskBlock: vi.fn(),
      }),
    );
    expect(singleStudioHtml).toMatch(/aria-label="Move block up"[^>]*disabled/);
    expect(singleStudioHtml).toMatch(/aria-label="Move block down"[^>]*disabled/);
    expect(singleStudioHtml).toMatch(/aria-label="Remove block"[^>]*disabled/);
  });

  it('renders ChainStrataBlock bar & story variants, healthy DefiRiskBlock, and individual blocks cleanly', () => {
    const barHtml = renderToStaticMarkup(
      createElement(ChainStrataBlock, {
        block: {
          id: 'b-bar',
          type: 'chain-strata',
          title: 'Chain Footprint',
          walletId: 'all',
          variant: 'bar',
          totalUsd: 101_200,
          chains: SAMPLE_LAYERS,
          layers: SAMPLE_LAYERS,
          others: SAMPLE_OTHERS,
          story: null,
        },
        palette: 'vivid',
      }),
    );
    expect(barHtml).toContain('pb-strata-bar');
    expect(barHtml).toContain('Ethereum');
    expect(barHtml).toContain('Other 2 chains');

    const storyHtml = renderToStaticMarkup(
      createElement(ChainStrataBlock, {
        block: {
          id: 'b-story',
          type: 'chain-strata',
          title: 'History',
          walletId: 'all',
          variant: 'story',
          totalUsd: 101_200,
          chains: SAMPLE_LAYERS,
          layers: SAMPLE_LAYERS,
          others: null,
          story: SAMPLE_STORY,
        },
        palette: 'soft',
      }),
    );
    expect(storyHtml).toContain('On-chain since');
    expect(storyHtml).toContain('2019');

    const cardBarHtml = renderToStaticMarkup(
      createElement(ChainStrataBar, {
        chains: [{ id: 'eth', name: 'Ethereum', sharePct: 75 }],
        density: 'card',
        onSelectChain: vi.fn(),
      }),
    );
    expect(cardBarHtml).toContain('agent-strata-bar');
    expect(cardBarHtml).toContain('button');

    const healthyRiskHtml = renderToStaticMarkup(
      createElement(DefiRiskBlock, {
        density: 'page',
        title: 'Clean Risk',
        totalDebtUsd: 0,
        debtPositions: [],
        showHealthySummary: true,
      }),
    );
    expect(healthyRiskHtml).toContain('No active borrowed DeFi positions');

    const kpiHtml = renderToStaticMarkup(
      createElement(KpiStripBlock, {
        title: 'KPIs',
        items: [
          { key: 'total_net_worth-0', metric: 'total_net_worth', label: 'Net Worth', formatted: '$50,000' },
          { key: 'lowest_health_factor-1', metric: 'lowest_health_factor', label: 'Lowest HF', formatted: '1.05', tone: 'critical' },
        ],
      }),
    );
    expect(kpiHtml).toContain('tone-critical');

    const emptyTrendHtml = renderToStaticMarkup(
      createElement(TrendChartBlock, { density: 'page', points: [] }),
    );
    expect(emptyTrendHtml).toContain('unavailable');

    const emptyHoldingsHtml = renderToStaticMarkup(
      createElement(HoldingsTableBlock, { density: 'page', tokens: [], positions: [] }),
    );
    expect(emptyHoldingsHtml).toContain('No matching tokens');

    const compareCardHtml = renderToStaticMarkup(
      createElement(WalletCompareBlock, {
        density: 'card',
        first: { address: ADDR_A, label: 'alice.eth', totalUsd: 70_000, chainCount: 3 },
        second: { address: ADDR_B, label: 'bob.eth', totalUsd: 30_000, chainCount: 2 },
        sharedChains: ['eth'],
        sharedTokens: [{ symbol: 'USDC', firstValueUsd: 1000, secondValueUsd: 2000 }],
      }),
    );
    expect(compareCardHtml).toContain('data-card-type="wallet-compare"');
    expect(compareCardHtml).toContain('Open full comparison');

    const editorialHtml = renderToStaticMarkup(
      createElement(NarrativeBlock, {
        title: 'Editorial',
        tone: 'editorial',
        markdown: 'Plain **editorial** paragraph.',
      }),
    );
    expect(editorialHtml).not.toContain('pb-narrative-callout');
    expect(editorialHtml).toContain('<strong>editorial</strong>');
  });
});

describe('createPortfolioCardRegistry adapter & PageDraftCard', () => {
  it('renders compact PageDraftCard with title, wallet count, block chips, and Open Studio action button', () => {
    const onOpenPageStudio = vi.fn();
    const registry = createPortfolioCardRegistry({ onOpenPageStudio });
    const DraftCard = registry.get('page-draft');
    expect(DraftCard).toBeDefined();

    const card: AgentCardPart = {
      cardId: 'draft-1',
      cardType: 'page-draft',
      title: 'Treasury Report',
      payload: {
        pageId: 'page-123',
        slug: 'abc123def456',
        revision: 3,
        visibility: 'draft',
        title: 'Q1 Treasury Brief',
        walletCount: 2,
        blocks: [
          { id: 'b1', type: 'chain-strata' },
          { id: 'b2', type: 'kpi-strip', title: 'Treasury Snapshot' },
          { id: 'b3', type: 'defi-risk' },
          { id: 'b4', type: 'narrative' },
        ],
      },
    };

    const html = renderToStaticMarkup(createElement(DraftCard!, { card }));
    expect(html).toContain('data-card-type="page-draft"');
    expect(html).toContain('Q1 Treasury Brief');
    expect(html).toContain('2 wallets · Draft');
    expect(html).toContain('Chain Strata');
    expect(html).toContain('Treasury Snapshot');
    expect(html).toContain('DeFi Risk');
    expect(html).toContain('Narrative');
    expect(html).toContain('4 blocks · Rev 3');
    expect(html).toContain('>Open Studio</button>');
    expect(html).not.toMatch(/pb-draft-open-btn[^>]*disabled/);

    // Missing pageId disables Open Studio button gracefully
    const noIdHtml = renderToStaticMarkup(
      createElement(DraftCard!, {
        card: { cardId: 'draft-2', cardType: 'page-draft', payload: { title: 'Pending' } },
      }),
    );
    expect(noIdHtml).toMatch(/pb-draft-open-btn[^>]*disabled/);
  });

  it('preserves exact host-native chat card markers across unified card adapters', () => {
    const registry = createPortfolioCardRegistry({
      currentWalletAddress: ADDR_A,
      onFilterChain: vi.fn(),
      onFocusItem: vi.fn(),
    });

    const summaryHtml = renderToStaticMarkup(
      createElement(registry.get('wallet-summary')!, {
        card: {
          cardId: 'c1',
          cardType: 'wallet-summary',
          payload: {
            address: ADDR_A,
            totalUsd: 10_600,
            chainCount: 2,
            topChains: [{ id: 'eth', name: 'Ethereum', valueUsd: 9600, sharePct: 90.6 }],
          },
        },
      }),
    );
    expect(summaryHtml).toContain('data-card-type="wallet-summary"');
    expect(summaryHtml).toContain('agent-strata-bar');
    // Current wallet card omits Open wallet link
    expect(summaryHtml).not.toContain('Open wallet');

    const holdingsHtml = renderToStaticMarkup(
      createElement(registry.get('holdings-list')!, {
        card: {
          cardId: 'c2',
          cardType: 'holdings-list',
          payload: {
            tokens: [{ key: 'eth:usdc', symbol: 'USDC', chains: ['eth'], amount: 9000, valueUsd: 9000, sharePct: 90 }],
          },
        },
      }),
    );
    expect(holdingsHtml).toContain('data-card-type="holdings-list"');
    expect(holdingsHtml).toContain('agent-holdings-head');

    const riskHtml = renderToStaticMarkup(
      createElement(registry.get('risk-alert')!, {
        card: {
          cardId: 'c3',
          cardType: 'risk-alert',
          payload: {
            totalDebtUsd: 300,
            criticalCount: 1,
            debtPositions: [{ key: 'p1', protocol: 'Aave V3', chain: 'eth', debtUsd: 100, health: 1.05, severity: 'critical' }],
          },
        },
      }),
    );
    expect(riskHtml).toContain('data-card-type="risk-alert"');
    expect(riskHtml).toContain('agent-health-critical');

    const trendHtml = renderToStaticMarkup(
      createElement(registry.get('value-trend')!, {
        card: {
          cardId: 'c4',
          cardType: 'value-trend',
          payload: {
            startUsd: 10_000,
            endUsd: 10_600,
            deltaUsd: 600,
            deltaPct: 6,
            points: [
              { time: '2026-12-25T00:00:00Z', value: 10_000 },
              { time: '2027-01-01T00:00:00Z', value: 10_600 },
            ],
          },
        },
      }),
    );
    expect(trendHtml).toContain('data-card-type="value-trend"');
    expect(trendHtml).toContain('agent-spark-svg');
  });
});
