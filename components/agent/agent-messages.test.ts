import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  createCardRegistry,
  type AgentCardPart,
  type AgentMessageView,
  type AgentUIMessage,
  type CardRegistry,
} from '@/lib/agent-core/client';
import { AgentMessages } from './agent-messages';

const EMPTY_REGISTRY = createCardRegistry({});

const TEST_CARD_REGISTRY = createCardRegistry({
  'wallet-summary': ({ card }) =>
    createElement('div', { 'data-card-type': 'wallet-summary' }, card.title ?? 'Wallet Summary'),
  'holdings-list': ({ card }) =>
    createElement('div', { 'data-card-type': 'holdings-list' }, card.title ?? 'Holdings'),
  'value-trend': ({ card }) =>
    createElement('div', { 'data-card-type': 'value-trend' }, card.title ?? 'Value Trend'),
  'risk-alert': ({ card }) =>
    createElement('div', { 'data-card-type': 'risk-alert' }, card.title ?? 'Risk Alert'),
  'wallet-compare': ({ card }) =>
    createElement('div', { 'data-card-type': 'wallet-compare' }, card.title ?? 'Wallet Compare'),
  'page-draft': ({ card }) =>
    createElement('div', { 'data-card-type': 'page-draft' }, card.title ?? 'Portfolio Folio'),
  'web-sources': ({ card }) =>
    createElement('div', { 'data-card-type': 'web-sources' }, card.title ?? 'Web Sources'),
});

function makeView(
  id: string,
  role: 'user' | 'assistant',
  parts: AgentUIMessage['parts'],
  cards: AgentCardPart[] = [],
): AgentMessageView {
  return {
    message: { id, role, parts } as AgentUIMessage,
    cards,
  };
}

function renderMessages(
  messagesWithCards: AgentMessageView[],
  options?: {
    isStreaming?: boolean;
    status?: 'submitted' | 'streaming' | 'ready' | 'error';
    cardRegistry?: CardRegistry;
  },
): string {
  return renderToStaticMarkup(
    createElement(AgentMessages, {
      messagesWithCards,
      cardRegistry: options?.cardRegistry ?? EMPTY_REGISTRY,
      isStreaming: options?.isStreaming ?? false,
      status: options?.status,
    }),
  );
}

