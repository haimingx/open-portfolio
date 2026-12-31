import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/0x0000000000000000000000000000000000000001',
}));

import { isPortfolioAgentEnabled } from '@/lib/portfolio-agent/agent';
import type { PortfolioPageContext } from '@/lib/portfolio-agent/context';
import type { Position, TokenHolding } from '@/lib/types';
import { AskAiMenu } from '../ask-ai-menu';
import { PositionsTable } from '../positions-table';
import { TokensTable } from '../tokens-table';
import { PageControllerProvider } from './page-controller';

const SAMPLE_CONTEXT: PortfolioPageContext = {
  pageType: 'wallet',
  wallet: {
    address: '0x0000000000000000000000000000000000000001',
    ensName: 'demo.eth',
    label: 'demo.eth',
  },
  walletLabel: 'demo.eth',
  view: { chain: null, hidden: [], card: 'vivid', story: false },
};

const SAMPLE_TOKENS: TokenHolding[] = [
  {
    tokenId: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    chain: 'eth',
    symbol: 'ETH',
    logoUrl: null,
    amount: 2.5,
    price: 2000,
    value: 5000,
  },
];

const SAMPLE_POSITIONS: Position[] = [
  {
    poolId: '0xpool1',
    chain: 'eth',
    protocol: 'Aave V3',
    protocolLogoUrl: null,
    kind: 'Lending',
    assets: ['ETH', 'USDC'],
    supplied: [],
    borrowed: [],
    rewards: [],
    debt: 1000,
    net: 4000,
    health: 2.1,
  },
];

function renderWalletSurface(agentEnabled: boolean): string {
  const children = [
    createElement(AskAiMenu, { key: 'menu', menuOpen: true }),
    createElement(TokensTable, {
      key: 'tokens',
      tokens: SAMPLE_TOKENS,
      total: 9000,
      chainName: () => 'Ethereum',
      chainLogo: () => null,
      curl: 'curl example',
      sourceChain: null,
      scope: ['eth'],
      merge: true,
    }),
    createElement(PositionsTable, {
      key: 'positions',
      positions: SAMPLE_POSITIONS,
      total: 9000,
      chainName: () => 'Ethereum',
      curl: 'curl example',
      sourceChain: null,
      scope: ['eth'],
    }),
  ];

  return renderToStaticMarkup(
    createElement(
      PageControllerProvider,
      {
        pageContext: SAMPLE_CONTEXT,
        agentEnabled,
      } as ComponentProps<typeof PageControllerProvider>,
      ...children,
    ),
  );
}

describe('self-host agentEnabled gating', () => {
  it('enables the portfolio agent only when AI_API_KEY is non-empty', () => {
    expect(isPortfolioAgentEnabled({})).toBe(false);
    expect(isPortfolioAgentEnabled({ AI_API_KEY: '' })).toBe(false);
    expect(isPortfolioAgentEnabled({ AI_API_KEY: '   \t\n ' })).toBe(false);
    expect(isPortfolioAgentEnabled({ AI_API_KEY: 'e2e-mock' })).toBe(true);
  });

  it('omits AgentDrawer, hides table row Ask buttons, and removes Open Assistant from Ask menu when agentEnabled is false', () => {
    const html = renderWalletSurface(false);

    expect(html).not.toContain('data-testid="agent-drawer"');
    expect(html).not.toContain('agent-open');
    expect(html).not.toContain('agent-row-ask');
    expect(html).not.toContain('Open Assistant');

    // Ask trigger opens the dropdown directly and keeps zero-key external handoff actions intact
    expect(html).toContain('data-testid="ask-ai-trigger"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('Copy Markdown');
    expect(html).toContain('Open in ChatGPT');
    expect(html).toContain('Open in Claude');
  });

  it('mounts AgentDrawer, renders row Ask buttons, and includes Open Assistant when agentEnabled is true', () => {
    const html = renderWalletSurface(true);

    expect(html).toContain('data-testid="agent-drawer"');
    expect(html).toContain('agent-row-ask');
    expect(html).toContain('Open Assistant');
    expect(html).toContain('Copy Markdown');
    expect(html).toContain('Open in ChatGPT');
    expect(html).toContain('Open in Claude');
  });
});
