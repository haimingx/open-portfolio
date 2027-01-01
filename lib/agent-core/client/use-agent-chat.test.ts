import { describe, expect, it, vi } from 'vitest';
import type { AgentUIMessage } from '../types';
import {
  buildCompactChatRequestBody,
  createAgentTransport,
  createTransportBridge,
  extractCardsFromMessage,
  extractFollowupsFromMessages,
  extractLatestUserMessage,
} from './use-agent-chat';

function createSseResponse(sessionId: string): Response {
  const sse = [
    `data: ${JSON.stringify({ type: 'start', messageId: 'asst-1' })}\n\n`,
    `data: ${JSON.stringify({ type: 'text-start', id: 't1' })}\n\n`,
    `data: ${JSON.stringify({ type: 'text-delta', id: 't1', delta: 'OK' })}\n\n`,
    `data: ${JSON.stringify({ type: 'text-end', id: 't1' })}\n\n`,
    `data: ${JSON.stringify({ type: 'finish', finishReason: 'stop' })}\n\n`,
    'data: [DONE]\n\n',
  ].join('');
  return new Response(sse, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream',
      'x-vercel-ai-ui-message-stream': 'v1',
      'X-Agent-Session-Id': sessionId,
    },
  });
}

async function drainStream(stream: ReadableStream<unknown>): Promise<void> {
  const reader = stream.getReader();
  try {
    while (true) {
      const { done } = await reader.read();
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
}

describe('use-agent-chat compact payload helpers and transport', () => {
  it('extracts the latest user message across multiple text parts and skips trailing assistant turns', () => {
    const messages: AgentUIMessage[] = [
      {
        id: 'u-1',
        role: 'user',
        parts: [{ type: 'text', text: 'First prompt' }],
      },
      {
        id: 'a-1',
        role: 'assistant',
        parts: [{ type: 'text', text: 'First reply' }],
      },
      {
        id: 'u-2',
        role: 'user',
        parts: [
          { type: 'text', text: '  Line one' },
          { type: 'reasoning', text: 'ignored non-text' },
          { type: 'text', text: 'Line two  ' },
        ],
      },
      {
        id: 'a-2',
        role: 'assistant',
        parts: [{ type: 'text', text: 'Trailing assistant reply' }],
      },
    ];

    expect(extractLatestUserMessage(messages)).toEqual({
      id: 'u-2',
      text: 'Line one\nLine two',
    });

    expect(
      extractLatestUserMessage([
        { id: '', role: 'user', parts: [{ type: 'text', text: 'No id message' }] },
      ]),
    ).toEqual({ text: 'No id message' });

    expect(
      extractLatestUserMessage([
        { id: 'u-blank', role: 'user', parts: [{ type: 'text', text: '   ' }] },
      ]),
    ).toBeNull();
  });

  it('builds a compact request body without a messages[] array', () => {
    const body = buildCompactChatRequestBody({
      messages: [
        { id: 'u-1', role: 'user', parts: [{ type: 'text', text: 'Check risk' }] },
      ],
      extraBody: {
        sessionId: 'sess-123',
        pageContext: { pageType: 'wallet' },
        messages: [{ shouldBeStripped: true }],
      },
    });

    expect(body).toEqual({
      sessionId: 'sess-123',
      pageContext: { pageType: 'wallet' },
      message: { id: 'u-1', text: 'Check risk' },
    });
    expect('messages' in body).toBe(false);
  });

  it('sends only { sessionId?, message: { id, text }, pageContext? } on turn 1, turn 2+, and regenerate without re-uploading history', async () => {
    const sentPayloads: Array<Record<string, unknown>> = [];
    const sentRawSizes: number[] = [];
    const sessionIdsSeen: string[] = [];
    let focusShot: { kind: string; key: string } | null = { kind: 'token', key: 'eth:usdc' };

    const getPageContext = vi.fn(() => {
      const currentFocus = focusShot;
      focusShot = null;
      return currentFocus
        ? { page: 'demo', focused: currentFocus }
        : { page: 'demo' };
    });

    const bridge = createTransportBridge({
      sessionId: undefined,
      getPageContext,
      onSessionId: (id) => sessionIdsSeen.push(id),
      setSessionId: () => {},
    });

    const mockFetch: typeof fetch = async (_input, init) => {
      const raw = typeof init?.body === 'string' ? init.body : '';
      sentRawSizes.push(Buffer.byteLength(raw, 'utf8'));
      sentPayloads.push(JSON.parse(raw) as Record<string, unknown>);
      return createSseResponse('sess-compact-1');
    };

    const transport = createAgentTransport({
      endpoint: '/api/agent/chat',
      customFetch: mockFetch,
      bridge,
    });

    // Turn 1 (submit-message): no sessionId yet, one-shot pageContext consumed exactly once
    const turn1User: AgentUIMessage = {
      id: 'user-turn-1',
      role: 'user',
      parts: [{ type: 'text', text: 'Summarize holdings' }],
    };
    const stream1 = await transport.sendMessages({
      chatId: 'chat-local-1',
      messages: [turn1User],
      trigger: 'submit-message',
      messageId: undefined,
      abortSignal: undefined,
    });
    await drainStream(stream1);

    expect(getPageContext).toHaveBeenCalledTimes(1);
    expect(sessionIdsSeen).toEqual(['sess-compact-1']);
    expect(sentPayloads[0]).toEqual({
      pageContext: { page: 'demo', focused: { kind: 'token', key: 'eth:usdc' } },
      message: { id: 'user-turn-1', text: 'Summarize holdings' },
    });
    expect('messages' in sentPayloads[0]).toBe(false);
    expect('sessionId' in sentPayloads[0]).toBe(false);

    // Turn 2 (submit-message): client history now contains >150KB of prior tool/card JSON,
    // yet the POST body stays tiny (<1KB) and never sends messages[]
    const hugePriorAssistant: AgentUIMessage = {
      id: 'asst-turn-1',
      role: 'assistant',
      parts: [
        {
          type: 'data-ui-card',
          data: {
            cardId: 'card-heavy',
            cardType: 'heavy-table',
            payload: { rows: 'X'.repeat(160_000) },
          },
        },
        { type: 'text', text: 'Summary done.' },
      ],
    };
    const turn2User: AgentUIMessage = {
      id: 'user-turn-2',
      role: 'user',
      parts: [{ type: 'text', text: 'Now check debt risk' }],
    };
    const stream2 = await transport.sendMessages({
      chatId: 'chat-local-1',
      messages: [turn1User, hugePriorAssistant, turn2User],
      trigger: 'submit-message',
      messageId: undefined,
      abortSignal: undefined,
    });
    await drainStream(stream2);

    expect(getPageContext).toHaveBeenCalledTimes(2);
    expect(sentPayloads[1]).toEqual({
      sessionId: 'sess-compact-1',
      pageContext: { page: 'demo' },
      message: { id: 'user-turn-2', text: 'Now check debt risk' },
    });
    expect('messages' in sentPayloads[1]).toBe(false);
    expect(sentRawSizes[1]).toBeLessThan(1_000);

    // Retry (regenerate-message): client slices trailing failed assistant message and passes [..., turn2User]
    const stream3 = await transport.sendMessages({
      chatId: 'chat-local-1',
      messages: [turn1User, hugePriorAssistant, turn2User],
      trigger: 'regenerate-message',
      messageId: undefined,
      abortSignal: undefined,
    });
    await drainStream(stream3);

    expect(getPageContext).toHaveBeenCalledTimes(3);
    expect(sentPayloads[2]).toEqual({
      sessionId: 'sess-compact-1',
      pageContext: { page: 'demo' },
      message: { id: 'user-turn-2', text: 'Now check debt risk' },
    });
    expect('messages' in sentPayloads[2]).toBe(false);
  });

  it('extracts UI cards and latest followups cleanly', () => {
    const messages: AgentUIMessage[] = [
      {
        id: 'a-1',
        role: 'assistant',
        parts: [
          {
            type: 'data-ui-card',
            data: { cardId: 'c1', cardType: 'demo', payload: { ok: true } },
          },
          {
            type: 'data-followups',
            data: { suggestions: ['Next A', 'Next B'] },
          },
        ],
      },
    ];

    expect(extractCardsFromMessage(messages[0])).toEqual([
      { cardId: 'c1', cardType: 'demo', payload: { ok: true } },
    ]);
    expect(extractFollowupsFromMessages(messages)).toEqual(['Next A', 'Next B']);
  });
});
