import type { LanguageModelV4StreamPart, LanguageModelV4Usage } from '@ai-sdk/provider';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  InMemorySessionStore,
  createModelRegistry,
  type AgentStreamChunk,
} from '@/lib/agent-core';
import { createPortfolioAgentRuntime } from './agent';
import { buildPortfolioSystemPrompt } from './context';

const MOCK_USAGE: LanguageModelV4Usage = {
  inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};

function makeTextStream(text: string) {
  return {
    stream: simulateReadableStream<LanguageModelV4StreamPart>({
      chunks: [
        { type: 'stream-start', warnings: [] },
        { type: 'text-start', id: 't1' },
        { type: 'text-delta', id: 't1', delta: text },
        { type: 'text-end', id: 't1' },
        {
          type: 'finish',
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: MOCK_USAGE,
        },
      ],
    }),
  };
}

async function drainStream(stream: ReadableStream<AgentStreamChunk>): Promise<void> {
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

function extractSystemText(call: { prompt: ReadonlyArray<{ role: string; content: unknown }> }): string {
  const sys = call.prompt.find((m) => m.role === 'system');
  return typeof sys?.content === 'string' ? sys.content : '';
}

describe('createPortfolioAgentRuntime UTC date anchoring', () => {
  it('preserves staticSystem as prefix, places Current UTC date outside <page_context>, handles undefined pageContext, and rolls over at UTC midnight', async () => {
    let currentTime = new Date('2026-12-31T23:55:00.000Z');
    const mockModel = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'mock-gemma',
      doStream: async () => makeTextStream('Checked.'),
    });

    const runtime = createPortfolioAgentRuntime({
      modelRegistry: createModelRegistry([
        { id: 'mock-gemma', provider: 'mock', model: mockModel, capabilities: {} },
      ]),
      sessionStore: new InMemorySessionStore(),
      webSearchProvider: {
        search: async ({ query }) => ({ query, results: [] }),
      },
      now: () => currentTime,
    });

    const actor = { kind: 'anonymous' as const, anonId: 'anon-date-anchor' };
    const expectedStaticPrefix = buildPortfolioSystemPrompt();

    // 1. With wallet pageContext: staticSystem -> Current UTC date -> <page_context>
    const turn1 = await runtime.runTurn({
      actor,
      message: 'Latest ETH news?',
      pageContext: {
        pageType: 'wallet',
        wallet: { address: '0x00000000000000000000000000000000000000aa', ensName: 'alice.eth' },
      },
    });
    await drainStream(turn1.stream);
    await turn1.done;

    const sys1 = extractSystemText(mockModel.doStreamCalls[0]);
    expect(sys1.startsWith(`${expectedStaticPrefix}\n\nCurrent UTC date: 2026-12-31 (December 2026).`)).toBe(true);
    const dateIdx = sys1.indexOf('Current UTC date: 2026-12-31 (December 2026).');
    const pageCtxIdx = sys1.indexOf('<page_context>');
    expect(dateIdx).toBeGreaterThan(0);
    expect(pageCtxIdx).toBeGreaterThan(dateIdx);

    // 2. Without pageContext (undefined) after UTC midnight rollover: date advances cleanly and still anchors
    currentTime = new Date('2027-01-01T00:05:00.000Z');
    const turn2 = await runtime.runTurn({
      actor,
      message: 'Latest crypto market news?',
    });
    await drainStream(turn2.stream);
    await turn2.done;

    const sys2 = extractSystemText(mockModel.doStreamCalls[1]);
    expect(sys2).toBe(`${expectedStaticPrefix}\n\nCurrent UTC date: 2027-01-01 (January 2027).`);
    expect(sys2).not.toContain('<page_context>');
  });

  it('preserves UTC date injection alongside turn-level prepareStep overrides and final-step synthesis guard', async () => {
    let callCount = 0;
    const seenToolCounts: number[] = [];
    const mockModel = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'mock-gemma-steps',
      doStream: async (options) => {
        seenToolCounts.push(options.tools?.length ?? 0);
        callCount += 1;
        if (callCount === 1) {
          return {
            stream: simulateReadableStream<LanguageModelV4StreamPart>({
              chunks: [
                { type: 'stream-start', warnings: [] },
                {
                  type: 'tool-call',
                  toolCallId: 'tc-ws',
                  toolName: 'web_search',
                  input: JSON.stringify({ query: 'Ethereum latest news', recency: 'week' }),
                },
                {
                  type: 'finish',
                  finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
                  usage: MOCK_USAGE,
                },
              ],
            }),
          };
        }
        return makeTextStream('Synthesized answer.');
      },
    });

    const runtime = createPortfolioAgentRuntime({
      modelRegistry: createModelRegistry([
        { id: 'mock-gemma-steps', provider: 'mock', model: mockModel, capabilities: {} },
      ]),
      sessionStore: new InMemorySessionStore(),
      webSearchProvider: {
        search: async ({ query }) => ({
          query,
          asOfUtc: '2026-12-31',
          results: [
            {
              title: 'Ethereum Update',
              url: 'https://www.theblock.co/post/1',
              domain: 'theblock.co',
              summary: 'Summary text.',
              publishedAt: '2026-12-30',
            },
          ],
        }),
      },
      maxSteps: 2,
      now: () => new Date('2026-12-31T12:00:00.000Z'),
    });

    const turn = await runtime.runTurn({
      actor: { kind: 'anonymous', anonId: 'anon-steps' },
      message: 'Check Ethereum news',
      hooks: {
        prepareStep: ({ stepNumber }) =>
          stepNumber === 0 ? { activeTools: ['web_search'] } : undefined,
      },
    });
    await drainStream(turn.stream);
    await turn.done;

    // Step 0 respected turn hook activeTools: ['web_search']; Step 1 (final step of maxSteps=2) enforced activeTools: []
    expect(seenToolCounts).toEqual([1, 0]);
    for (const call of mockModel.doStreamCalls) {
      expect(extractSystemText(call)).toContain('Current UTC date: 2026-12-31 (December 2026).');
    }
  });

  it('uses 2400 maxOutputTokens for non-reasoning models and lifts to 4096 when reasoning is active', async () => {
    const nonReasoningModel = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'mock-standard',
      doStream: async () => makeTextStream('Standard reply.'),
    });
    const reasoningModel = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'mock-reasoning',
      doStream: async () => makeTextStream('Reasoned reply.'),
    });
    const explicitCapModel = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'mock-explicit-cap',
      doStream: async () => makeTextStream('Capped reply.'),
    });

    const noopSearch = { search: async ({ query }: { query: string }) => ({ query, results: [] }) };
    const actor = { kind: 'anonymous' as const, anonId: 'anon-budget' };

    const standardRuntime = createPortfolioAgentRuntime({
      modelRegistry: createModelRegistry([
        { id: 'mock-standard', provider: 'mock', model: nonReasoningModel, capabilities: {} },
      ]),
      sessionStore: new InMemorySessionStore(),
      webSearchProvider: noopSearch,
    });
    const t1 = await standardRuntime.runTurn({ actor, message: 'Standard budget' });
    await drainStream(t1.stream);
    await t1.done;
    expect(nonReasoningModel.doStreamCalls[0].maxOutputTokens).toBe(2400);
    expect(nonReasoningModel.doStreamCalls[0].reasoning).toBeUndefined();

    const reasoningRuntime = createPortfolioAgentRuntime({
      modelRegistry: createModelRegistry([
        {
          id: 'mock-reasoning',
          provider: 'mock',
          model: reasoningModel,
          capabilities: { reasoning: true },
          reasoningEffort: 'high',
        },
      ]),
      sessionStore: new InMemorySessionStore(),
      webSearchProvider: noopSearch,
    });
    const t2 = await reasoningRuntime.runTurn({ actor, message: 'Reasoning budget' });
    await drainStream(t2.stream);
    await t2.done;
    expect(reasoningModel.doStreamCalls[0].maxOutputTokens).toBe(4096);
    expect(reasoningModel.doStreamCalls[0].reasoning).toBe('high');

    const explicitCapRuntime = createPortfolioAgentRuntime({
      modelRegistry: createModelRegistry([
        {
          id: 'mock-explicit-cap',
          provider: 'mock',
          model: explicitCapModel,
          capabilities: { reasoning: true },
          reasoningEffort: 'high',
        },
      ]),
      sessionStore: new InMemorySessionStore(),
      webSearchProvider: noopSearch,
      maxOutputTokens: 1800,
    });
    const t3 = await explicitCapRuntime.runTurn({ actor, message: 'Explicit cap' });
    await drainStream(t3.stream);
    await t3.done;
    expect(explicitCapModel.doStreamCalls[0].maxOutputTokens).toBe(1800);
  });
});
