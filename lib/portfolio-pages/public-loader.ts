import 'server-only';

import { revalidatePath, revalidateTag } from 'next/cache';
import { cache } from 'react';
import { isDatabaseConfigured } from '@/lib/db';
import { PageSpecV1Schema, type PageSpecV1 } from './spec';
import {
  getPortfolioPageStore,
  hasPortfolioPageStoreOverrideForTesting,
  isMissingRelationError,
  PAGE_SLUG_RE,
  type PortfolioPageRecord,
} from './store';

export function pageCacheTag(slug: string): string {
  return `portfolio-page:${slug}`;
}

export function invalidatePortfolioPageCache(slug: string): void {
  try {
    revalidateTag(pageCacheTag(slug), { expire: 0 });
    revalidatePath(`/p/${slug}`);
  } catch {
    // Route unit tests invoke handlers outside a Next.js request store; safe to ignore there.
  }
}

const LOCALHOST_API_RE = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/;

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
            markdown: 'Monitor the **Aave V3** position at HF **1.05** and replenish collateral before market volatility.',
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
            markdown: 'Active since **2019** on Ethereum with subsequent expansion onto Layer-2 rollups in **2023**.',
          },
        ],
      });

    default:
      return null;
  }
}

function loadE2eFixturePage(slug: string): PortfolioPageRecord | null {
  if (
    process.env.OPEN_PORTFOLIO_E2E_FIXTURES !== '1' ||
    !LOCALHOST_API_RE.test(process.env.CHAINTABLE_API_BASE ?? '')
  ) {
    return null;
  }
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
    primaryAddress: spec.wallets[0].address,
    walletAddresses: spec.wallets.map((w) => w.address),
    specVersion: 1,
    spec,
    revision: 1,
    isTemplate: false,
    publishedAt: nowIso,
    expiresAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Loads a published, non-expired custom portfolio page by slug, deduplicated per request via React cache().
 * Returns null cleanly when slug format is invalid, Postgres is unconfigured, or the table is not yet migrated.
 */
export const loadPublicPageBySlug = cache(
  async (slug: string): Promise<PortfolioPageRecord | null> => {
    const normalized = slug.trim().toLowerCase();
    if (!PAGE_SLUG_RE.test(normalized)) {
      return null;
    }

    if (!hasPortfolioPageStoreOverrideForTesting() && !isDatabaseConfigured()) {
      return loadE2eFixturePage(normalized);
    }

    try {
      return await getPortfolioPageStore().getPublicPageBySlug(normalized);
    } catch (error) {
      if (isMissingRelationError(error)) {
        return null;
      }
      throw error;
    }
  },
);
