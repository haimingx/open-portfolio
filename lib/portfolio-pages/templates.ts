import { shortAddress } from '@/lib/format';
import {
  PageSpecV1Schema,
  type PagePalette,
  type PageSpecV1,
  type PageTheme,
  type PageWallet,
} from './spec';

export const PAGE_TEMPLATE_IDS = [
  'executive-overview',
  'defi-risk-audit',
  'multi-wallet-treasury',
  'head-to-head-brief',
] as const;

export type PageTemplateId = (typeof PAGE_TEMPLATE_IDS)[number];

export interface PageTemplateMeta {
  id: PageTemplateId;
  name: string;
  description: string;
  minWallets: number;
  maxWallets: number;
  defaultPalette: PagePalette;
}

export const PAGE_TEMPLATES: readonly PageTemplateMeta[] = [
  {
    id: 'executive-overview',
    name: 'Executive Overview',
    description: 'Single-wallet net worth brief with KPI strip, chain strata, top holdings, and editorial notes.',
    minWallets: 1,
    maxWallets: 3,
    defaultPalette: 'vivid',
  },
  {
    id: 'defi-risk-audit',
    name: 'DeFi Risk Audit',
    description: 'Monochrome risk review highlighting debt, health factors, concentration, and active positions.',
    minWallets: 1,
    maxWallets: 3,
    defaultPalette: 'mono',
  },
  {
    id: 'multi-wallet-treasury',
    name: 'Multi-Wallet Treasury',
    description: 'Combined view across 1 to 3 wallets with stablecoin share, chain strata, 7-day trend, and token ledger.',
    minWallets: 1,
    maxWallets: 3,
    defaultPalette: 'fade',
  },
  {
    id: 'head-to-head-brief',
    name: 'Head-to-Head Brief',
    description: 'Side-by-side comparison of two wallets covering value, age, chain footprint, and shared assets.',
    minWallets: 2,
    maxWallets: 3,
    defaultPalette: 'soft',
  },
];

export interface TemplateBuildInput {
  templateId: PageTemplateId;
  wallets: readonly PageWallet[];
  title?: string;
  subtitle?: string;
  narrativeMarkdown?: string;
  theme?: Partial<PageTheme>;
}

function walletDisplay(w: PageWallet): string {
  return w.label || w.ensName || shortAddress(w.address);
}

function clipTitle(raw: string): string {
  const clean = raw.trim();
  if (clean.length <= 80) return clean;
  return `${clean.slice(0, 77).trimEnd()}...`;
}

