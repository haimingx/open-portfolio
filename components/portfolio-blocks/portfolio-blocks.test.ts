import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { createPortfolioCardRegistry } from '@/components/agent/cards';
import { AssistantSparkle } from '@/components/icons';
import { Layers, StoryLayers } from '@/components/layers';
import { ChainLogo } from '@/components/logo';
import type { AgentCardPart } from '@/lib/agent-core/client';
import type { ResolvedPortfolioPageData } from '@/lib/portfolio-pages/resolved-types';
import { PageSpecV1Schema, type PageSpecV1 } from '@/lib/portfolio-pages/spec';
import type { Story } from '@/lib/story';
import type { ChainTotal } from '@/lib/types';
import { ActivityFeedBlock } from './activity-feed-block';
import { AllocationBreakdownBlock } from './allocation-breakdown-block';
import { ChainStrataBar, ChainStrataBlock } from './chain-strata-block';
import { DefiRiskBlock } from './defi-risk-block';
import { HoldingsTableBlock } from './holdings-table-block';
import { KpiStripBlock } from './kpi-strip-block';
import { MarketBenchmarkBlock } from './market-benchmark-block';
import { NarrativeBlock } from './narrative-block';
import { PageMasthead } from './page-masthead';
import { PortfolioPageRenderer } from './page-renderer';
import { TokenChartBlock } from './token-chart-block';
import { WatchlistRulesBlock } from './watchlist-rules-block';
import {
  AssetBadge,
  formatChainName,
  formatSignedCompactUsd,
  formatSignedPct,
  HoldingAmount,
  safeWalletSegment,
  titleMentionsWindow,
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
      activeAddresses: ['alice.eth', 'bob.eth'],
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
          { key: 'k0', metric: 'total_net_worth', label: 'Net Worth', formatted: '$101,200' },
          { key: 'k1', metric: 'total_debt', label: 'Total Debt', formatted: '$1,500', sublabel: '1.5% of net worth' },
          { key: 'k2', metric: 'seven_day_change_pct', label: '7d Change', formatted: '+7.7%', tone: 'positive' },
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

    const ethMarkHtml = renderToStaticMarkup(createElement(AssetBadge, { label: 'weth', logoUrl: null }));
    expect(ethMarkHtml).toContain('data-token-mark="ethereum"');
    expect(ethMarkHtml).not.toContain('>WE<');

    const monogramHtml = renderToStaticMarkup(createElement(AssetBadge, { label: 'FOOBAR', logoUrl: null }));
    expect(monogramHtml).toContain('>FO<');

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
          displayMode: 'compare',
          requiresComparePair: true,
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

  it('deduplicates raw 0x wallet identities and renders host-identical click-to-copy buttons across single, multi-wallet, and compare mastheads', () => {
    const data = makeFullData();
    const rawAddress = '0xa9d1e08c7793af67e9d92fe308d5697fb81d3e43';
    const rawShort = '0xa9d1…3e43';
    const ensAddress = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';
    const ensShort = '0xd8da…6045';

    // 1. Single raw 0x wallet without ENS/label (even with legacy address-like label "0xa9d1...3e43") renders address ONCE with copy button
    const rawSingleHtml = renderToStaticMarkup(
      createElement(PageMasthead, {
        masthead: {
          ...data.masthead,
          title: 'Multi-Chain Overview',
          subtitle: null,
          wallets: [
            {
              ...data.masthead.wallets[0],
              address: rawAddress,
              ensName: null,
              label: '0xa9d1...3e43',
              displayLabel: rawShort,
              path: rawAddress,
            },
          ],
        },
        mode: 'public',
      }),
    );
    expect(rawSingleHtml).not.toContain('class="ens-name');
    expect(rawSingleHtml).not.toContain('0xa9d1...3e43');
    expect(rawSingleHtml.match(new RegExp(rawShort, 'g'))?.length).toBe(2); // visible label + aria-label on one <button class="addr">
    expect(rawSingleHtml).toContain(`aria-label="Copy address ${rawShort}"`);
    expect(rawSingleHtml).toContain(`title="${rawAddress}"`);
    expect(rawSingleHtml).toContain('class="icon-copy"');
    expect(rawSingleHtml).toContain('class="icon-check"');

    // 2. Single wallet WITH ENS/label renders identity badge + clickable copyable short address matching host /[address]
    const ensSingleHtml = renderToStaticMarkup(
      createElement(PageMasthead, {
        masthead: {
          ...data.masthead,
          title: 'Treasury Monitor',
          subtitle: null,
          wallets: [
            {
              ...data.masthead.wallets[0],
              address: ensAddress,
              ensName: 'vitalik.eth',
              label: null,
              displayLabel: 'vitalik.eth',
              path: 'vitalik.eth',
            },
          ],
        },
        mode: 'public',
      }),
    );
    expect(ensSingleHtml).toContain('class="ens-name pb-ens-link"');
    expect(ensSingleHtml).toContain('>vitalik.eth<');
    expect(ensSingleHtml).toContain(`aria-label="Copy address ${ensShort}"`);
    expect(ensSingleHtml).toContain(`title="${ensAddress}"`);
    expect(ensSingleHtml).toContain('class="icon-copy"');

    // 3. Multi-wallet (named + raw 0x) keeps badge on named wallet and deduplicates raw 0x wallet while both expose copy buttons
    const multiMixedHtml = renderToStaticMarkup(
      createElement(PageMasthead, {
        masthead: {
          ...data.masthead,
          wallets: [
            {
              ...data.masthead.wallets[0],
              address: ensAddress,
              ensName: 'vitalik.eth',
              label: 'Core Treasury',
              displayLabel: 'Core Treasury',
              path: 'vitalik.eth',
            },
            {
              ...data.masthead.wallets[1],
              address: rawAddress,
              ensName: null,
              label: '0xa9d1...3e43',
              displayLabel: rawShort,
              path: rawAddress,
            },
          ],
        },
        mode: 'studio',
      }),
    );
    expect(multiMixedHtml).toContain('>Core Treasury<');
    expect(multiMixedHtml).toContain(`aria-label="Copy address ${ensShort}"`);
    expect(multiMixedHtml).toContain(`aria-label="Copy address ${rawShort}"`);
    expect(multiMixedHtml).not.toContain('0xa9d1...3e43');
    expect(multiMixedHtml.match(/class="ens-name pb-ens-link/g)?.length).toBe(1);

    // 4. 2-wallet compare masthead omits badge on raw 0x side and gives both sides clickable copy buttons
    const rawCompareHtml = renderToStaticMarkup(
      createElement(PageMasthead, {
        masthead: {
          ...data.masthead,
          mode: 'compare',
          displayMode: 'compare',
          requiresComparePair: true,
          compare: {
            first: {
              ...data.masthead.wallets[0],
              address: ensAddress,
              ensName: 'vitalik.eth',
              label: null,
              displayLabel: 'vitalik.eth',
              path: 'vitalik.eth',
            },
            second: {
              ...data.masthead.wallets[1],
              address: rawAddress,
              ensName: null,
              label: '0xa9d1...3e43',
              displayLabel: rawShort,
              path: rawAddress,
            },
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
    expect(rawCompareHtml).toContain('>vitalik.eth<');
    expect(rawCompareHtml).not.toContain('0xa9d1...3e43');
    expect(rawCompareHtml.match(/class="ens-name/g)?.length).toBe(1);
    expect(rawCompareHtml).toContain('class="addr vs-address"');
    expect(rawCompareHtml).toContain(`aria-label="Copy address ${ensShort}"`);
    expect(rawCompareHtml).toContain(`aria-label="Copy address ${rawShort}"`);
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
    expect(studioHtml).not.toContain('pb-seamless-studio-bar');
    expect(studioHtml).toContain('data-studio-block="true"');
    expect(studioHtml).toContain('data-testid="studio-block-controls-strata"');
    expect(studioHtml).toContain('data-testid="studio-block-controls-notes"');
    expect(studioHtml).toContain('aria-label="Move block up"');
    expect(studioHtml).toContain('aria-label="Move block down"');
    expect(studioHtml).toContain('aria-label="Ask AI about this block"');
    expect(studioHtml).toContain('aria-label="Remove block"');

    // Mid-page chain-strata (moved below KPI Strip) renders inside standard .block + .rail + .pb-mid-strata
    const reorderedSpec: PageSpecV1 = {
      ...spec,
      blocks: [spec.blocks[1], spec.blocks[0], ...spec.blocks.slice(2)],
    };
    const reorderedData: ResolvedPortfolioPageData = {
      ...data,
      blocks: [data.blocks[1], data.blocks[0], ...data.blocks.slice(2)],
    };
    const midStrataHtml = renderToStaticMarkup(
      createElement(PortfolioPageRenderer, {
        spec: reorderedSpec,
        data: reorderedData,
        mode: 'studio',
        onMoveBlock: vi.fn(),
        onRemoveBlock: vi.fn(),
        onAskBlock: vi.fn(),
      }),
    );
    expect(midStrataHtml).not.toContain('pb-strata-seamless');
    expect(midStrataHtml).toContain('pb-mid-strata');

    // Minimal hero mode also keeps chain-strata in .sheet instead of fusing with minimal masthead
    const minimalStrataHtml = renderToStaticMarkup(
      createElement(PortfolioPageRenderer, {
        spec: { ...spec, hero: { ...spec.hero, mode: 'minimal' } },
        data: { ...data, masthead: { ...data.masthead, mode: 'minimal' } },
        mode: 'public',
      }),
    );
    expect(minimalStrataHtml).not.toContain('pb-strata-seamless');
    expect(minimalStrataHtml).toContain('pb-mid-strata');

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
          { key: 'k0', metric: 'total_net_worth', label: 'Net Worth', formatted: '$50,000' },
          { key: 'k1', metric: 'lowest_health_factor', label: 'Lowest HF', formatted: '1.05', tone: 'critical' },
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
  it('renders single-row Folio PageDraftCard without Rev noise, with scaled inline preview, Removed/Restore, and Archived states', () => {
    const onToggleInlinePreview = vi.fn();
    const registry = createPortfolioCardRegistry({ onToggleInlinePreview });
    const DraftCard = registry.get('page-draft');
    expect(DraftCard).toBeDefined();

    const multiWalletCard: AgentCardPart = {
      cardId: 'draft-1',
      cardType: 'page-draft',
      title: 'Treasury Report',
      payload: {
        pageId: 'page-123',
        slug: 'abc123def456',
        revision: 3,
        visibility: 'draft',
        title: 'Q1 Treasury Brief',
        palette: 'soft',
        walletCount: 2,
        blocks: [
          { id: 'b1', type: 'chain-strata' },
          { id: 'b2', type: 'kpi-strip', title: 'Treasury Snapshot' },
          { id: 'b3', type: 'defi-risk' },
          { id: 'b4', type: 'narrative' },
        ],
      },
    };

    const html = renderToStaticMarkup(createElement(DraftCard!, { card: multiWalletCard }));
    expect(html).toContain('data-card-type="page-draft"');
    expect(html).toContain('data-collapsed="true"');
    expect(html).toContain('pb-draft-strip');
    expect(html).toContain('pb-draft-swatch');
    expect(html).toContain('Q1 Treasury Brief');
    expect(html).toContain('Draft');
    expect(html).toContain('2 wallets');
    expect(html).toContain('4 sections');
    expect(html).not.toContain('pb-draft-chips');
    expect(html).not.toContain('Chain Strata');
    expect(html).not.toContain('Rev 3');
    expect(html).toContain('Preview');
    expect(html).toContain('href="/folio/abc123def456/edit"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('Open Folio ↗');

    // Single-wallet folio hides "1 wallet" clutter and hydrates Live status from store
    const singleCard: AgentCardPart = {
      cardId: 'draft-single',
      cardType: 'page-draft',
      payload: {
        pageId: 'page-single',
        slug: 'single123456',
        revision: 1,
        visibility: 'draft',
        title: 'Single Wallet Folio',
        walletCount: 1,
        blocks: [{ id: 'b1', type: 'chain-strata' }],
      },
    };
    const hydratedRegistry = createPortfolioCardRegistry({
      onToggleInlinePreview,
      getHydratedPage: (id) =>
        id === 'page-single'
          ? {
              id: 'page-single',
              slug: 'single123456',
              sourceSessionId: null,
              title: 'Live Treasury Folio',
              visibility: 'unlisted',
              primaryAddress: ADDR_A,
              walletAddresses: [ADDR_A],
              specVersion: 1,
              spec: {
                ...makeFullSpec(),
                title: 'Live Treasury Folio',
                wallets: [makeFullSpec().wallets[0]],
              },
              revision: 4,
              isTemplate: false,
              publishedAt: '2026-01-02T00:00:00.000Z',
              expiresAt: null,
              deletedAt: null,
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-02T00:00:00.000Z',
            }
          : null,
    });
    const hydratedHtml = renderToStaticMarkup(
      createElement(hydratedRegistry.get('page-draft')!, { card: singleCard }),
    );
    expect(hydratedHtml).toContain('Live Treasury Folio');
    expect(hydratedHtml).toContain('class="folio-status-dot" data-status="live"');
    expect(hydratedHtml).toContain('data-status="live"');
    expect(hydratedHtml).toContain('>Live<');
    expect(hydratedHtml).not.toContain('Rev 4');
    expect(hydratedHtml).not.toContain('1 wallet');

    // Expanded inline preview renders proportional scaled viewport with bottom fade + single-row footer (Publish | Hide | Open Folio)
    const expandedRegistry = createPortfolioCardRegistry({
      onToggleInlinePreview,
      highlightedFolioId: 'page-123',
      expandedInlineIds: { 'page-123': true },
      inlinePreviews: {
        'page-123': {
          page: {
            id: 'page-123',
            slug: 'abc123def456',
            sourceSessionId: null,
            title: 'Q1 Treasury Brief',
            visibility: 'draft',
            primaryAddress: ADDR_A,
            walletAddresses: [ADDR_A, ADDR_B],
            specVersion: 1,
            spec: makeFullSpec(),
            revision: 3,
            isTemplate: false,
            publishedAt: null,
            expiresAt: null,
            deletedAt: null,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
          previewData: makeFullData(),
          loading: false,
          error: null,
          publishing: false,
          publishError: null,
        },
      },
      onPublishInlineBrief: vi.fn(),
    });
    const expandedHtml = renderToStaticMarkup(
      createElement(expandedRegistry.get('page-draft')!, { card: multiWalletCard }),
    );
    expect(expandedHtml).toContain('data-testid="brief-inline-preview"');
    expect(expandedHtml).toContain('data-folio-card-id="page-123"');
    expect(expandedHtml).toContain('data-highlighted="true"');
    expect(expandedHtml).toContain('pb-inline-preview-frame');
    expect(expandedHtml).toContain('pb-inline-preview-viewport');
    expect(expandedHtml).toContain('pb-inline-preview-sizer');
    expect(expandedHtml).toContain('pb-inline-preview-fade');
    expect(expandedHtml).not.toContain(' inert');
    expect(expandedHtml).toContain('>Hide<');
    expect(expandedHtml).toContain('class="folio-busy-text">Publish</span>');
    expect(expandedHtml).not.toContain('pb-inline-preview-bar');

    // Soft-deleted folio shows Removed status + Restore button (zero "Page not found" error)
    const removedRegistry = createPortfolioCardRegistry({
      onToggleInlinePreview,
      onRestoreInlineFolio: vi.fn(),
      getHydratedPage: () => ({
        id: 'page-123',
        slug: 'abc123def456',
        sourceSessionId: null,
        title: 'Q1 Treasury Brief',
        visibility: 'unlisted',
        primaryAddress: ADDR_A,
        walletAddresses: [ADDR_A],
        specVersion: 1,
        spec: makeFullSpec(),
        revision: 3,
        isTemplate: false,
        publishedAt: '2026-01-01T00:00:00.000Z',
        expiresAt: null,
        deletedAt: '2026-01-02T00:00:00.000Z',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      }),
    });
    const removedHtml = renderToStaticMarkup(
      createElement(removedRegistry.get('page-draft')!, { card: multiWalletCard }),
    );
    expect(removedHtml).toContain('class="folio-status-dot" data-status="removed"');
    expect(removedHtml).toContain('data-status="removed"');
    expect(removedHtml).toContain('>Removed<');
    expect(removedHtml).toContain('data-testid="folio-card-restore-btn"');
    expect(removedHtml).toContain('>Restore</span>');
    expect(removedHtml).not.toContain('Page not found');

    // Busy inline Publish preserves resting label in width-locked grid while rendering centered monochrome spinner
    const publishingRegistry = createPortfolioCardRegistry({
      onToggleInlinePreview,
      onPublishInlineBrief: vi.fn(),
      expandedInlineIds: { 'page-123': true },
      inlinePreviews: {
        'page-123': {
          page: {
            id: 'page-123',
            slug: 'abc123def456',
            sourceSessionId: null,
            title: 'Q1 Treasury Brief',
            visibility: 'draft',
            primaryAddress: ADDR_A,
            walletAddresses: [ADDR_A],
            specVersion: 1,
            spec: makeFullSpec(),
            revision: 1,
            isTemplate: false,
            publishedAt: null,
            expiresAt: null,
            deletedAt: null,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
          previewData: makeFullData(),
          loading: false,
          error: null,
          publishing: true,
          publishError: null,
        },
      },
    });
    const publishingHtml = renderToStaticMarkup(
      createElement(publishingRegistry.get('page-draft')!, { card: multiWalletCard }),
    );
    expect(publishingHtml).toContain('data-testid="brief-inline-publish-btn" data-busy="true" aria-busy="true"');
    expect(publishingHtml).toContain('class="folio-busy-text" aria-hidden="true">Publish</span>');
    expect(publishingHtml).toContain('aria-label="Publishing"');
    expect(publishingHtml).toContain('class="folio-busy-spinner"');

    // Physically purged / archived folio renders calm Archived state without red error
    const archivedRegistry = createPortfolioCardRegistry({
      onToggleInlinePreview,
      expandedInlineIds: { 'page-123': true },
      inlinePreviews: {
        'page-123': {
          page: null,
          previewData: null,
          loading: false,
          error: null,
          archived: true,
          publishing: false,
          publishError: null,
        },
      },
    });
    const archivedHtml = renderToStaticMarkup(
      createElement(archivedRegistry.get('page-draft')!, { card: multiWalletCard }),
    );
    expect(archivedHtml).toContain('Archived · no longer stored');
    expect(archivedHtml).not.toContain('Page not found');

    // Active folio currently open side-by-side on /folio/[slug]/edit renders quiet Viewing indicator
    const viewingRegistry = createPortfolioCardRegistry({
      activeStudioPageId: 'page-123',
      onToggleInlinePreview,
    });
    const viewingHtml = renderToStaticMarkup(
      createElement(viewingRegistry.get('page-draft')!, { card: multiWalletCard }),
    );
    expect(viewingHtml).toContain('pb-draft-viewing-btn');
    expect(viewingHtml).toContain('>Viewing</button>');
    expect(viewingHtml).not.toContain('Open Folio ↗');
    expect(viewingHtml).not.toContain('brief-card-preview-toggle');

    // Missing pageId disables Open Folio button gracefully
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

describe('v8 composable blocks & 2-column span pairing', () => {
  it('renders allocation-breakdown (bars/strata/list), watchlist-rules, activity-feed, and market-benchmark cleanly', () => {
    const allocBase = {
      id: 'alloc1',
      type: 'allocation-breakdown' as const,
      title: 'Asset Mix',
      walletId: 'all',
      groupBy: 'category' as const,
      kind: 'all' as const,
      chainFilter: null,
      totalUsd: 100_000,
      items: [
        { id: 'eth', label: 'ETH & Staked', valueUsd: 60_000, sharePct: 60, itemCount: 2 },
        { id: 'stablecoin', label: 'Stablecoins', valueUsd: 40_000, sharePct: 40, itemCount: 1 },
      ],
    };

    const barsHtml = renderToStaticMarkup(
      createElement(AllocationBreakdownBlock, {
        block: { ...allocBase, display: 'bars' },
        palette: 'vivid',
      }),
    );
    expect(barsHtml).toContain('pb-alloc-bars');
    expect(barsHtml).toContain('ETH &amp; Staked');
    expect(barsHtml).toContain('60.0%');

    const strataHtml = renderToStaticMarkup(
      createElement(AllocationBreakdownBlock, {
        block: { ...allocBase, display: 'strata' },
        palette: 'soft',
      }),
    );
    expect(strataHtml).toContain('pb-strata-bar');

    const listHtml = renderToStaticMarkup(
      createElement(AllocationBreakdownBlock, {
        block: { ...allocBase, display: 'list' },
        palette: 'fade',
      }),
    );
    expect(listHtml).toContain('pb-alloc-list');

    const rulesHtml = renderToStaticMarkup(
      createElement(WatchlistRulesBlock, {
        block: {
          id: 'rules1',
          type: 'watchlist-rules',
          title: 'Risk Guardrails',
          passCount: 1,
          alertCount: 1,
          rules: [
            {
              id: 'r1',
              label: 'Aave HF Floor',
              metric: 'lowest_health_factor',
              op: '>=',
              target: 1.5,
              severity: 'critical',
              scopeSummary: 'Aave',
              actualValue: 1.18,
              actualDisplay: '1.18',
              targetDisplay: '≥ 1.50',
              status: 'critical',
            },
            {
              id: 'r2',
              label: 'Stable Reserve',
              metric: 'stablecoin_share',
              op: '>=',
              target: 20,
              severity: 'warn',
              actualValue: 40,
              actualDisplay: '40.0%',
              targetDisplay: '≥ 20.0%',
              status: 'pass',
            },
          ],
        },
      }),
    );
    expect(rulesHtml).toContain('1 alert · 1/2 passing');
    expect(rulesHtml).toContain('pb-rule-mark-critical');
    expect(rulesHtml).toContain('pb-rule-mark-pass');
    expect(rulesHtml).toContain('pb-rule-mark-critical" aria-label="Alert" title="Critical alert"><svg');
    expect(rulesHtml).toContain('pb-rule-mark-pass" aria-label="Passing" title="Passing"><svg');

    // Honest 0-100% bar scale (35.0% occupies 35.0% width, never normalized to 100%, with 3px minWidth for tiny slices)
    const honestBarsHtml = renderToStaticMarkup(
      createElement(AllocationBreakdownBlock, {
        block: {
          ...allocBase,
          totalUsd: 404_615,
          display: 'bars',
          items: [
            { id: 'eth', label: 'ETH & LSTs', valueUsd: 141_615, sharePct: 35, itemCount: 2, logoUrl: null },
            { id: 'dust', label: 'Tiny Reserve', valueUsd: 809, sharePct: 0.2, itemCount: 1, logoUrl: null },
          ],
        },
        palette: 'vivid',
        layout: 'compact',
      }),
    );
    expect(honestBarsHtml).toContain('data-share-pct="35.0"');
    expect(honestBarsHtml).toContain('width:35.0%');
    expect(honestBarsHtml).not.toContain('width:100.0%');
    expect(honestBarsHtml).toContain('min-width:3px');
    // Compact paired header folds formatted USD total into quiet muted meta matching right-hand Policy Guardrails
    expect(honestBarsHtml).toContain('$404,615 · 2 slices');
    expect(honestBarsHtml).not.toContain('pb-compact-subtotal');

    const chainBarsHtml = renderToStaticMarkup(
      createElement(AllocationBreakdownBlock, {
        block: {
          ...allocBase,
          groupBy: 'chain',
          display: 'bars',
          items: [
            {
              id: 'eth',
              label: 'Ethereum',
              valueUsd: 70_000,
              sharePct: 70,
              itemCount: 3,
              logoUrl: 'https://static.chaintable.com/image/logo/eth.png',
            },
            {
              id: 'base',
              label: 'Base',
              valueUsd: 30_000,
              sharePct: 30,
              itemCount: 2,
              logoUrl: 'https://static.chaintable.com/image/logo/base.png',
            },
          ],
        },
        palette: 'vivid',
      }),
    );
    expect(chainBarsHtml).toContain('class="chain-logo"');
    expect(chainBarsHtml).toContain('data-strata-step="6"');
    expect(chainBarsHtml).toContain('data-strata-step="5"');

    const activityHtml = renderToStaticMarkup(
      createElement(ActivityFeedBlock, {
        id: 'act1',
        density: 'page',
        chains: ['eth', 'base'],
        chainLogos: { eth: 'https://static.chaintable.com/image/logo/eth.png' },
        transfers: [
          {
            timestamp: '2026-12-30T12:00:00Z',
            direction: 'in',
            tokenId: '0xusdc',
            chain: 'eth',
            symbol: 'USDC',
            logoUrl: 'https://static.chaintable.com/image/logo/usdc.png',
            amount: '5,000',
            numericAmount: 5000,
            valueUsd: 5000,
            txHash: '0x' + 'a'.repeat(64),
          },
        ],
      }),
    );
    expect(activityHtml).toContain('pb-activity-list');
    expect(activityHtml).toContain('pb-tx-composite-badge');
    expect(activityHtml).toContain('pb-tx-corner-chain');
    expect(activityHtml).toContain('title="Ethereum"');
    expect(activityHtml).toContain('Dec 30 · 12:00 UTC');
    expect(activityHtml).toContain('USDC');
    expect(activityHtml).toContain('etherscan.io/tx/');

    const benchHtml = renderToStaticMarkup(
      createElement(MarketBenchmarkBlock, {
        block: {
          id: 'bench1',
          type: 'market-benchmark',
          includeTrend: true,
          items: [
            {
              symbol: 'ETH',
              name: 'Ethereum',
              logoUrl: 'https://static.chaintable.com/image/logo/eth.png',
              source: 'cex',
              chainName: null,
              priceUsd: 3120,
              price24hAgoUsd: 3048.66,
              change24hUsd: 71.34,
              change24hPct: 2.34,
              lowUsd: 2980,
              highUsd: 3200,
              updatedAt: '2026-12-31T00:00:00Z',
              points7d: [
                { time: '2026-12-25T00:00:00Z', value: 3000 },
                { time: '2026-12-31T00:00:00Z', value: 3120 },
              ],
            },
            {
              symbol: 'MISSING',
              name: 'MISSING',
              logoUrl: null,
              source: null,
              chainName: null,
              priceUsd: null,
              price24hAgoUsd: null,
              change24hUsd: null,
              change24hPct: null,
              lowUsd: null,
              highUsd: null,
              updatedAt: null,
              points7d: [],
              unavailable: true,
            },
          ],
        },
      }),
    );
    expect(benchHtml).toContain('pb-bench-grid');
    expect(benchHtml).toContain('$3,120');
    expect(benchHtml).not.toContain('$3,120.00');
    expect(benchHtml).toContain('data-trend="up"');
    expect(benchHtml).not.toContain('agent-spark-end-dot');
    expect(benchHtml).not.toContain('agent-spark-dot');
    expect(benchHtml).toContain('+2.34%');
    expect(benchHtml).toContain('Unavailable');
    expect(benchHtml).toContain('agent-spark-svg');

    // Interactive benchmark pivot links on public token-lens Folios
    const pivotBenchHtml = renderToStaticMarkup(
      createElement(MarketBenchmarkBlock, {
        block: {
          id: 'bench-pivot',
          type: 'market-benchmark',
          title: 'Core Benchmarks',
          includeTrend: true,
          items: [
            {
              symbol: 'ETH',
              name: 'Ethereum',
              logoUrl: null,
              source: 'market',
              chainName: 'Ethereum',
              priceUsd: 3120,
              price24hAgoUsd: 3045,
              change24hUsd: 75,
              change24hPct: 2.46,
              lowUsd: 2957,
              highUsd: 3166,
              updatedAt: '2027-01-02T00:00:00Z',
              points7d: [
                { time: '2026-12-27T00:00:00Z', value: 3045 },
                { time: '2027-01-02T00:00:00Z', value: 3120 },
              ],
            },
            {
              symbol: 'BTC',
              name: 'Bitcoin',
              logoUrl: null,
              source: 'cex',
              chainName: null,
              priceUsd: 96200,
              price24hAgoUsd: 95140,
              change24hUsd: 1060,
              change24hPct: 1.11,
              lowUsd: 91588,
              highUsd: 97760,
              updatedAt: '2027-01-02T00:00:00Z',
              points7d: [
                { time: '2026-12-27T00:00:00Z', value: 95140 },
                { time: '2027-01-02T00:00:00Z', value: 96200 },
              ],
            },
          ],
        },
        pivotSlug: 'e2emarket001',
        activeToken: 'ETH',
      }),
    );
    expect(pivotBenchHtml).toContain('href="/folio/e2emarket001?token=ETH"');
    expect(pivotBenchHtml).toContain('href="/folio/e2emarket001?token=BTC"');
    expect(pivotBenchHtml).toContain('data-active="true"');
    expect(pivotBenchHtml).toContain('aria-current="page"');
    expect(pivotBenchHtml).toContain('pb-bench-range-tag');
    expect(pivotBenchHtml).toContain('pb-bench-range-vals');
  });

  it('pairs consecutive span:"half" blocks into pb-pair-row while keeping display:"strata" full-width', () => {
    const spec = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'Paired Layout Brief',
      wallets: [{ id: 'w1', address: ADDR_A, ensName: 'alice.eth' }],
      blocks: [
        { id: 'alloc_half', type: 'allocation-breakdown', walletId: 'all', groupBy: 'category', display: 'bars', span: 'half' },
        {
          id: 'rules_half',
          type: 'watchlist-rules',
          span: 'half',
          rules: [{ id: 'r1', label: 'Stable floor', metric: 'stablecoin_share', op: '>=', target: 10 }],
        },
        { id: 'alloc_strata', type: 'allocation-breakdown', walletId: 'all', groupBy: 'asset', display: 'strata', span: 'half' },
        { id: 'notes_solo', type: 'narrative', tone: 'editorial', markdown: 'Solo trailing half block.', span: 'half' },
      ],
    });

    const baseData = makeFullData();
    const data: ResolvedPortfolioPageData = {
      ...baseData,
      blocks: [
        {
          id: 'alloc_half',
          type: 'allocation-breakdown',
          walletId: 'all',
          groupBy: 'category',
          display: 'bars',
          kind: 'all',
          chainFilter: null,
          totalUsd: 100_000,
          span: 'half',
          items: [{ id: 'eth', label: 'ETH & Staked', valueUsd: 100_000, sharePct: 100, itemCount: 1 }],
        },
        {
          id: 'rules_half',
          type: 'watchlist-rules',
          span: 'half',
          passCount: 1,
          alertCount: 0,
          rules: [
            {
              id: 'r1',
              label: 'Stable floor',
              metric: 'stablecoin_share',
              op: '>=',
              target: 10,
              severity: 'warn',
              actualValue: 20,
              actualDisplay: '20.0%',
              targetDisplay: '≥ 10.0%',
              status: 'pass',
            },
          ],
        },
        {
          id: 'alloc_strata',
          type: 'allocation-breakdown',
          walletId: 'all',
          groupBy: 'asset',
          display: 'strata',
          kind: 'all',
          chainFilter: null,
          totalUsd: 100_000,
          span: 'half',
          items: [{ id: 'eth', label: 'ETH', valueUsd: 100_000, sharePct: 100, itemCount: 1 }],
        },
        {
          id: 'notes_solo',
          type: 'narrative',
          tone: 'editorial',
          markdown: 'Solo trailing half block.',
          span: 'half',
        },
      ],
    };

    const html = renderToStaticMarkup(
      createElement(PortfolioPageRenderer, { spec, data, mode: 'public' }),
    );
    const pairRowMatches = html.match(/data-testid="pb-pair-row"/g) ?? [];
    expect(pairRowMatches).toHaveLength(1);
    expect(html).toContain('pb-block-compact');
  });

  it('polishes unverified transfer tokens, from/to labels, compact >=1M amounts, accurate chain count, 4-stat trend strip, and deduplicated single-wallet masthead', () => {
    const unverifiedHtml = renderToStaticMarkup(
      createElement(ActivityFeedBlock, {
        id: 'act-hygiene',
        density: 'page',
        // 3 chains queried, but only 1 chain actually has a returned transfer -> must NEVER render "3 chains · 1 tx"
        chains: ['eth', 'base', 'arb'],
        chainLogos: { eth: 'https://static.chaintable.com/image/logo/eth.png' },
        transfers: [
          {
            timestamp: '2027-01-02T09:15:00Z',
            direction: 'in',
            tokenId: '0x3c0f1234567890abcdef1234567890abcdef1a32',
            chain: 'eth',
            symbol: '0x3c0f...1a32',
            isUnverifiedToken: true,
            amount: '30,000,000',
            numericAmount: 30_000_000,
            valueUsd: 425,
            counterparty: '0xa1461234567890abcdef1234567890abcdef5328',
            txHash: '0x' + 'a'.repeat(64),
          },
          {
            timestamp: '2027-01-01T14:00:00Z',
            direction: 'out',
            tokenId: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
            chain: 'eth',
            symbol: 'USDC',
            amount: '1,250',
            numericAmount: 1250,
            valueUsd: 1250,
            counterparty: '0x88881234567890abcdef1234567890abcdefc3d4',
            txHash: '0x' + 'b'.repeat(64),
          },
        ],
      }),
    );
    expect(unverifiedHtml).toContain('Ethereum · 2 txs');
    expect(unverifiedHtml).not.toContain('3 chains');
    expect(unverifiedHtml).toContain('pb-tx-unverified-dot');
    expect(unverifiedHtml).toContain('>Token<');
    expect(unverifiedHtml).toContain('pb-tx-contract');
    expect(unverifiedHtml).toContain('0x3c0f…1a32');
    expect(unverifiedHtml).toContain('>from<');
    expect(unverifiedHtml).toContain('>to<');
    expect(unverifiedHtml).not.toContain('←');
    expect(unverifiedHtml).toContain('title="30,000,000"');
    expect(unverifiedHtml).toContain('>30M<');

    // TrendChartBlock renders balanced 4-stat grid (7d Start, 7d Change, 7d Range, Max Drawdown) with no 5th orphan cell
    const trendHtml = renderToStaticMarkup(
      createElement(TrendChartBlock, {
        density: 'page',
        layout: 'compact',
        points: [
          { time: '2026-12-25T00:00:00Z', value: 490_000 },
          { time: '2027-01-01T00:00:00Z', value: 510_000 },
        ],
        startUsd: 490_000,
        endUsd: 510_000,
        deltaUsd: 20_000,
        deltaPct: 4.08,
        highUsd: 518_000,
        lowUsd: 485_000,
        maxDrawdownPct: 1.8,
      }),
    );
    expect(trendHtml).toContain('7d Range');
    expect(trendHtml).toContain('$485K–$518K');
    expect(trendHtml).not.toContain('7d High');
    expect((trendHtml.match(/class="pb-stat-cell"/g) ?? []).length).toBe(4);

    // PageMasthead strips leading wallet ENS prefix on single-wallet Folios and omits exact duplicates
    const baseData = makeFullData();
    const singleWallet = baseData.masthead.wallets[0];
    const prefixedMastheadHtml = renderToStaticMarkup(
      createElement(PageMasthead, {
        masthead: {
          ...baseData.masthead,
          title: 'alice.eth — Wallet Composition',
          subtitle: 'Live allocation and monitoring posture.',
          wallets: [singleWallet],
        },
      }),
    );
    expect(prefixedMastheadHtml).toContain('<p class="pb-masthead-title">Wallet Composition</p>');
    expect(prefixedMastheadHtml).not.toContain('alice.eth — Wallet Composition</p>');

    const exactDupMastheadHtml = renderToStaticMarkup(
      createElement(PageMasthead, {
        masthead: {
          ...baseData.masthead,
          title: 'alice.eth',
          subtitle: null,
          wallets: [singleWallet],
        },
      }),
    );
    expect(exactDupMastheadHtml).not.toContain('pb-masthead-title');
  });

  it('emits semantic directional data-trend attributes, unique linearGradient IDs, opening reference hairlines, and inline hero deltas across charts', () => {
    const registry = createPortfolioCardRegistry({});
    const TokenPriceCard = registry.get('token-price')!;

    const fallingPriceHtml = renderToStaticMarkup(
      createElement(TokenPriceCard, {
        card: {
          cardId: 'eth-down',
          cardType: 'token-price',
          title: 'ETH Price',
          payload: {
            symbol: 'ETH',
            priceUsd: 1523.24,
            price24hAgoUsd: 1613.43,
            change24hUsd: -90.19,
            change24hPct: -5.59,
            history7d: {
              highUsd: 1650,
              lowUsd: 1500,
              volume24h: null,
              points: [
                { time: '2026-12-26T00:00:00Z', close: 1640 },
                { time: '2026-12-29T00:00:00Z', close: 1590 },
                { time: '2027-01-02T00:00:00Z', close: 1523.24 },
              ],
            },
          },
        },
      }),
    );
    expect(fallingPriceHtml).toContain('data-testid="price-hero-delta"');
    expect(fallingPriceHtml).toContain('data-trend="down"');
    expect(fallingPriceHtml).toContain('24h open');
    expect(fallingPriceHtml).toContain('7d change');
    expect(fallingPriceHtml).toContain('agent-spark-open-ref');
    expect(fallingPriceHtml).not.toContain('agent-spark-end-dot');
    expect(fallingPriceHtml).not.toContain('agent-spark-dot');
    expect(fallingPriceHtml).toContain('<linearGradient');

    // Multiple sibling charts rendered in one tree MUST have strictly unique gradient IDs
    const multiBenchHtml = renderToStaticMarkup(
      createElement(MarketBenchmarkBlock, {
        block: {
          id: 'bench-multi',
          type: 'market-benchmark',
          includeTrend: true,
          items: [
            {
              symbol: 'ETH',
              name: 'Ethereum',
              logoUrl: null,
              source: 'market',
              chainName: 'Ethereum',
              priceUsd: 1523.24,
              price24hAgoUsd: 1613.43,
              change24hUsd: -90.19,
              change24hPct: -5.59,
              lowUsd: 1500,
              highUsd: 1650,
              updatedAt: null,
              points7d: [
                { time: '2026-12-26T00:00:00Z', value: 1640 },
                { time: '2027-01-02T00:00:00Z', value: 1523.24 },
              ],
              unavailable: false,
            },
            {
              symbol: 'BTC',
              name: 'Bitcoin',
              logoUrl: null,
              source: 'market',
              chainName: null,
              priceUsd: 96420,
              price24hAgoUsd: 94100,
              change24hUsd: 2320,
              change24hPct: 2.47,
              lowUsd: 91200,
              highUsd: 97200,
              updatedAt: null,
              points7d: [
                { time: '2026-12-26T00:00:00Z', value: 91500 },
                { time: '2027-01-02T00:00:00Z', value: 96420 },
              ],
              unavailable: false,
            },
            {
              symbol: 'USDC',
              name: 'USD Coin',
              logoUrl: null,
              source: 'market',
              chainName: 'Ethereum',
              priceUsd: 1.0,
              price24hAgoUsd: 1.0,
              change24hUsd: 0,
              change24hPct: 0,
              lowUsd: 1.0,
              highUsd: 1.0,
              updatedAt: null,
              points7d: [
                { time: '2026-12-26T00:00:00Z', value: 1.0 },
                { time: '2027-01-02T00:00:00Z', value: 1.0 },
              ],
              unavailable: false,
            },
          ],
        },
      }),
    );

    expect(multiBenchHtml).toContain('data-trend="down"');
    expect(multiBenchHtml).toContain('data-trend="up"');
    expect(multiBenchHtml).toContain('data-trend="flat"');
    const gradIds = [...multiBenchHtml.matchAll(/<linearGradient id="([^"]+)"/g)].map((m) => m[1]);
    expect(gradIds).toHaveLength(3);
    expect(new Set(gradIds).size).toBe(3);

    // Folio TrendChartBlock emits matching semantic trend on both curve and 7d Change stat
    const fallingTrendHtml = renderToStaticMarkup(
      createElement(TrendChartBlock, {
        density: 'page',
        layout: 'compact',
        points: [
          { time: '2026-12-26T00:00:00Z', value: 520_000 },
          { time: '2027-01-02T00:00:00Z', value: 488_000 },
        ],
        startUsd: 520_000,
        endUsd: 488_000,
        deltaUsd: -32_000,
        deltaPct: -6.15,
        highUsd: 525_000,
        lowUsd: 485_000,
        maxDrawdownPct: 7.6,
      }),
    );
    expect(fallingTrendHtml).toContain('data-trend="down"');
    expect(fallingTrendHtml).toContain('agent-spark-open-ref');
    expect(fallingTrendHtml).toContain('<linearGradient');
  });

  it('renders built-in SVG brand marks in ChainLogo when logoUrl is omitted (zero letter monograms for major chains)', () => {
    for (const [chainId, name, expectedMark] of [
      ['eth', 'Ethereum', 'ethereum'],
      ['base', 'Base', 'base'],
      ['arb', 'Arbitrum', 'arbitrum'],
      ['op', 'Optimism', 'optimism'],
      ['matic', 'Polygon', 'polygon'],
      ['sol', 'Solana', 'solana'],
    ] as const) {
      const html = renderToStaticMarkup(
        createElement(ChainLogo, { src: null, name, chainId, size: 16 }),
      );
      expect(html).toContain('<svg');
      expect(html).toContain(`data-chain-mark="${expectedMark}"`);
      expect(html).not.toContain('monogram');
    }

    // Unknown niche chains still gracefully fall back to letter monogram
    const nicheHtml = renderToStaticMarkup(
      createElement(ChainLogo, { src: null, name: 'CustomChain', chainId: 'custom', size: 16 }),
    );
    expect(nicheHtml).toContain('monogram');
    expect(nicheHtml).toContain('>C<');
  });

  it('deduplicates chart window headers via titleMentionsWindow and cleans TokenPriceCard/MarketBenchmark filler', () => {
    expect(titleMentionsWindow('7-Day Combined Value', '7D')).toBe(true);
    expect(titleMentionsWindow('ETH 7D Trajectory', '7D')).toBe(true);
    expect(titleMentionsWindow('Portfolio Value', '7D')).toBe(false);
    expect(titleMentionsWindow('30-Day Trend', '30D')).toBe(true);
    expect(titleMentionsWindow('30-Day Trend', '7D')).toBe(false);

    const registry = createPortfolioCardRegistry({});
    const TokenPriceCard = registry.get('token-price')!;
    const ethCardHtml = renderToStaticMarkup(
      createElement(TokenPriceCard, {
        card: {
          cardId: 'tp-clean',
          cardType: 'token-price',
          payload: {
            symbol: 'ETH',
            name: 'Ethereum',
            priceUsd: 3120,
            change24hPct: 2.1,
            history7d: {
              highUsd: 3200,
              lowUsd: 3000,
              volume24h: null,
              points: [
                { time: '2026-12-26T00:00:00Z', close: 3040 },
                { time: '2027-01-02T00:00:00Z', close: 3120 },
              ],
            },
          },
        },
      }),
    );
    expect(ethCardHtml).toContain('ETH');
    expect(ethCardHtml).toContain('· Ethereum');
    expect(ethCardHtml).toContain('>7D<');
    expect(ethCardHtml).toContain('data-token-mark="ethereum"');
    expect(ethCardHtml).not.toContain('agent-card-monogram');
    expect(ethCardHtml).not.toContain('· Market');
    expect(ethCardHtml).not.toContain('· Live');

    const ValueTrendCard = registry.get('value-trend')!;
    const defaultTrendHtml = renderToStaticMarkup(
      createElement(ValueTrendCard, {
        card: {
          cardId: 'vt-default',
          cardType: 'value-trend',
          payload: {
            startUsd: 10_000,
            endUsd: 10_500,
            deltaUsd: 500,
            deltaPct: 5,
            points: [
              { time: '2026-12-26T00:00:00Z', value: 10_000 },
              { time: '2027-01-02T00:00:00Z', value: 10_500 },
            ],
          },
        },
      }),
    );
    expect(defaultTrendHtml).toContain('Portfolio Value');
    expect(defaultTrendHtml).toContain('>7D<');

    const explicit7dTrendHtml = renderToStaticMarkup(
      createElement(ValueTrendCard, {
        card: {
          cardId: 'vt-7d',
          cardType: 'value-trend',
          title: '7-Day Combined Value',
          payload: {
            startUsd: 10_000,
            endUsd: 10_500,
            deltaUsd: 500,
            deltaPct: 5,
            points: [
              { time: '2026-12-26T00:00:00Z', value: 10_000 },
              { time: '2027-01-02T00:00:00Z', value: 10_500 },
            ],
          },
        },
      }),
    );
    expect(explicit7dTrendHtml).toContain('7-Day Combined Value');
    expect(explicit7dTrendHtml).not.toContain('agent-card-head-meta');

    const benchCleanHtml = renderToStaticMarkup(
      createElement(MarketBenchmarkBlock, {
        block: {
          id: 'bench-clean',
          type: 'market-benchmark',
          includeTrend: false,
          items: [
            {
              symbol: 'ETH',
              name: 'Ethereum',
              logoUrl: null,
              source: 'cex',
              chainName: null,
              priceUsd: 3120,
              price24hAgoUsd: 3000,
              change24hUsd: 120,
              change24hPct: 4,
              updatedAt: null,
              highUsd: null,
              lowUsd: null,
              points7d: [],
            },
          ],
        },
      }),
    );
    expect(benchCleanHtml).toContain('1 asset');
    expect(benchCleanHtml).not.toContain('· Live');
  });

  it('renders TokenChartBlock, Mode A Market masthead, Mode B Lens + Author note, and Mode C Template prompt', () => {
    const tokenBlockHtml = renderToStaticMarkup(
      createElement(TokenChartBlock, {
        block: {
          id: 'eth_chart',
          type: 'token-chart',
          symbol: 'ETH',
          name: 'Ethereum',
          logoUrl: null,
          source: 'cex',
          chainName: null,
          priceUsd: 3250,
          price24hAgoUsd: 3125,
          change24hUsd: 125,
          change24hPct: 4.0,
          updatedAt: '2027-01-02T00:00:00Z',
          highUsd: 3320,
          lowUsd: 3050,
          points7d: [
            { time: '2026-12-26T00:00:00Z', value: 3080 },
            { time: '2027-01-02T00:00:00Z', value: 3250 },
          ],
        },
      }),
    );
    expect(tokenBlockHtml).toContain('data-block-type="token-chart"');
    expect(tokenBlockHtml).toContain('· Ethereum');
    expect(tokenBlockHtml).toContain('data-trend="up"');
    expect(tokenBlockHtml).toContain('agent-spark-svg');

    const baseData = makeFullData();
    // Mode A Market masthead: zero $0, shows live spot + token switcher lens
    const marketHtml = renderToStaticMarkup(
      createElement(PageMasthead, {
        mode: 'public',
        slug: 'e2emarket001',
        masthead: {
          ...baseData.masthead,
          title: 'ETH Market Monitor',
          displayMode: 'market',
          wallets: [],
          totalUsd: 0,
          hasWalletBlocks: false,
          hasTokenBlocks: true,
          marketSymbols: ['ETH', 'BTC'],
          primaryToken: {
            id: 'eth_chart',
            type: 'token-chart',
            symbol: 'ETH',
            name: 'Ethereum',
            logoUrl: null,
            source: 'cex',
            chainName: null,
            priceUsd: 3250,
            price24hAgoUsd: 3125,
            change24hUsd: 125,
            change24hPct: 4.0,
            updatedAt: null,
            highUsd: 3320,
            lowUsd: 3050,
            points7d: [],
          },
        },
      }),
    );
    expect(marketHtml).toContain('data-testid="folio-market-masthead"');
    expect(marketHtml).toContain('data-testid="folio-token-lens-input"');
    expect(marketHtml).toContain('$3,250');
    expect(marketHtml).not.toContain('>$0<');

    // Mode C Template prompt: zero $0, prominent hero input + or try vitalik.eth
    const templateHtml = renderToStaticMarkup(
      createElement(PageMasthead, {
        mode: 'public',
        slug: 'e2etemplate1',
        masthead: {
          ...baseData.masthead,
          title: 'DeFi Risk Template',
          displayMode: 'template-prompt',
          wallets: [],
          totalUsd: 0,
          scopedProtocols: ['Aave', 'Morpho'],
        },
      }),
    );
    expect(templateHtml).toContain('data-testid="folio-template-prompt"');
    expect(templateHtml).toContain('data-testid="folio-try-vitalik"');
    expect(templateHtml).toContain('Aave · Morpho');
    expect(templateHtml).not.toContain('>$0<');

    // Mode B overridden with ?address= shows Reset + Author note on narrative blocks
    const overriddenSpec = makeFullSpec();
    const overriddenData: ResolvedPortfolioPageData = {
      ...baseData,
      masthead: {
        ...baseData.masthead,
        isLensOverridden: true,
        isAddressOverridden: true,
      },
    };
    const overriddenHtml = renderToStaticMarkup(
      createElement(PortfolioPageRenderer, {
        spec: overriddenSpec,
        data: overriddenData,
        mode: 'public',
        slug: 'e2evivid0001',
      }),
    );
    expect(overriddenHtml).toContain('data-testid="folio-lens-bar"');
    expect(overriddenHtml).toContain('data-testid="folio-lens-reset"');
    expect(overriddenHtml).toContain('data-testid="pb-author-note"');
    expect(overriddenHtml).toContain('Author note');
  });

  it('renders AssistantSparkle with unique Strata linearGradient IDs and active breathing class only while busy', () => {
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(AssistantSparkle, { size: 16, active: false }),
        createElement(AssistantSparkle, { size: 16, active: true }),
      ),
    );
    const ids = [...html.matchAll(/<linearGradient id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
    expect(html).toContain('stop-color="#C4EC4A"');
    expect(html).toContain('stop-color="#4AD46C"');
    expect(html).toContain('stop-color="#0E9F58"');
    expect(html).toContain('data-active="false"');
    expect(html).toContain('data-active="true"');
    expect(html).toContain('agent-brand-icon is-streaming');
  });
});
