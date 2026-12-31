import { generateText, streamText, wrapLanguageModel } from 'ai';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { describe, expect, it } from 'vitest';
import {
  createRepetitionGuardMiddleware,
  detectDegenerateRepetition,
} from './repetition-guard';

const MOCK_USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 20, text: 20, reasoning: undefined },
};

describe('detectDegenerateRepetition', () => {
  it('detects exact, hyphen-jittered, and CJK consecutive repetition loops', () => {
    const bnbLoop =
      'ETH: $160M - *Note: on BNB Chain, de-pegged de-pegged de-wrapped- de- de- de- de- de- de- de- de- de- de-';
    const bnbIdx = detectDegenerateRepetition(bnbLoop);
    expect(bnbIdx).not.toBeNull();
    expect(bnbLoop.slice(0, bnbIdx!).trimEnd()).toContain('ETH: $160M');
    expect(bnbLoop.slice(0, bnbIdx!)).not.toContain('de- de- de- de-');

    const jitterLoop = 'Summary: de- de- de - de- de- de - de- de- de- de-';
    expect(detectDegenerateRepetition(jitterLoop)).not.toBeNull();

    // Use Unicode escapes to exercise CJK repetition detection without raw CJK source literals.
    const cjkPrefix = '\u603b\u7ed3\uff1a\u8d44\u4ea7\u96c6\u4e2d\u5728\u4ee5\u592a\u574a\u3002';
    const cjkLoop = `${cjkPrefix}${'\u6b64\u5916'.repeat(9)}`;
    const cjkIdx = detectDegenerateRepetition(cjkLoop);
    expect(cjkIdx).not.toBeNull();
    expect(cjkLoop.slice(0, cjkIdx!)).toBe(cjkPrefix);
  });

  it('has zero false positives on financial bullets, Markdown tables, decimals, and 0x addresses', () => {
    const healthySamples = [
      [
        '- **BNB**: $4,272,152,849.72 (13.7%)',
        '- **ETH**: $1,980,410,120.11 (6.4%)',
        '- **USDC**: $950,000,000.00 (3.1%)',
        '- **USDT**: $820,000,000.00 (2.6%)',
      ].join('\n'),
      [
        '| Token | Chain | Amount | Value |',
        '|---|---|---|---|',
        '| ETH | Ethereum | 12.5000 | $20,362.25 |',
        '| USDC | Base | 10,000.00 | $10,000.00 |',
      ].join('\n'),
      'Small dust balance: 0.0000000000000001 ETH at 0x000000000000000000000000000000000000dead.',
      '------------------------------------------------------------',
    ];

    for (const sample of healthySamples) {
      expect(detectDegenerateRepetition(sample)).toBeNull();
    }
  });
});

describe('createRepetitionGuardMiddleware', () => {
  it('circuit-breaks chunk-split streaming repetition loops cleanly without throwing', async () => {
    const loopChunks = Array.from({ length: 24 }, () => [
      { type: 'text-delta' as const, id: 't1', delta: 'de' },
      { type: 'text-delta' as const, id: 't1', delta: '- ' },
    ]).flat();

    const rawModel = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'loop-stream',
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start', warnings: [] },
            { type: 'text-start', id: 't1' },
            { type: 'text-delta', id: 't1', delta: 'ETH: $160M on BNB Chain. ' },
            ...loopChunks,
            { type: 'text-end', id: 't1' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: MOCK_USAGE,
            },
          ],
        }),
      }),
    });

    const guarded = wrapLanguageModel({
      model: rawModel,
      middleware: createRepetitionGuardMiddleware(),
    });

    const result = streamText({ model: guarded, prompt: 'Summarize' });
    const fullText = await result.text;

    expect(fullText).toContain('ETH: $160M on BNB Chain.');
    // Stopped cleanly on the 8th repeat instead of emitting all 24 repeats
    const deMatches = fullText.match(/de-/g) ?? [];
    expect(deMatches.length).toBeLessThan(9);
  });

  it('trims degenerate tail in generateText and passes tool calls through untouched', async () => {
    const genModel = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'loop-gen',
      doGenerate: async () => ({
        content: [
          {
            type: 'text',
            text: 'ETH: $160M - *Note: on BNB Chain, de-pegged de-pegged de-wrapped- de- de- de- de- de- de- de- de- de- de-',
          },
        ],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: MOCK_USAGE,
        warnings: [],
      }),
    });

    const guardedGen = wrapLanguageModel({
      model: genModel,
      middleware: createRepetitionGuardMiddleware(),
    });
    const genRes = await generateText({ model: guardedGen, prompt: 'Summarize' });
    expect(genRes.text).toContain('ETH: $160M');
    expect(genRes.text).not.toContain('de- de- de-');

    const toolModel = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'tool-stream',
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start', warnings: [] },
            {
              type: 'tool-call',
              toolCallId: 'tc-1',
              toolName: 'lookup_price',
              input: JSON.stringify({ query: 'ETH' }),
            },
            {
              type: 'finish',
              finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
              usage: MOCK_USAGE,
            },
          ],
        }),
      }),
    });

    const guardedTool = wrapLanguageModel({
      model: toolModel,
      middleware: createRepetitionGuardMiddleware(),
    });
    const toolRes = streamText({ model: guardedTool, prompt: 'Price of ETH' });
    const toolCalls = await toolRes.toolCalls;
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].toolName).toBe('lookup_price');
  });
});
