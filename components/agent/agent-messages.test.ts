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
  'value-trend': ({ card }) =>
    createElement('div', { 'data-card-type': 'value-trend' }, card.title ?? 'Value Trend'),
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

describe('AgentMessages reasoning status label transitions', () => {
  it('shows live "Thinking\\u2026" on a trailing reasoning segment while streaming and switches to "Thought" once answer text arrives or streaming ends', () => {
    const userMsg = makeView('u1', 'user', [{ type: 'text', text: 'Audit my portfolio' }]);

    // 1. Live streaming reasoning (trailing segment before answer or tools): collapsed by default with live indicator.
    const liveHtml = renderMessages(
      [
        userMsg,
        makeView('a1', 'assistant', [
          { type: 'reasoning', text: 'Checking chain allocations and Aave health factors.' },
        ]),
      ],
      { isStreaming: true, status: 'streaming' },
    );
    expect(liveHtml).toContain('data-testid="agent-reasoning"');
    expect(liveHtml).toContain('data-streaming="true"');
    expect(liveHtml).toContain('agent-reasoning-live');
    expect(liveHtml).toContain('agent-tools-dot');
    expect(liveHtml).toContain('<span>Thinking\u2026</span>');
    expect(liveHtml).not.toContain('<span>Thought</span>');
    expect(liveHtml).not.toContain('<details open');

    // 2. Answer text starts arriving while still streaming: reasoning flips to "Thought".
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
    expect(answerStreamingHtml).toContain('<span>Thought</span>');
    expect(answerStreamingHtml).not.toContain('Thinking\u2026');
    expect(answerStreamingHtml).not.toContain('data-streaming="true"');
    expect(answerStreamingHtml).not.toContain('agent-reasoning-live');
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
    expect(completedHtml).toContain('<span>Thought</span>');
    expect(completedHtml).not.toContain('Thinking\u2026');
    expect(completedHtml).not.toContain('data-streaming="true"');
  });

  it('handles multi-step tool calls with multiple reasoning segments cleanly without duplicate streaming indicators', () => {
    const userMsg = makeView('u1', 'user', [{ type: 'text', text: 'Check ETH price and risks' }]);
    const completedToolPart = {
      type: 'tool-get_token_price',
      toolCallId: 'tc-1',
      state: 'output-available',
      input: { query: 'ETH' },
      output: { symbol: 'ETH', priceUsd: 2450 },
    } as unknown as AgentUIMessage['parts'][number];

    // Mid-stream step 2: reasoning #1 is completed ("Thought"), tool finished, reasoning #2 is live ("Thinking...").
    const step2LiveHtml = renderMessages(
      [
        userMsg,
        makeView('a1', 'assistant', [
          { type: 'reasoning', text: 'First, fetch the live ETH price.' },
          completedToolPart,
          { type: 'reasoning', text: 'Now cross-check ETH price against collateral health.' },
        ]),
      ],
      { isStreaming: true, status: 'streaming' },
    );

    const thoughtMatches = step2LiveHtml.match(/<span>Thought<\/span>/g) ?? [];
    const thinkingMatches = step2LiveHtml.match(/<span>Thinking\u2026<\/span>/g) ?? [];
    expect(thoughtMatches).toHaveLength(1);
    expect(thinkingMatches).toHaveLength(1);
    // Active trailing reasoning suppresses the secondary "Synthesizing findings..." shimmer.
    expect(step2LiveHtml).not.toContain('agent-synthesizing-indicator');

    // Final answer arrives: both reasoning segments show "Thought".
    const step2DoneHtml = renderMessages(
      [
        userMsg,
        makeView('a1', 'assistant', [
          { type: 'reasoning', text: 'First, fetch the live ETH price.' },
          completedToolPart,
          { type: 'reasoning', text: 'Now cross-check ETH price against collateral health.' },
          { type: 'text', text: 'ETH is $2,450 and Aave collateral stays healthy.' },
        ]),
      ],
      { isStreaming: false, status: 'ready' },
    );
    expect(step2DoneHtml.match(/<span>Thought<\/span>/g) ?? []).toHaveLength(2);
    expect(step2DoneHtml).not.toContain('Thinking\u2026');
    expect(step2DoneHtml).not.toContain('data-streaming="true"');
  });

  it('always renders "Thought" on earlier historical assistant messages while a newer turn streams', () => {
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

    expect(html.match(/<span>Thought<\/span>/g) ?? []).toHaveLength(1);
    expect(html.match(/<span>Thinking\u2026<\/span>/g) ?? []).toHaveLength(1);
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
    title: '7-Day Value Trend',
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

  it('renders pre-answer timeline -> data cards -> SafeMarkdown answer -> web-sources citation card', () => {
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

    const reasoningIdx = html.indexOf('data-testid="agent-reasoning"');
    const commentaryIdx = html.indexOf('data-testid="agent-commentary"');
    const toolsIdx = html.indexOf('data-testid="agent-tools-details"');
    const summaryCardIdx = html.indexOf('data-card-type="wallet-summary"');
    const trendCardIdx = html.indexOf('data-card-type="value-trend"');
    const answerIdx = html.indexOf('class="agent-md"');
    const sourcesCardIdx = html.indexOf('data-card-type="web-sources"');

    expect(reasoningIdx).toBeGreaterThan(-1);
    expect(commentaryIdx).toBeGreaterThan(reasoningIdx);
    expect(toolsIdx).toBeGreaterThan(commentaryIdx);
    expect(summaryCardIdx).toBeGreaterThan(toolsIdx);
    expect(trendCardIdx).toBeGreaterThan(summaryCardIdx);
    expect(answerIdx).toBeGreaterThan(trendCardIdx);
    expect(sourcesCardIdx).toBeGreaterThan(answerIdx);
  });

  it('renders data cards above the synthesizing shimmer and defers web-sources until answer text arrives during streaming', () => {
    const userMsg = makeView('u1', 'user', [{ type: 'text', text: 'Check trend and news' }]);

    // 1. Tools finished, cards emitted, answer text NOT started yet while streaming:
    //    data cards render immediately above "Synthesizing findings…", while web-sources waits.
    const preAnswerHtml = renderMessages(
      [
        userMsg,
        makeView('a1', 'assistant', [toolPart, webToolPart], [trendCard, webSourcesCard]),
      ],
      { isStreaming: true, status: 'streaming', cardRegistry: TEST_CARD_REGISTRY },
    );

    const toolsIdx = preAnswerHtml.indexOf('data-testid="agent-tools-details"');
    const trendIdx = preAnswerHtml.indexOf('data-card-type="value-trend"');
    const synthIdx = preAnswerHtml.indexOf('data-testid="agent-synthesizing-indicator"');

    expect(toolsIdx).toBeGreaterThan(-1);
    expect(trendIdx).toBeGreaterThan(toolsIdx);
    expect(synthIdx).toBeGreaterThan(trendIdx);
    expect(preAnswerHtml).not.toContain('data-card-type="web-sources"');

    // 2. First answer text chunk arrives while still streaming -> web-sources appears below prose.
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

    expect(streamingAnswerHtml).not.toContain('data-testid="agent-synthesizing-indicator"');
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
});
