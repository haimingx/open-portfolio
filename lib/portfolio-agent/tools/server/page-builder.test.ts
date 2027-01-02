import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  resolveWalletRoute: vi.fn(),
  invalidatePortfolioPageCache: vi.fn(),
}));

vi.mock('@/lib/wallet-route', () => ({
  resolveWalletRoute: mocks.resolveWalletRoute,
}));

vi.mock('@/lib/portfolio-pages/public-loader', () => ({
  invalidatePortfolioPageCache: mocks.invalidatePortfolioPageCache,
}));

import {
  ToolInputValidationError,
  compileTools,
  type AgentDataPart,
  type ToolContext,
} from '@/lib/agent-core';
import { resetAgentRateLimitForTesting } from '@/lib/agent-rate-limit';
import {
  InMemoryPortfolioPageStore,
  setPortfolioPageStoreForTesting,
} from '@/lib/portfolio-pages/store';
import type { PortfolioPageContext } from '../../context';
import { uiOpenPageStudioTool } from '../client/page-actions';
import {
  createOrReplacePortfolioPageTool,
  patchPortfolioPageTool,
} from './page-builder';

const ADDR_A = '0x00000000000000000000000000000000000000aa';
const ADDR_B = '0x00000000000000000000000000000000000000bb';
const ADDR_C = '0x00000000000000000000000000000000000000cc';

function makeCtx(
  emitted: AgentDataPart[],
  pageContext: PortfolioPageContext,
  anonId = 'anon-owner-1',
): ToolContext<PortfolioPageContext> {
  return {
    actor: { kind: 'anonymous', anonId },
    sessionId: 'sess-builder-1',
    pageContext,
    services: {},
    abortSignal: new AbortController().signal,
    emitData: (part) => emitted.push(part),
  };
}

let store: InMemoryPortfolioPageStore;
const execOpts = { toolCallId: 'tc-builder', messages: [], context: {} };

beforeEach(() => {
  vi.clearAllMocks();
  resetAgentRateLimitForTesting();
  store = new InMemoryPortfolioPageStore({ maxActivePages: 4 });
  setPortfolioPageStoreForTesting(store);

  mocks.resolveWalletRoute.mockImplementation(async (seg: string) => {
    const clean = seg.trim().toLowerCase();
    if (clean === ADDR_A || clean === 'alice.eth') {
      return { address: ADDR_A, name: 'alice.eth', path: 'alice.eth', canonical: true };
    }
    if (clean === ADDR_B || clean === 'bob.eth') {
      return { address: ADDR_B, name: 'bob.eth', path: 'bob.eth', canonical: true };
    }
    if (clean === ADDR_C || clean === 'carol.eth') {
      return { address: ADDR_C, name: 'carol.eth', path: 'carol.eth', canonical: true };
    }
    return null;
  });
});

afterEach(() => {
  setPortfolioPageStoreForTesting(null);
});

