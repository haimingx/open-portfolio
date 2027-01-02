import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { compileTools, type ToolContext } from '@/lib/agent-core';
import type { PortfolioPageContext } from '@/lib/portfolio-agent/context';
import { defiRisksTool } from './defi-risks';
import { inspectHoldingsTool } from './inspect-holdings';
import { createOrReplacePortfolioPageTool } from './page-builder';
import { recentTransfersTool } from './recent-transfers';
import { valueHistoryTool } from './value-history';
import { walletOverviewTool } from './wallet-overview';

function makeChatContext(): ToolContext<PortfolioPageContext> {
  return {
    actor: { kind: 'anonymous', anonId: 'anon-chat-ctx-test' },
    sessionId: 'sess-chat-ctx-1',
    pageContext: { pageType: 'chat' },
    services: {},
    abortSignal: new AbortController().signal,
    emitData: () => {},
  };
}

const EXEC_OPTS = { toolCallId: 'tc-chat-ctx', messages: [], context: {} };

describe('server tools under standalone chat context (no wallet open)', () => {
  it('degrades gracefully with helpful wallet-required errors instead of throwing', async () => {
    const tools = compileTools(
      [
        walletOverviewTool,
        inspectHoldingsTool,
        valueHistoryTool,
        defiRisksTool,
        recentTransfersTool,
        createOrReplacePortfolioPageTool,
      ],
      { context: makeChatContext() },
    );

    const overview = (await tools.get_wallet_overview.execute!({}, EXEC_OPTS)) as { error: string };
    expect(overview.error).toMatch(/No wallet specified/i);

    const holdings = (await tools.inspect_holdings.execute!({}, EXEC_OPTS)) as { error: string };
    expect(holdings.error).toMatch(/No wallet specified/i);

    const history = (await tools.get_value_history.execute!({}, EXEC_OPTS)) as { error: string };
    expect(history.error).toMatch(/No wallet specified/i);

    const risks = (await tools.analyze_defi_risks.execute!({}, EXEC_OPTS)) as { error: string };
    expect(risks.error).toMatch(/No wallet specified/i);

    const transfers = (await tools.get_recent_transfers.execute!({}, EXEC_OPTS)) as {
      error: string;
    };
    expect(transfers.error).toMatch(/No wallet specified/i);

    // On standalone /chat without an open wallet, creating a Folio without wallets succeeds
    // as a privacy-first reusable template (wallets: []) instead of forcing an error.
    const folio = (await tools.create_or_replace_portfolio_page.execute!(
      { templateId: 'executive-overview' },
      EXEC_OPTS,
    )) as { pageId?: string; wallets?: unknown[]; error?: string };
    expect(folio.error).toBeUndefined();
    expect(folio.pageId).toBeTruthy();
    expect(folio.wallets).toEqual([]);
  });
});
