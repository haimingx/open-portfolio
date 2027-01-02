import 'server-only';

import { PageSpecV1Schema, type PageSpecV1 } from './spec';
import type { PortfolioPageRecord } from './store';

const E2E_TREASURY_ADDR = '0x00000000000000000000000000000000000e2e05';
const E2E_VAULT_ADDR = '0x00000000000000000000000000000000000e2e06';
const E2E_WALLET_ADDR = '0x00000000000000000000000000000000000e2e01';
const E2E_STORY_ADDR = '0x00000000000000000000000000000000000e2e04';

function buildE2eFixtureSpec(slug: string): PageSpecV1 | null {
  switch (slug) {
    case 'e2evivid0001':
      return PageSpecV1Schema.parse({
        schemaVersion: 1,
        title: 'Combined Treasury Brief',
        subtitle: 'Live multi-wallet treasury liquidity, chain footprint, and risk overview.',
        theme: { palette: 'vivid', colorMode: 'auto' },
        wallets: [
          { id: 'w1', address: E2E_TREASURY_ADDR, label: 'Core Treasury' },
          { id: 'w2', address: E2E_VAULT_ADDR, label: 'Reserve Vault' },
        ],
        hero: { mode: 'value', scope: 'combined', showCurve: true },
        blocks: [
          {
            id: 'strata',
            type: 'chain-strata',
            title: 'Combined Chain Strata',
            walletId: 'all',
            variant: 'layers',
          },
          {
            id: 'kpis',
            type: 'kpi-strip',
            title: 'Treasury Snapshot',
            walletId: 'all',
            metrics: ['total_net_worth', 'stablecoin_share', 'total_debt', 'seven_day_change_pct'],
          },
          {
            id: 'trend',
            type: 'trend-chart',
            title: '7-Day Combined Value',
            walletId: 'all',
          },
          {
            id: 'holdings',
            type: 'holdings-table',
            title: 'Top Holdings',
            walletId: 'all',
            kind: 'all',
            filter: 'all',
            merge: true,
            limit: 15,
          },
          {
            id: 'risk',
            type: 'defi-risk',
            title: 'DeFi & Concentration Risk',
            walletId: 'all',
            showHealthySummary: true,
          },
          {
            id: 'notes',
            type: 'narrative',
            title: 'Treasury Notes',
            tone: 'editorial',
            markdown:
              'Core Ethereum liquidity anchors both wallets while **Aave V3** borrowing remains cushioned above a 1.40 health factor. Stablecoins on Base and Arbitrum provide immediate operational runway.',
          },
        ],
      });

    case 'e2efade00001':
      return PageSpecV1Schema.parse({
        schemaVersion: 1,
        title: 'DeFi Risk Audit',
        subtitle: 'Debt exposure, health factor cushions, and single-asset concentration.',
        theme: { palette: 'fade', colorMode: 'auto' },
        wallets: [{ id: 'w1', address: E2E_WALLET_ADDR, label: 'Audit Wallet' }],
        hero: { mode: 'value', scope: 'primary', showCurve: true },
        blocks: [
          {
            id: 'strata',
            type: 'chain-strata',
            title: 'Chain Allocation',
            walletId: 'w1',
            variant: 'layers',
          },
          {
            id: 'kpis',
            type: 'kpi-strip',
            title: 'Risk Posture',
            walletId: 'w1',
            metrics: ['total_debt', 'lowest_health_factor', 'top_holding_share', 'top_chain_share'],
          },
          {
            id: 'risk',
            type: 'defi-risk',
            title: 'Debt & Health Factors',
            walletId: 'w1',
            showHealthySummary: true,
          },
          {
            id: 'positions',
            type: 'holdings-table',
            title: 'Active DeFi Positions',
            walletId: 'w1',
            kind: 'positions',
            limit: 12,
          },
          {
            id: 'callout',
            type: 'narrative',
            title: 'Action Items',
            tone: 'callout',
            markdown:
              'Monitor the **Aave V3** position at HF **1.05** and replenish collateral before market volatility.',
          },
        ],
      });

    case 'e2ecompare01':
      return PageSpecV1Schema.parse({
        schemaVersion: 1,
        title: 'Core Treasury vs Reserve Vault',
        theme: { palette: 'soft', colorMode: 'auto' },
        wallets: [
          { id: 'w1', address: E2E_TREASURY_ADDR, label: 'Core Treasury' },
          { id: 'w2', address: E2E_VAULT_ADDR, label: 'Reserve Vault' },
        ],
        hero: { mode: 'compare', scope: 'combined', showCurve: true },
        blocks: [
          {
            id: 'compare',
            type: 'wallet-compare',
            title: 'Head-to-Head Breakdown',
            firstWalletId: 'w1',
            secondWalletId: 'w2',
          },
          {
            id: 'chains-a',
            type: 'chain-strata',
            title: 'Core Treasury Chains',
            walletId: 'w1',
            variant: 'bar',
          },
          {
            id: 'chains-b',
            type: 'chain-strata',
            title: 'Reserve Vault Chains',
            walletId: 'w2',
            variant: 'bar',
          },
          {
            id: 'thesis',
            type: 'narrative',
            title: 'Comparative Notes',
            tone: 'editorial',
            markdown:
              'Core Treasury concentrates active DeFi capital on Ethereum while Reserve Vault keeps unlevered **USDC** liquidity across Ethereum, Base, and Arbitrum.',
          },
        ],
      });

    case 'e2eblend0001':
      return PageSpecV1Schema.parse({
        schemaVersion: 1,
        title: 'Multi-Cycle Tenure',
        subtitle: 'On-chain history across Ethereum, Base, and Arbitrum.',
        theme: { palette: 'blend', colorMode: 'auto' },
        wallets: [{ id: 'w1', address: E2E_STORY_ADDR, label: 'Story Wallet' }],
        hero: { mode: 'story', scope: 'primary', showCurve: true },
        blocks: [
          {
            id: 'story',
            type: 'chain-strata',
            title: 'History by Year',
            walletId: 'w1',
            variant: 'story',
          },
          {
            id: 'kpis',
            type: 'kpi-strip',
            title: 'Tenure Summary',
            walletId: 'w1',
            metrics: ['wallet_age', 'chain_count', 'total_net_worth'],
          },
          {
            id: 'notes',
            type: 'narrative',
            title: 'Timeline Note',
            tone: 'editorial',
            markdown:
              'Active since **2019** on Ethereum with subsequent expansion onto Layer-2 rollups in **2023**.',
          },
        ],
      });

    case 'e2ev8blocks1':
      return PageSpecV1Schema.parse({
        schemaVersion: 1,
        title: 'Treasury Risk & Market Desk',
        subtitle: 'Live capital posture, policy guardrails, verified flows, and core market benchmarks.',
        theme: { palette: 'vivid', colorMode: 'auto' },
        wallets: [{ id: 'w1', address: E2E_TREASURY_ADDR, label: 'Treasury Desk' }],
        hero: { mode: 'value', scope: 'primary', showCurve: true },
        blocks: [
          {
            id: 'strata',
            type: 'chain-strata',
            title: 'Chain Allocation',
            walletId: 'all',
            variant: 'layers',
          },
          {
            id: 'kpis',
            type: 'kpi-strip',
            title: 'Scoped Desk Metrics',
            walletId: 'all',
            metrics: [
              'total_net_worth',
              { metric: 'filtered_value', label: 'Aave Exposure', protocols: ['Aave'] },
              { metric: 'filtered_share', label: 'ETH Family Share', category: 'eth' },
              { metric: 'lowest_health_factor', label: 'Lowest HF' },
            ],
          },
          {
            id: 'alloc_cat',
            type: 'allocation-breakdown',
            title: 'Asset Categories',
            walletId: 'all',
            groupBy: 'category',
            display: 'bars',
            topN: 6,
            span: 'half',
          },
          {
            id: 'rules',
            type: 'watchlist-rules',
            title: 'Policy Guardrails',
            span: 'half',
            rules: [
              {
                id: 'hf_floor',
                label: 'Minimum Aave health factor',
                metric: 'lowest_health_factor',
                protocols: ['Aave'],
                op: '>=',
                target: 1.6,
                severity: 'critical',
              },
              {
                id: 'stable_reserve',
                label: 'Stablecoin reserve share',
                metric: 'stablecoin_share',
                op: '>=',
                target: 20,
                severity: 'warn',
              },
              {
                id: 'debt_ceiling',
                label: 'Total DeFi debt ceiling',
                metric: 'total_debt',
                op: '<=',
                target: 25_000,
                severity: 'warn',
              },
            ],
          },
          {
            id: 'activity',
            type: 'activity-feed',
            title: 'Recent Treasury Flows',
            walletId: 'w1',
            limit: 6,
            span: 'half',
          },
          {
            id: 'bench',
            type: 'market-benchmark',
            title: 'Core Benchmarks',
            symbols: ['ETH', 'BTC', 'SOL', 'AAVE'],
            includeTrend: true,
            span: 'half',
          },
          {
            id: 'stables_ledger',
            type: 'holdings-table',
            title: 'Stablecoin Reserves',
            walletId: 'all',
            category: 'stablecoin',
            sortBy: 'usd',
            limit: 8,
          },
        ],
      });

    case 'e2emarket001':
      return PageSpecV1Schema.parse({
        schemaVersion: 1,
        title: 'ETH Market Monitor',
        subtitle: 'Live spot trajectory, 7-day range, and major L1 / DeFi benchmarks.',
        theme: { palette: 'vivid', colorMode: 'auto' },
        wallets: [],
        hero: { mode: 'value', scope: 'primary', showCurve: false },
        blocks: [
          {
            id: 'eth_chart',
            type: 'token-chart',
            title: '7-Day Spot Trajectory',
            symbol: 'ETH',
            span: 'full',
          },
          {
            id: 'bench',
            type: 'market-benchmark',
            title: 'Core Benchmarks',
            symbols: ['ETH', 'BTC', 'SOL', 'AAVE'],
            includeTrend: true,
            span: 'full',
          },
          {
            id: 'market_notes',
            type: 'narrative',
            title: 'Monitoring Lens',
            tone: 'editorial',
            markdown:
              'Track live spot momentum and 7-day high/low ranges across core crypto majors. Use the token lens in the header to pivot this view to any symbol.',
          },
        ],
      });

    case 'e2etemplate1':
      return PageSpecV1Schema.parse({
        schemaVersion: 1,
        title: 'DeFi Risk & Guardrail Template',
        subtitle:
          'Privacy-first live risk sheet — bind any wallet or ENS to inspect debt, allocation, and policy thresholds.',
        theme: { palette: 'fade', colorMode: 'auto' },
        wallets: [],
        hero: { mode: 'value', scope: 'primary', showCurve: true },
        blocks: [
          {
            id: 'kpis',
            type: 'kpi-strip',
            title: 'Key Risk Metrics',
            walletId: 'all',
            metrics: ['total_net_worth', 'total_debt', 'lowest_health_factor', 'stablecoin_share'],
          },
          {
            id: 'alloc',
            type: 'allocation-breakdown',
            title: 'Category Allocation',
            walletId: 'all',
            groupBy: 'category',
            display: 'bars',
            topN: 6,
            span: 'half',
          },
          {
            id: 'rules',
            type: 'watchlist-rules',
            title: 'Policy Guardrails',
            span: 'half',
            rules: [
              {
                id: 'hf_floor',
                label: 'Minimum DeFi health factor',
                metric: 'lowest_health_factor',
                protocols: ['Aave', 'Morpho'],
                op: '>=',
                target: 1.5,
                severity: 'critical',
              },
              {
                id: 'stable_reserve',
                label: 'Stablecoin reserve floor',
                metric: 'stablecoin_share',
                op: '>=',
                target: 15,
                severity: 'warn',
              },
            ],
          },
          {
            id: 'bench',
            type: 'market-benchmark',
            title: 'Live Market Reference',
            symbols: ['ETH', 'BTC', 'AAVE'],
            includeTrend: true,
            span: 'full',
          },
          {
            id: 'template_notes',
            type: 'narrative',
            title: 'Template Scope',
            tone: 'editorial',
            markdown:
              'Reusable institutional risk template with **Aave & Morpho** protocol guardrails. Enter any public EVM address above to populate live on-chain blocks without storing your address.',
          },
        ],
      });

    default:
      return null;
  }
}

export function loadE2eFixturePage(slug: string): PortfolioPageRecord | null {
  const spec = buildE2eFixtureSpec(slug);
  if (!spec) return null;
  const nowIso = new Date().toISOString();
  return {
    id: `e2e-${slug}`,
    slug,
    ownerAnonId: 'e2e-fixture',
    sourceSessionId: null,
    title: spec.title,
    visibility: 'unlisted',
    primaryAddress: spec.wallets[0]?.address ?? '',
    walletAddresses: spec.wallets.map((w) => w.address),
    specVersion: 1,
    spec,
    revision: 1,
    isTemplate: false,
    publishedAt: nowIso,
    expiresAt: null,
    deletedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}