export function buildPageFromTemplate(input: TemplateBuildInput): PageSpecV1 {
  const wallets = input.wallets.map((w) => ({ ...w }));
  if (wallets.length === 0) {
    throw new Error('At least one wallet is required to build a page from a template.');
  }

  const primaryLabel = walletDisplay(wallets[0]);

  switch (input.templateId) {
    case 'executive-overview': {
      const defaultTitle =
        wallets.length === 1
          ? `${primaryLabel} Portfolio Brief`
          : `${primaryLabel} + ${wallets.length - 1} Portfolio Brief`;
      const defaultSubtitle =
        'Live on-chain net worth, chain distribution, and core asset exposure.';
      const defaultNarrative =
        'Live overview generated from public on-chain balances and DeFi positions. Edit this summary to capture thesis notes or reporting context.';

      return PageSpecV1Schema.parse({
        schemaVersion: 1,
        title: clipTitle(input.title ?? defaultTitle),
        subtitle: input.subtitle ?? defaultSubtitle,
        theme: {
          palette: input.theme?.palette ?? 'vivid',
          colorMode: input.theme?.colorMode ?? 'auto',
        },
        wallets,
        hero: {
          mode: 'value',
          scope: wallets.length > 1 ? 'combined' : 'primary',
          showCurve: true,
        },
        blocks: [
          {
            id: 'kpis',
            type: 'kpi-strip',
            title: 'Key Metrics',
            walletId: 'all',
            metrics: ['total_net_worth', 'total_debt', 'chain_count', 'top_holding_share'],
          },
          {
            id: 'chains',
            type: 'chain-strata',
            title: 'Chain Allocation',
            walletId: 'all',
            variant: 'layers',
          },
          {
            id: 'holdings',
            type: 'holdings-table',
            title: 'Top Holdings',
            walletId: 'all',
            kind: 'all',
            filter: 'all',
            merge: true,
            limit: 10,
          },
          {
            id: 'summary',
            type: 'narrative',
            title: 'Executive Notes',
            tone: 'editorial',
            markdown: input.narrativeMarkdown?.trim() || defaultNarrative,
          },
        ],
      });
    }

    case 'defi-risk-audit': {
      const defaultTitle = `${primaryLabel} DeFi Risk Audit`;
      const defaultSubtitle =
        'Debt exposure, health factor cushions, and single-asset concentration.';
      const defaultNarrative =
        'Monitor borrowed positions approaching a 1.50 health factor and review top-asset concentration before market volatility spikes.';

      return PageSpecV1Schema.parse({
        schemaVersion: 1,
        title: clipTitle(input.title ?? defaultTitle),
        subtitle: input.subtitle ?? defaultSubtitle,
        theme: {
          palette: input.theme?.palette ?? 'mono',
          colorMode: input.theme?.colorMode ?? 'auto',
        },
        wallets,
        hero: {
          mode: 'minimal',
          scope: 'combined',
          showCurve: false,
        },
        blocks: [
          {
            id: 'risk-kpis',
            type: 'kpi-strip',
            title: 'Risk Posture',
            walletId: 'all',
            metrics: ['total_debt', 'lowest_health_factor', 'top_holding_share', 'top_chain_share'],
          },
          {
            id: 'defi-risk',
            type: 'defi-risk',
            title: 'Debt & Health Factors',
            walletId: 'all',
            showHealthySummary: true,
          },
          {
            id: 'positions',
            type: 'holdings-table',
            title: 'Active DeFi Positions',
            walletId: 'all',
            kind: 'positions',
            filter: 'all',
            merge: true,
            limit: 12,
          },
          {
            id: 'risk-notes',
            type: 'narrative',
            title: 'Risk Notes',
            tone: 'callout',
            markdown: input.narrativeMarkdown?.trim() || defaultNarrative,
          },
        ],
      });
    }

    case 'multi-wallet-treasury': {
      const defaultTitle =
        wallets.length === 1
          ? `${primaryLabel} Treasury Sheet`
          : `Combined Treasury (${wallets.length} Wallets)`;
      const defaultSubtitle =
        'Unified multi-wallet treasury liquidity, chain footprint, and 7-day valuation trajectory.';
      const defaultNarrative =
        'All balances and chain allocations below aggregate live public on-chain state across the selected treasury wallets.';

      return PageSpecV1Schema.parse({
        schemaVersion: 1,
        title: clipTitle(input.title ?? defaultTitle),
        subtitle: input.subtitle ?? defaultSubtitle,
        theme: {
          palette: input.theme?.palette ?? 'fade',
          colorMode: input.theme?.colorMode ?? 'auto',
        },
        wallets,
        hero: {
          mode: 'value',
          scope: 'combined',
          showCurve: true,
        },
        blocks: [
          {
            id: 'treasury-kpis',
            type: 'kpi-strip',
            title: 'Treasury Snapshot',
            walletId: 'all',
            metrics: ['total_net_worth', 'stablecoin_share', 'total_debt', 'chain_count'],
          },
          {
            id: 'chains',
            type: 'chain-strata',
            title: 'Combined Chain Strata',
            walletId: 'all',
            variant: 'layers',
          },
          {
            id: 'trend',
            type: 'trend-chart',
            title: '7-Day Combined Value',
            walletId: 'all',
          },
          {
            id: 'tokens',
            type: 'holdings-table',
            title: 'Treasury Token Ledger',
            walletId: 'all',
            kind: 'tokens',
            filter: 'all',
            merge: true,
            limit: 15,
          },
          {
            id: 'treasury-notes',
            type: 'narrative',
            title: 'Treasury Brief',
            tone: 'editorial',
            markdown: input.narrativeMarkdown?.trim() || defaultNarrative,
          },
        ],
      });
    }

    case 'head-to-head-brief': {
      if (wallets.length < 2) {
        throw new Error('The head-to-head-brief template requires at least 2 wallets.');
      }
      const [first, second] = wallets;
      const firstLabel = walletDisplay(first);
      const secondLabel = walletDisplay(second);
      const defaultTitle = `${firstLabel} vs ${secondLabel}`;
      const defaultSubtitle =
        'Side-by-side comparison of net worth, on-chain tenure, chain distribution, and shared assets.';
      const defaultNarrative =
        'Compare capital concentration, chain preferences, and overlapping token exposure across both wallets using live on-chain valuations.';

      return PageSpecV1Schema.parse({
        schemaVersion: 1,
        title: clipTitle(input.title ?? defaultTitle),
        subtitle: input.subtitle ?? defaultSubtitle,
        theme: {
          palette: input.theme?.palette ?? 'soft',
          colorMode: input.theme?.colorMode ?? 'auto',
        },
        wallets,
        hero: {
          mode: 'compare',
          scope: 'combined',
          showCurve: true,
        },
        blocks: [
          {
            id: 'compare',
            type: 'wallet-compare',
            title: 'Head-to-Head Breakdown',
            firstWalletId: first.id,
            secondWalletId: second.id,
          },
          {
            id: 'chains-a',
            type: 'chain-strata',
            title: `${firstLabel.slice(0, 48)} Chains`,
            walletId: first.id,
            variant: 'bar',
          },
          {
            id: 'chains-b',
            type: 'chain-strata',
            title: `${secondLabel.slice(0, 48)} Chains`,
            walletId: second.id,
            variant: 'bar',
          },
          {
            id: 'thesis',
            type: 'narrative',
            title: 'Comparative Notes',
            tone: 'editorial',
            markdown: input.narrativeMarkdown?.trim() || defaultNarrative,
          },
        ],
      });
    }
  }
}