describe('AgentMessages single in-place Activity Trace & DSML defense', () => {
  it('shows live "Thinking\\u2026" inside ONE Activity Trace header while streaming and switches to "Thought" once prose arrives or streaming ends', () => {
    const userMsg = makeView('u1', 'user', [{ type: 'text', text: 'Audit my portfolio' }]);

    // 1. Live streaming reasoning: ONE collapsed Activity Trace with 6px pulse dot.
    const liveHtml = renderMessages(
      [
        userMsg,
        makeView('a1', 'assistant', [
          { type: 'reasoning', text: 'Checking chain allocations and Aave health factors.' },
        ]),
      ],
      { isStreaming: true, status: 'streaming' },
    );
    expect(liveHtml.match(/data-testid="agent-activity-trace"/g) ?? []).toHaveLength(1);
    expect(liveHtml).toContain('data-streaming="true"');
    expect(liveHtml).toContain('agent-trace-live');
    expect(liveHtml).toContain('agent-step-pulse-dot');
    expect(liveHtml).toContain('Thinking\u2026');
    expect(liveHtml).not.toContain('data-testid="agent-stream-dot"');
    expect(liveHtml).not.toContain('<details open');

    // 2. Answer text starts arriving while still streaming: Activity Trace settles to "Thought" and markdown gets Stage C trailing cursor.
    const answerStreamingHtml = renderMessages(
      [
        userMsg,
        makeView('a1', 'assistant', [
          { type: 'reasoning', text: 'Checking chain allocations and Aave health factors.' },
          { type: 'text', text: 'Your portfolio holds $10,600 across 2 chains.' },
        ]),
      ],
      { isStreaming: true, status: 'streaming' },
    );
    expect(answerStreamingHtml).toContain('<span class="agent-trace-label">Thought</span>');
    expect(answerStreamingHtml).not.toContain('Thinking\u2026');
    expect(answerStreamingHtml).toContain('<div class="agent-md" data-streaming="true">');
    expect(answerStreamingHtml).not.toContain('agent-trace-live');
    expect(answerStreamingHtml).not.toContain('data-testid="agent-stream-dot"');
    expect(answerStreamingHtml).not.toContain('agent-step-pulse-dot');
    expect(answerStreamingHtml).not.toContain('<details open');

    // 3. Streaming completes with reasoning as the last segment (e.g. aborted turn): shows "Thought".
    const completedHtml = renderMessages(
      [
        userMsg,
        makeView('a1', 'assistant', [
          { type: 'reasoning', text: 'Partial reasoning before stop.' },
        ]),
      ],
      { isStreaming: false, status: 'ready' },
    );
    expect(completedHtml).toContain('<span class="agent-trace-label">Thought</span>');
    expect(completedHtml).not.toContain('Thinking\u2026');
    expect(completedHtml).not.toContain('data-streaming="true"');
  });

  it('consolidates multi-step reasoning + retries into ONE single Activity Trace header with zero top-level warning when recovered', () => {
    const userMsg = makeView('u1', 'user', [{ type: 'text', text: 'Build ETH folio' }]);
    const fail1 = {
      type: 'tool-create_or_replace_portfolio_page',
      toolCallId: 'tc-f1',
      state: 'output-available',
      input: { title: 'ETH' },
      output: { error: 'Invalid ops' },
    } as unknown as AgentUIMessage['parts'][number];
    const fail2 = {
      type: 'tool-create_or_replace_portfolio_page',
      toolCallId: 'tc-f2',
      state: 'output-available',
      input: { title: 'ETH' },
      output: { error: 'Invalid block' },
    } as unknown as AgentUIMessage['parts'][number];
    const ok3 = {
      type: 'tool-create_or_replace_portfolio_page',
      toolCallId: 'tc-ok',
      state: 'output-available',
      input: { title: 'ETH Monitor' },
      output: { title: 'ETH Monitor', wallets: [], blockOutline: [{ id: 't1', type: 'token-chart' }] },
    } as unknown as AgentUIMessage['parts'][number];

    // Mid-stream reasoning #2 after completed tool: still ONE single Activity Trace updating in place to "Thinking…".
    const step2LiveHtml = renderMessages(
      [
        userMsg,
        makeView('a1', 'assistant', [
          { type: 'reasoning', text: 'First attempt.' },
          fail1,
          { type: 'reasoning', text: 'Fixing spec.' },
        ]),
      ],
      { isStreaming: true, status: 'streaming' },
    );
    expect(step2LiveHtml.match(/data-testid="agent-activity-trace"/g) ?? []).toHaveLength(1);
    expect(step2LiveHtml).toContain('<span class="agent-trace-label">Thinking\u2026</span>');
    expect(step2LiveHtml).not.toContain('data-testid="agent-stream-dot"');

    // Final settled turn after 2 retries + 1 success: ONE trace header "Built folio", ZERO warning badge, full chronological rail inside!
    const settledHtml = renderMessages(
      [
        userMsg,
        makeView('a1', 'assistant', [
          { type: 'reasoning', text: 'First attempt.' },
          fail1,
          { type: 'reasoning', text: 'Second attempt.' },
          fail2,
          { type: 'reasoning', text: 'Third attempt.' },
          ok3,
          { type: 'text', text: 'Built your live ETH Market Monitor Folio.' },
        ]),
      ],
      { isStreaming: false, status: 'ready' },
    );
    expect(settledHtml.match(/data-testid="agent-activity-trace"/g) ?? []).toHaveLength(1);
    expect(settledHtml).toContain('<span class="agent-trace-label">Built folio</span>');
    expect(settledHtml).not.toContain('data-testid="agent-tools-warning"');
    expect(settledHtml).toContain('agent-step-pill-retried');
    expect(settledHtml.match(/data-testid="agent-trace-thought"/g) ?? []).toHaveLength(3);
  });

  it('strips leaked DeepSeek DSML markup from assistant prose and suppresses empty DSML-only chunks', () => {
    const userMsg = makeView('u1', 'user', [{ type: 'text', text: 'Update folio' }]);
    const dsmlOnlyStreaming = renderMessages(
      [
        userMsg,
        makeView('a1', 'assistant', [
          {
            type: 'text',
            text: '< | DSML | function_calls>< | DSML | invoke name="patch_portfolio_page">< | DSML | parameter name="ops">[]</ | DSML | parameter></ | DSML | invoke></ | DSML | function_calls>',
          },
        ]),
      ],
      { isStreaming: true, status: 'streaming' },
    );
    expect(dsmlOnlyStreaming).not.toContain('DSML');
    expect(dsmlOnlyStreaming).not.toContain('class="agent-md"');
    // DSML-only chunk leaves waiting dot active rather than rendering empty Stage C prose
    expect(dsmlOnlyStreaming).toContain('data-testid="agent-stream-dot"');

    const mixedProse = renderMessages(
      [
        userMsg,
        makeView('a1', 'assistant', [
          {
            type: 'text',
            text: 'All set! <｜DSML｜calls><｜DSML｜invoke name="x"></｜DSML｜invoke></｜DSML｜calls>',
          },
        ]),
      ],
      { isStreaming: false, status: 'ready' },
    );
    expect(mixedProse).toContain('All set!');
    expect(mixedProse).not.toContain('DSML');
  });

  it('always renders settled trace on earlier historical assistant messages while a newer turn streams', () => {
    const html = renderMessages(
      [
        makeView('u1', 'user', [{ type: 'text', text: 'Turn 1' }]),
        makeView('a1', 'assistant', [
          { type: 'reasoning', text: 'Earlier turn reasoning.' },
        ]),
        makeView('u2', 'user', [{ type: 'text', text: 'Turn 2' }]),
        makeView('a2', 'assistant', [
          { type: 'reasoning', text: 'Current turn reasoning.' },
        ]),
      ],
      { isStreaming: true, status: 'streaming' },
    );

    expect(html.match(/<span class="agent-trace-label">Thought<\/span>/g) ?? []).toHaveLength(1);
    expect(html.match(/<span class="agent-trace-label">Thinking\u2026<\/span>/g) ?? []).toHaveLength(1);
  });
});