describe('portfolio page builder tools', () => {
  it('creates a template draft defaulting to inspected wallet, emits ui_open_page_studio and page-draft card', async () => {
    const emitted: AgentDataPart[] = [];
    const tools = compileTools([createOrReplacePortfolioPageTool], {
      context: makeCtx(emitted, {
        pageType: 'wallet',
        wallet: { address: ADDR_A, ensName: 'alice.eth', label: 'alice.eth' },
      }),
    });

    const out = (await tools.create_or_replace_portfolio_page.execute!(
      {
        templateId: 'executive-overview',
        title: 'Alice Q1 Brief',
        theme: { palette: 'soft' },
      },
      execOpts,
    )) as {
      pageId: string;
      slug: string;
      revision: number;
      visibility: string;
      title: string;
      theme: { palette: string };
      wallets: Array<{ id: string; address: string; ensName?: string }>;
      blockOutline: Array<{ id: string; type: string }>;
    };

    expect(out.pageId).toBeTruthy();
    expect(out.slug).toMatch(/^[a-z0-9]{12}$/);
    expect(out.revision).toBe(1);
    expect(out.visibility).toBe('draft');
    expect(out.title).toBe('Alice Q1 Brief');
    expect(out.theme.palette).toBe('soft');
    expect(out.wallets).toEqual([{ id: 'w1', address: ADDR_A, ensName: 'alice.eth' }]);
    expect(out.blockOutline.map((b) => b.type)).toEqual([
      'chain-strata',
      'kpi-strip',
      'holdings-table',
      'narrative',
    ]);

    const action = emitted.find((e) => e.type === 'data-ui-action');
    expect(action).toMatchObject({
      type: 'data-ui-action',
      data: {
        name: 'ui_open_page_studio',
        args: { pageId: out.pageId, action: 'open', slug: out.slug, revision: 1 },
      },
    });

    const card = emitted.find((e) => e.type === 'data-ui-card');
    expect(card).toMatchObject({
      type: 'data-ui-card',
      data: {
        cardType: 'page-draft',
        title: 'Alice Q1 Brief',
        payload: expect.objectContaining({
          pageId: out.pageId,
          slug: out.slug,
          revision: 1,
          visibility: 'draft',
          palette: 'soft',
          walletCount: 1,
        }),
      },
    });

    const saved = await store.getPageByIdForOwner(out.pageId, 'anon-owner-1');
    expect(saved?.sourceSessionId).toBe('sess-builder-1');
  });

  it('resolves ENS wallets and defaults to compareWallet on VS pages for head-to-head-brief', async () => {
    const emitted: AgentDataPart[] = [];
    const tools = compileTools([createOrReplacePortfolioPageTool], {
      context: makeCtx(emitted, {
        pageType: 'compare',
        wallet: { address: ADDR_A, ensName: 'alice.eth' },
        compareWallet: { address: ADDR_B, ensName: 'bob.eth' },
      }),
    });

    const out = (await tools.create_or_replace_portfolio_page.execute!(
      { templateId: 'head-to-head-brief' },
      execOpts,
    )) as { wallets: Array<{ address: string; ensName?: string }>; blockOutline: Array<{ type: string }> };

    expect(out.wallets).toHaveLength(2);
    expect(out.wallets[0]).toMatchObject({ address: ADDR_A, ensName: 'alice.eth' });
    expect(out.wallets[1]).toMatchObject({ address: ADDR_B, ensName: 'bob.eth' });
    expect(out.blockOutline[0].type).toBe('wallet-compare');

    // Explicit ENS resolution failure returns soft error without saving or emitting Studio action
    const failedEmitted: AgentDataPart[] = [];
    const failTools = compileTools([createOrReplacePortfolioPageTool], {
      context: makeCtx(failedEmitted, { pageType: 'home' }),
    });
    const bad = (await failTools.create_or_replace_portfolio_page.execute!(
      { wallets: [{ wallet: 'unknown-name.eth' }] },
      execOpts,
    )) as { error: string };
    expect(bad.error).toContain('Could not resolve wallet');
    expect(failedEmitted.filter((e) => e.type === 'data-ui-action')).toHaveLength(0);
    expect(failedEmitted.filter((e) => e.type === 'data-ui-card')).toHaveLength(0);
  });

  it('supports all 6 patch ops, resolves activePageDraft default pageId, and increments revision', async () => {
    const emitted1: AgentDataPart[] = [];
    const createTools = compileTools([createOrReplacePortfolioPageTool], {
      context: makeCtx(emitted1, {
        pageType: 'wallet',
        wallet: { address: ADDR_A, ensName: 'alice.eth' },
      }),
    });
    const created = (await createTools.create_or_replace_portfolio_page.execute!(
      { templateId: 'executive-overview', title: 'Initial Brief' },
      execOpts,
    )) as { pageId: string; slug: string; revision: number };

    // Omit pageId on patch_portfolio_page -> resolves from ctx.pageContext.activePageDraft.pageId
    const emitted2: AgentDataPart[] = [];
    const patchTools = compileTools([patchPortfolioPageTool], {
      context: makeCtx(emitted2, {
        pageType: 'wallet',
        wallet: { address: ADDR_A, ensName: 'alice.eth' },
        activePageDraft: {
          pageId: created.pageId,
          slug: created.slug,
          revision: 1,
          visibility: 'draft',
          title: 'Initial Brief',
          theme: { palette: 'vivid', colorMode: 'auto' },
          wallets: [{ id: 'w1', address: ADDR_A, ensName: 'alice.eth' }],
          blocks: [
            { id: 'chains', type: 'chain-strata' },
            { id: 'kpis', type: 'kpi-strip' },
            { id: 'holdings', type: 'holdings-table' },
            { id: 'summary', type: 'narrative' },
          ],
        },
      }),
    });

    // Apply 6 ops in one atomic batch: set_meta, upsert_wallet (ENS), upsert_block, remove_block, reorder_blocks
    const patched = (await patchTools.patch_portfolio_page.execute!(
      {
        ops: [
          { op: 'set_meta', title: 'Treasury Brief v2', theme: { palette: 'blend' } },
          { op: 'upsert_wallet', id: 'w2', wallet: 'bob.eth', label: 'Reserve' },
          {
            op: 'upsert_block',
            block: { id: 'risk', type: 'defi-risk', title: 'Risk Check', walletId: 'all', showHealthySummary: true },
            index: 1,
          },
          { op: 'remove_block', blockId: 'holdings' },
          { op: 'reorder_blocks', blockIds: ['kpis', 'chains', 'risk', 'summary'] },
        ],
      },
      execOpts,
    )) as {
      pageId: string;
      revision: number;
      title: string;
      theme: { palette: string };
      wallets: Array<{ id: string; address: string; ensName?: string; label?: string }>;
      blockOutline: Array<{ id: string; type: string }>;
    };

    expect(patched.pageId).toBe(created.pageId);
    expect(patched.revision).toBe(2);
    expect(patched.title).toBe('Treasury Brief v2');
    expect(patched.theme.palette).toBe('blend');
    expect(patched.wallets).toHaveLength(2);
    expect(patched.wallets[1]).toEqual({
      id: 'w2',
      address: ADDR_B,
      ensName: 'bob.eth',
      label: 'Reserve',
    });
    expect(patched.blockOutline.map((b) => b.id)).toEqual(['kpis', 'chains', 'risk', 'summary']);

    // Verify 6th op: remove_wallet
    const patched2 = (await patchTools.patch_portfolio_page.execute!(
      {
        pageId: created.pageId,
        ops: [{ op: 'remove_wallet', walletId: 'w2' }],
      },
      execOpts,
    )) as { revision: number; wallets: Array<{ id: string }> };

    expect(patched2.revision).toBe(3);
    expect(patched2.wallets.map((w) => w.id)).toEqual(['w1']);

    // Emits refreshed ui_open_page_studio + page-draft card at latest revision
    const actions = emitted2.filter((e) => e.type === 'data-ui-action');
    expect(actions).toHaveLength(2);
    expect(actions[1]).toMatchObject({
      data: { name: 'ui_open_page_studio', args: { pageId: created.pageId, revision: 3 } },
    });
    const cards = emitted2.filter((e) => e.type === 'data-ui-card');
    expect(cards).toHaveLength(2);
    expect(cards[1]).toMatchObject({
      data: { cardType: 'page-draft', payload: expect.objectContaining({ revision: 3, walletCount: 1 }) },
    });
  });

  it('enforces strict actor isolation and rolls back invalid patches without mutating storage', async () => {
    const emittedOwner: AgentDataPart[] = [];
    const ownerTools = compileTools([createOrReplacePortfolioPageTool, patchPortfolioPageTool], {
      context: makeCtx(emittedOwner, {
        pageType: 'wallet',
        wallet: { address: ADDR_A, ensName: 'alice.eth' },
      }, 'anon-owner-1'),
    });

    const created = (await ownerTools.create_or_replace_portfolio_page.execute!(
      { templateId: 'defi-risk-audit', title: 'Owner Draft' },
      execOpts,
    )) as { pageId: string; revision: number };

    // Different anonymous actor MUST NOT read, patch, or replace owner's page
    const emittedIntruder: AgentDataPart[] = [];
    const intruderTools = compileTools([createOrReplacePortfolioPageTool, patchPortfolioPageTool], {
      context: makeCtx(emittedIntruder, {
        pageType: 'wallet',
        wallet: { address: ADDR_A, ensName: 'alice.eth' },
      }, 'anon-intruder-2'),
    });

    const badPatch = (await intruderTools.patch_portfolio_page.execute!(
      { pageId: created.pageId, ops: [{ op: 'set_meta', title: 'Hijacked' }] },
      execOpts,
    )) as { error: string };
    expect(badPatch.error).toContain('not found');

    const badReplace = (await intruderTools.create_or_replace_portfolio_page.execute!(
      { pageId: created.pageId, templateId: 'executive-overview', title: 'Hijacked' },
      execOpts,
    )) as { error: string };
    expect(badReplace.error).toContain('not found');
    expect(emittedIntruder.filter((e) => e.type === 'data-ui-action')).toHaveLength(0);

    // Validation rollback: invalid block referencing unknown walletId must NOT mutate stored revision
    const invalidPatch = (await ownerTools.patch_portfolio_page.execute!(
      {
        pageId: created.pageId,
        ops: [
          { op: 'set_meta', title: 'Should Roll Back' },
          {
            op: 'upsert_block',
            block: { id: 'bad-trend', type: 'trend-chart', walletId: 'missing_wallet' },
          },
        ],
      },
      execOpts,
    )) as { error: string; validationErrors?: string[] };

    expect(invalidPatch.error).toContain('validation failed');
    expect(invalidPatch.validationErrors?.join(' ')).toContain('missing_wallet');

    const unchanged = await store.getPageByIdForOwner(created.pageId, 'anon-owner-1');
    expect(unchanged?.revision).toBe(1);
    expect(unchanged?.title).toBe('Owner Draft');

    // Enforces max 6 ops cap on patch_portfolio_page
    await expect(
      ownerTools.patch_portfolio_page.execute!(
        {
          pageId: created.pageId,
          ops: Array.from({ length: 7 }, (_, i) => ({ op: 'set_meta', title: `T${i}` })),
        },
        execOpts,
      ),
    ).rejects.toBeInstanceOf(ToolInputValidationError);
  });

  it('replaces active draft with replaceActive, respects page quota, and invalidates cache when patching published pages', async () => {
    const emitted: AgentDataPart[] = [];
    const pageCtx: PortfolioPageContext = {
      pageType: 'wallet',
      wallet: { address: ADDR_A, ensName: 'alice.eth' },
    };
    const tools = compileTools([createOrReplacePortfolioPageTool, patchPortfolioPageTool], {
      context: makeCtx(emitted, pageCtx),
    });

    const first = (await tools.create_or_replace_portfolio_page.execute!(
      { templateId: 'executive-overview', title: 'Draft 1' },
      execOpts,
    )) as { pageId: string; slug: string };

    // Publish first page and verify patch invalidates cache
    await store.setPageVisibility(first.pageId, 'anon-owner-1', 'unlisted');
    await tools.patch_portfolio_page.execute!(
      { pageId: first.pageId, ops: [{ op: 'set_meta', title: 'Published v2' }] },
      execOpts,
    );
    expect(mocks.invalidatePortfolioPageCache).toHaveBeenCalledWith(first.slug);

    // replaceActive replaces activePageDraft cleanly in place
    const replaceTools = compileTools([createOrReplacePortfolioPageTool], {
      context: makeCtx(emitted, {
        ...pageCtx,
        activePageDraft: {
          pageId: first.pageId,
          slug: first.slug,
          revision: 3,
          visibility: 'unlisted',
          title: 'Published v2',
          theme: { palette: 'vivid' },
          wallets: [{ id: 'w1', address: ADDR_A }],
          blocks: [{ id: 'chains', type: 'chain-strata' }],
        },
      }),
    });
    const replaced = (await replaceTools.create_or_replace_portfolio_page.execute!(
      { replaceActive: true, templateId: 'defi-risk-audit', title: 'Replaced In Place' },
      execOpts,
    )) as { pageId: string; revision: number; title: string };
    expect(replaced.pageId).toBe(first.pageId);
    expect(replaced.revision).toBe(4);
    expect(replaced.title).toBe('Replaced In Place');

    // Fill quota (maxActivePages = 4) and verify graceful soft error on 5th page
    for (let i = 0; i < 3; i += 1) {
      await tools.create_or_replace_portfolio_page.execute!(
        { templateId: 'executive-overview', title: `Extra ${i}` },
        execOpts,
      );
    }
    const overQuota = (await tools.create_or_replace_portfolio_page.execute!(
      { templateId: 'executive-overview', title: 'Over Quota' },
      execOpts,
    )) as { error: string };
    expect(overQuota.error).toContain('Maximum of 4 active pages reached');
  });

  it('validates and emits ui_open_page_studio client tool action for open and close', async () => {
    const emitted: AgentDataPart[] = [];
    const tools = compileTools([uiOpenPageStudioTool], {
      context: makeCtx(emitted, { pageType: 'wallet' }),
    });

    const opened = await tools.ui_open_page_studio.execute!(
      { pageId: 'page-99', action: 'open', slug: 'abc123def456', revision: 2 },
      execOpts,
    );
    expect(opened).toContain('Opened Folio preview');

    const closed = await tools.ui_open_page_studio.execute!(
      { pageId: 'page-99', action: 'close' },
      execOpts,
    );
    expect(closed).toContain('Closed Folio preview');

    expect(
      emitted
        .filter((e) => e.type === 'data-ui-action')
        .map((e) => ({ name: e.data.name, action: e.data.args.action })),
    ).toEqual([
      { name: 'ui_open_page_studio', action: 'open' },
      { name: 'ui_open_page_studio', action: 'close' },
    ]);
  });

  it('auto-generates block and rule IDs and normalizes casing when composing v8 blocks via create and patch', async () => {
    const emitted: AgentDataPart[] = [];
    const tools = compileTools([createOrReplacePortfolioPageTool, patchPortfolioPageTool], {
      context: makeCtx(emitted, {
        pageType: 'wallet',
        wallet: { address: ADDR_A, ensName: 'alice.eth' },
      }),
    });

    const created = (await tools.create_or_replace_portfolio_page.execute!(
      {
        title: 'Treasury Desk',
        blocks: [
          { type: 'chain-strata', variant: 'layers' },
          {
            type: 'kpi-strip',
            metrics: [
              'total_net_worth',
              { metric: 'filtered_value', label: 'Base ETH', chain: 'BASE', category: 'eth' },
            ],
          },
          { type: 'allocation-breakdown', groupBy: 'category', display: 'bars', span: 'half' },
          {
            type: 'watchlist-rules',
            span: 'half',
            rules: [
              { label: 'Health floor', metric: 'lowest_health_factor', op: '>=', target: 1.5, severity: 'critical' },
              { label: 'Stable floor', metric: 'stablecoin_share', op: '>=', target: 15 },
            ],
          },
          { type: 'market-benchmark', symbols: ['$eth', 'btc', 'ETH'], span: 'half' },
          { type: 'activity-feed', chain: 'ETH', direction: 'in', limit: 6, span: 'half' },
        ],
      },
      execOpts,
    )) as {
      pageId: string;
      blockOutline: Array<{ id: string; type: string }>;
    };

    expect(created.pageId).toBeTruthy();
    expect(created.blockOutline.map((b) => b.type)).toEqual([
      'chain-strata',
      'kpi-strip',
      'allocation-breakdown',
      'watchlist-rules',
      'market-benchmark',
      'activity-feed',
    ]);
    expect(created.blockOutline.every((b) => /^[a-z0-9_-]{1,32}$/.test(b.id))).toBe(true);

    const saved = await store.getPageByIdForOwner(created.pageId, 'anon-owner-1');
    const rulesBlock = saved?.spec.blocks.find((b) => b.type === 'watchlist-rules');
    expect(rulesBlock && rulesBlock.type === 'watchlist-rules' ? rulesBlock.rules.map((r) => r.id) : []).toEqual([
      'rule_1',
      'rule_2',
    ]);
    const benchBlock = saved?.spec.blocks.find((b) => b.type === 'market-benchmark');
    expect(benchBlock && benchBlock.type === 'market-benchmark' ? benchBlock.symbols : []).toEqual([
      'ETH',
      'BTC',
    ]);

    // Patching with an omitted block ID generates a non-colliding ID automatically
    const patched = (await tools.patch_portfolio_page.execute!(
      {
        pageId: created.pageId,
        ops: [
          {
            op: 'upsert_block',
            block: {
              type: 'holdings-table',
              title: 'Stablecoin Ledger',
              category: 'stablecoin',
              excludeSymbols: ['$usdt'],
              sortBy: 'name',
            },
          },
        ],
      },
      execOpts,
    )) as { revision: number; blockOutline: Array<{ id: string; type: string }> };

    expect(patched.revision).toBe(2);
    expect(patched.blockOutline.at(-1)?.type).toBe('holdings-table');
    expect(patched.blockOutline.at(-1)?.id).toMatch(/^holdings_\d+$/);
  });

  it('builds Mode A Market Folios and Mode C Reusable Templates on /chat with wallets:[] and accepts zero-retry patch aliases', async () => {
    const emitted: AgentDataPart[] = [];
    const tools = compileTools([createOrReplacePortfolioPageTool, patchPortfolioPageTool], {
      context: makeCtx(emitted, { pageType: 'chat' }),
    });

    // Mode A: Pure Market Folio with wallets:[] (no error on /chat!)
    const market = (await tools.create_or_replace_portfolio_page.execute!(
      {
        title: 'ETH Spot Desk',
        theme: 'soft',
        wallets: [],
        blocks: [
          { type: 'token-chart', symbol: '$eth' },
          { type: 'market-benchmark', symbols: ['ETH', 'BTC', 'SOL'] },
        ],
      },
      execOpts,
    )) as { pageId: string; wallets: unknown[]; blockOutline: Array<{ type: string }> };

    expect(market.pageId).toBeTruthy();
    expect(market.wallets).toEqual([]);
    expect(market.blockOutline.map((b) => b.type)).toEqual(['token-chart', 'market-benchmark']);

    // Mode C: Privacy-First Reusable Template with wallets omitted on /chat
    const template = (await tools.create_or_replace_portfolio_page.execute!(
      {
        title: 'Aave & Morpho Guardrails',
        blocks: [
          {
            type: 'kpi-strip',
            metrics: [
              'total_net_worth',
              { metric: 'lowest_health_factor', protocols: ['Aave', 'Morpho'] },
            ],
          },
        ],
      },
      execOpts,
    )) as { pageId: string; wallets: unknown[] };
    expect(template.pageId).toBeTruthy();
    expect(template.wallets).toEqual([]);

    // Zero-retry patch handling: set_theme + flat palette + upsert_block with stringified ops
    const patched = (await tools.patch_portfolio_page.execute!(
      {
        pageId: market.pageId,
        ops: JSON.stringify([
          { op: 'set_theme', palette: 'fade' },
          { op: 'upsert_block', block: { type: 'token-chart', symbol: 'SOL', span: 'half' } },
        ]),
      },
      execOpts,
    )) as { revision: number; theme: { palette: string }; blockOutline: Array<{ type: string }> };

    expect(patched.revision).toBe(2);
    expect(patched.theme.palette).toBe('fade');
    expect(patched.blockOutline.map((b) => b.type)).toEqual([
      'token-chart',
      'market-benchmark',
      'token-chart',
    ]);
  });
});