describe('AgentMessages chronological card ordering', () => {
  const toolPart = {
    type: 'tool-get_value_history',
    toolCallId: 'tc-trend-1',
    state: 'output-available',
    input: {},
    output: { pointsCount: 42 },
  } as unknown as AgentUIMessage['parts'][number];

  const webToolPart = {
    type: 'tool-web_search',
    toolCallId: 'tc-web-1',
    state: 'output-available',
    input: { query: 'Ethereum Pectra' },
    output: { count: 2 },
  } as unknown as AgentUIMessage['parts'][number];

  const trendCard: AgentCardPart = {
    cardId: 'card-trend-1',
    cardType: 'value-trend',
    title: 'Portfolio Value',
    payload: {},
  };

  const summaryCard: AgentCardPart = {
    cardId: 'card-summary-1',
    cardType: 'wallet-summary',
    title: 'Wallet Summary',
    payload: {},
  };

  const webSourcesCard: AgentCardPart = {
    cardId: 'card-sources-1',
    cardType: 'web-sources',
    title: 'Web Sources',
    payload: {},
  };

  it('renders single Activity Trace -> data cards -> SafeMarkdown answer -> web-sources citation card', () => {
    const html = renderMessages(
      [
        makeView('u1', 'user', [{ type: 'text', text: 'Summarize 7-day trend and latest news' }]),
        makeView(
          'a1',
          'assistant',
          [
            { type: 'reasoning', text: 'Fetch 7-day value curve and latest Ethereum context.' },
            { type: 'text', text: 'Checking 7-day valuation and recent updates.' },
            toolPart,
            webToolPart,
            { type: 'text', text: 'Net worth rose 4.2% over the past week alongside upgrade momentum.' },
          ],
          [webSourcesCard, summaryCard, trendCard],
        ),
      ],
      { isStreaming: false, status: 'ready', cardRegistry: TEST_CARD_REGISTRY },
    );

    const traceIdx = html.indexOf('data-testid="agent-activity-trace"');
    const thoughtIdx = html.indexOf('data-testid="agent-trace-thought"');
    const commentaryIdx = html.indexOf('data-testid="agent-commentary"');
    const summaryCardIdx = html.indexOf('data-card-type="wallet-summary"');
    const trendCardIdx = html.indexOf('data-card-type="value-trend"');
    const answerIdx = html.indexOf('class="agent-md"');
    const sourcesCardIdx = html.indexOf('data-card-type="web-sources"');

    expect(traceIdx).toBeGreaterThan(-1);
    expect(thoughtIdx).toBeGreaterThan(traceIdx);
    expect(commentaryIdx).toBeGreaterThan(thoughtIdx);
    expect(summaryCardIdx).toBeGreaterThan(commentaryIdx);
    expect(trendCardIdx).toBeGreaterThan(summaryCardIdx);
    expect(answerIdx).toBeGreaterThan(trendCardIdx);
    expect(sourcesCardIdx).toBeGreaterThan(answerIdx);
  });

  it('renders data cards above the Stage A pulsing dot and transitions to Stage C trailing cursor once prose arrives', () => {
    const userMsg = makeView('u1', 'user', [{ type: 'text', text: 'Check trend and news' }]);

    // 0. Immediately after submit (before assistant message exists): single Stage A pulsing dot.
    const submittedHtml = renderMessages([userMsg], { isStreaming: false, status: 'submitted' });
    expect(submittedHtml).toContain('data-testid="agent-stream-dot"');
    expect(submittedHtml).toContain('aria-label="Generating response"');
    expect(submittedHtml).not.toContain('agent-step-pulse-dot');

    // 1. Tools finished, cards emitted, answer text NOT started yet while streaming:
    //    data cards render immediately above the Stage A pulsing dot, while web-sources waits.
    const preAnswerHtml = renderMessages(
      [
        userMsg,
        makeView('a1', 'assistant', [toolPart, webToolPart], [trendCard, webSourcesCard]),
      ],
      { isStreaming: true, status: 'streaming', cardRegistry: TEST_CARD_REGISTRY },
    );

    const traceIdx = preAnswerHtml.indexOf('data-testid="agent-activity-trace"');
    const trendIdx = preAnswerHtml.indexOf('data-card-type="value-trend"');
    const waitDotIdx = preAnswerHtml.indexOf('data-testid="agent-stream-dot"');

    expect(traceIdx).toBeGreaterThan(-1);
    expect(trendIdx).toBeGreaterThan(traceIdx);
    expect(waitDotIdx).toBeGreaterThan(trendIdx);
    expect(preAnswerHtml).not.toContain('data-card-type="web-sources"');

    // 2. First answer text chunk arrives while still streaming -> Stage A dot clears, Stage C trailing cursor attaches, web-sources appears below prose.
    const streamingAnswerHtml = renderMessages(
      [
        userMsg,
        makeView(
          'a1',
          'assistant',
          [toolPart, webToolPart, { type: 'text', text: 'Portfolio value edged higher this week.' }],
          [trendCard, webSourcesCard],
        ),
      ],
      { isStreaming: true, status: 'streaming', cardRegistry: TEST_CARD_REGISTRY },
    );

    expect(streamingAnswerHtml).not.toContain('data-testid="agent-stream-dot"');
    expect(streamingAnswerHtml).toContain('<div class="agent-md" data-streaming="true">');
    expect(streamingAnswerHtml.indexOf('data-card-type="value-trend"')).toBeLessThan(
      streamingAnswerHtml.indexOf('class="agent-md"'),
    );
    expect(streamingAnswerHtml.indexOf('class="agent-md"')).toBeLessThan(
      streamingAnswerHtml.indexOf('data-card-type="web-sources"'),
    );

    // 3. Stream ends without answer text (e.g. stopped early) -> web-sources is still rendered.
    const stoppedHtml = renderMessages(
      [
        userMsg,
        makeView('a1', 'assistant', [webToolPart], [webSourcesCard]),
      ],
      { isStreaming: false, status: 'ready', cardRegistry: TEST_CARD_REGISTRY },
    );
    expect(stoppedHtml).toContain('data-card-type="web-sources"');
  });

  it('keeps web-sources visible on earlier historical turns while a newer turn streams', () => {
    const html = renderMessages(
      [
        makeView('u1', 'user', [{ type: 'text', text: 'Earlier news search' }]),
        makeView('a1', 'assistant', [webToolPart], [webSourcesCard]),
        makeView('u2', 'user', [{ type: 'text', text: 'Follow-up' }]),
        makeView('a2', 'assistant', [webToolPart], [webSourcesCard]),
      ],
      { isStreaming: true, status: 'streaming', cardRegistry: TEST_CARD_REGISTRY },
    );

    expect(html.match(/data-card-type="web-sources"/g) ?? []).toHaveLength(1);
  });

  it('suppresses intermediate portfolio-data cards on Folio build/edit turns while keeping Folio, web-sources, and Activity Trace', () => {
    const holdingsCard: AgentCardPart = {
      cardId: 'card-holdings-1',
      cardType: 'holdings-list',
      title: 'Holdings',
      payload: {},
    };
    const riskCard: AgentCardPart = {
      cardId: 'card-risk-1',
      cardType: 'risk-alert',
      title: 'DeFi Risk',
      payload: {},
    };
    const compareCard: AgentCardPart = {
      cardId: 'card-compare-1',
      cardType: 'wallet-compare',
      title: 'Compare',
      payload: {},
    };
    const folioCard: AgentCardPart = {
      cardId: 'card-folio-1',
      cardType: 'page-draft',
      title: 'Core Treasury Folio',
      payload: { pageId: 'p1', slug: 'abc123def456', revision: 1 },
    };

    const folioTurnHtml = renderMessages(
      [
        makeView('u1', 'user', [{ type: 'text', text: 'Build a Folio for vitalik.eth' }]),
        makeView(
          'a1',
          'assistant',
          [toolPart, webToolPart, { type: 'text', text: 'Built your Folio.' }],
          [summaryCard, holdingsCard, trendCard, riskCard, compareCard, folioCard, webSourcesCard],
        ),
      ],
      { isStreaming: false, status: 'ready', cardRegistry: TEST_CARD_REGISTRY },
    );

    expect(folioTurnHtml).toContain('data-card-type="page-draft"');
    expect(folioTurnHtml).toContain('data-card-type="web-sources"');
    expect(folioTurnHtml).toContain('data-testid="agent-activity-trace"');
    expect(folioTurnHtml).not.toContain('data-card-type="wallet-summary"');
    expect(folioTurnHtml).not.toContain('data-card-type="holdings-list"');
    expect(folioTurnHtml).not.toContain('data-card-type="value-trend"');
    expect(folioTurnHtml).not.toContain('data-card-type="risk-alert"');
    expect(folioTurnHtml).not.toContain('data-card-type="wallet-compare"');

    // Normal Q&A turns without a page-draft card preserve every data card unchanged.
    const qaTurnHtml = renderMessages(
      [
        makeView('u1', 'user', [{ type: 'text', text: 'Inspect vitalik.eth' }]),
        makeView(
          'a1',
          'assistant',
          [toolPart, { type: 'text', text: 'Summary below.' }],
          [summaryCard, holdingsCard, trendCard, riskCard],
        ),
      ],
      { isStreaming: false, status: 'ready', cardRegistry: TEST_CARD_REGISTRY },
    );

    expect(qaTurnHtml).toContain('data-card-type="wallet-summary"');
    expect(qaTurnHtml).toContain('data-card-type="holdings-list"');
    expect(qaTurnHtml).toContain('data-card-type="value-trend"');
    expect(qaTurnHtml).toContain('data-card-type="risk-alert"');
  });
});
