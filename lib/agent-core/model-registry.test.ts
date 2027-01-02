import { generateText, streamText } from 'ai';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_AI_MODEL,
  REASONING_EFFORT_LEVELS,
  createModelRegistry,
  createModelRegistryFromEnv,
  createResilientSseFetch,
  parseReasoningEffort,
  wrapWithReasoningMiddleware,
  type ModelSpec,
} from './model-registry';
import { createAgentRuntime, formatSafeStreamError } from './runtime';
import { InMemorySessionStore } from './session-store';

function mockSpec(id: string, provider = 'mock', reasoning = false): ModelSpec {
  return {
    id,
    provider,
    model: new MockLanguageModelV4({ provider, modelId: id }),
    capabilities: { reasoning, structuredOutput: true },
  };
}

describe('createModelRegistry', () => {
  it('resolves slots and explicit model ids and falls back optional slots to default', () => {
    const primary = mockSpec('custom:primary', 'custom');
    const thinker = mockSpec('custom:thinker', 'custom', true);
    const registry = createModelRegistry({
      models: [primary, thinker],
      slots: { default: primary.id, reasoning: thinker.id },
    });

    expect(registry.resolve()).toBe(primary);
    expect(registry.resolve('default')).toBe(primary);
    expect(registry.resolve('fast')).toBe(primary);
    expect(registry.resolve('reasoning')).toBe(thinker);
    expect(registry.resolve('custom:thinker')).toBe(thinker);
    expect(registry.list()).toEqual([primary, thinker]);
  });

  it('accepts a plain array of ModelSpecs using the first model as default', () => {
    const first = mockSpec('m1');
    const second = mockSpec('m2');
    const registry = createModelRegistry([first, second]);

    expect(registry.resolve()).toBe(first);
    expect(registry.resolve('m2')).toBe(second);
  });

  it('throws on empty list, duplicate ids, invalid slot target, or unknown lookup', () => {
    expect(() => createModelRegistry([])).toThrow(/at least one/i);
    expect(() => createModelRegistry([mockSpec('dup'), mockSpec('dup')])).toThrow(/Duplicate/);
    expect(() =>
      createModelRegistry({ models: [mockSpec('a')], slots: { fast: 'missing' } }),
    ).toThrow(/unknown model id/i);

    const registry = createModelRegistry([mockSpec('a')]);
    expect(() => registry.resolve('nonexistent')).toThrow(/Unknown model/);
  });
});

describe('createModelRegistryFromEnv', () => {
  it('falls back fast and reasoning slots to DEFAULT_AI_MODEL with no phantom model or reasoningEffort when env is omitted', () => {
    const registry = createModelRegistryFromEnv({});

    const defaultSpec = registry.resolve('default');
    const fastSpec = registry.resolve('fast');
    const reasoningSpec = registry.resolve('reasoning');

    expect(defaultSpec.id).toBe(DEFAULT_AI_MODEL);
    expect(fastSpec.id).toBe(DEFAULT_AI_MODEL);
    expect(reasoningSpec.id).toBe(DEFAULT_AI_MODEL);
    expect(defaultSpec.reasoningEffort).toBeUndefined();
    expect(fastSpec.reasoningEffort).toBeUndefined();
    expect(reasoningSpec.reasoningEffort).toBeUndefined();
    expect(defaultSpec.capabilities.reasoning).toBeUndefined();
    expect(reasoningSpec.capabilities.reasoning).toBeUndefined();
    // Per-slot ModelSpecs remain distinct objects even when they share one modelId.
    expect(defaultSpec).not.toBe(reasoningSpec);
    expect(defaultSpec).not.toBe(fastSpec);
    // list() deduplicates shared modelIds cleanly.
    expect(registry.list().map((m) => m.id)).toEqual([DEFAULT_AI_MODEL]);
  });

  it('honors custom AI_* environment variables and supports injecting extra provider models', () => {
    const extra = mockSpec('google:gemini-2.5-pro', 'google', true);
    const registry = createModelRegistryFromEnv(
      {
        AI_BASE_URL: 'https://gateway.example.com/v1',
        AI_API_KEY: 'test-key',
        AI_MODEL: 'my-default',
        AI_FAST_MODEL: 'my-fast',
        AI_REASONING_MODEL: 'my-reasoner',
      },
      { providerName: 'adaption', extraModels: [extra] },
    );

    expect(registry.resolve('default').id).toBe('my-default');
    expect(registry.resolve('default').provider).toBe('adaption');
    expect(registry.resolve('default').capabilities.reasoning).toBeUndefined();
    expect(registry.resolve('fast').id).toBe('my-fast');
    expect(registry.resolve('reasoning').id).toBe('my-reasoner');
    expect(registry.resolve('reasoning').capabilities.reasoning).toBe(true);
    expect(registry.resolve('reasoning').reasoningEffort).toBeUndefined();
    expect(registry.resolve('google:gemini-2.5-pro')).toBe(extra);
    expect(registry.list()).toHaveLength(4);
  });

  it('validates AI_REASONING_EFFORT whitelist, ignores blank values, and rejects invalid values', () => {
    expect(parseReasoningEffort(undefined)).toBeUndefined();
    expect(parseReasoningEffort('')).toBeUndefined();
    expect(parseReasoningEffort('   ')).toBeUndefined();

    for (const level of REASONING_EFFORT_LEVELS) {
      expect(parseReasoningEffort(level)).toBe(level);
      expect(parseReasoningEffort(`  ${level.toUpperCase()}  `)).toBe(level);
    }

    expect(() => parseReasoningEffort('turbo')).toThrow(/Invalid AI_REASONING_EFFORT/i);
    expect(() =>
      createModelRegistryFromEnv({ AI_MODEL: 'deepseek-v4.1-flash-1017', AI_REASONING_EFFORT: 'ultra' }),
    ).toThrow(/Invalid AI_REASONING_EFFORT/i);
  });

  it('attaches reasoningEffort and capabilities.reasoning cleanly while keeping per-slot specs distinct when sharing a modelId', () => {
    const highRegistry = createModelRegistryFromEnv({
      AI_MODEL: 'deepseek-v4.1-flash-1017',
      AI_REASONING_EFFORT: 'high',
    });
    const highDefault = highRegistry.resolve('default');
    const highFast = highRegistry.resolve('fast');
    const highReasoning = highRegistry.resolve('reasoning');

    expect(highDefault.id).toBe('deepseek-v4.1-flash-1017');
    expect(highDefault.reasoningEffort).toBe('high');
    expect(highDefault.capabilities.reasoning).toBe(true);
    expect(highReasoning.id).toBe('deepseek-v4.1-flash-1017');
    expect(highReasoning.reasoningEffort).toBe('high');
    expect(highReasoning.capabilities.reasoning).toBe(true);
    expect(highFast.id).toBe('deepseek-v4.1-flash-1017');
    expect(highFast.reasoningEffort).toBeUndefined();
    expect(highFast.capabilities.reasoning).toBeUndefined();
    expect(highDefault).not.toBe(highReasoning);
    expect(highRegistry.list().map((m) => m.id)).toEqual(['deepseek-v4.1-flash-1017']);

    const noneRegistry = createModelRegistryFromEnv({
      AI_MODEL: 'deepseek-v4.1-flash-1017',
      AI_REASONING_EFFORT: 'none',
    });
    expect(noneRegistry.resolve('default').reasoningEffort).toBe('none');
    expect(noneRegistry.resolve('default').capabilities.reasoning).toBe(false);
    expect(noneRegistry.resolve('reasoning').reasoningEffort).toBe('none');
    expect(noneRegistry.resolve('reasoning').capabilities.reasoning).toBe(false);

    // Explicit AI_REASONING_MODEL matching AI_MODEL keeps default non-reasoning and reasoning capable.
    const sameIdExplicit = createModelRegistryFromEnv({
      AI_MODEL: 'shared-model',
      AI_REASONING_MODEL: 'shared-model',
    });
    expect(sameIdExplicit.resolve('default')).not.toBe(sameIdExplicit.resolve('reasoning'));
    expect(sameIdExplicit.resolve('default').capabilities.reasoning).toBeUndefined();
    expect(sameIdExplicit.resolve('reasoning').capabilities.reasoning).toBe(true);
  });

  it('serializes reasoning_effort in the outgoing OpenAI-compatible JSON body ONLY when AI_REASONING_EFFORT is configured', async () => {
    const sseOk = () =>
      makeChunkedSseResponse([
        'data: {"id":"gen-wire","object":"chat.completion.chunk","model":"test","choices":[{"index":0,"finish_reason":null,"delta":{"role":"assistant","content":"OK"}}]}\n\n',
        'data: {"id":"gen-wire","object":"chat.completion.chunk","model":"test","choices":[{"index":0,"finish_reason":"stop","delta":{}}]}\n\n',
        'data: [DONE]\n\n',
      ]);

    const runAndCaptureBody = async (
      env: Record<string, string | undefined>,
    ): Promise<Record<string, unknown>> => {
      let capturedBody: Record<string, unknown> | undefined;
      const mockFetch: typeof fetch = vi.fn(async (_input, init) => {
        capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return sseOk();
      });

      const registry = createModelRegistryFromEnv(env, { fetch: mockFetch });
      const runtime = createAgentRuntime({
        modelRegistry: registry,
        sessionStore: new InMemorySessionStore(),
        staticSystem: 'Test wire format.',
      });

      const turn = await runtime.runTurn({
        actor: { kind: 'anonymous', anonId: 'anon-wire' },
        message: 'Check holdings',
      });
      const reader = turn.stream.getReader();
      while (!(await reader.read()).done) {
        // drain stream
      }
      await turn.done;

      expect(capturedBody).toBeDefined();
      return capturedBody!;
    };

    // Unset AI_REASONING_EFFORT: zero reasoning_effort key on the wire (100% safe for gpt-4o / llama-3.3).
    const nonReasoningBody = await runAndCaptureBody({
      AI_BASE_URL: 'https://mock.openai.test/v1',
      AI_API_KEY: 'test-key',
      AI_MODEL: 'gpt-4o',
    });
    expect(nonReasoningBody.model).toBe('gpt-4o');
    expect('reasoning_effort' in nonReasoningBody).toBe(false);

    // Blank AI_REASONING_EFFORT: also omitted cleanly.
    const blankEffortBody = await runAndCaptureBody({
      AI_BASE_URL: 'https://mock.openai.test/v1',
      AI_API_KEY: 'test-key',
      AI_MODEL: 'llama-3.3-70b',
      AI_REASONING_EFFORT: '   ',
    });
    expect('reasoning_effort' in blankEffortBody).toBe(false);

    // Configured AI_REASONING_EFFORT=high: sends reasoning_effort: "high" cleanly.
    const highEffortBody = await runAndCaptureBody({
      AI_BASE_URL: 'https://mock.adaption.test/v1',
      AI_API_KEY: 'test-key',
      AI_MODEL: 'deepseek-v4.1-flash-1017',
      AI_REASONING_EFFORT: 'high',
    });
    expect(highEffortBody.model).toBe('deepseek-v4.1-flash-1017');
    expect(highEffortBody.reasoning_effort).toBe('high');

    // Configured AI_REASONING_EFFORT=none: explicitly sends reasoning_effort: "none".
    const noneEffortBody = await runAndCaptureBody({
      AI_BASE_URL: 'https://mock.adaption.test/v1',
      AI_API_KEY: 'test-key',
      AI_MODEL: 'deepseek-v4.1-flash-1017',
      AI_REASONING_EFFORT: 'none',
    });
    expect(noneEffortBody.reasoning_effort).toBe('none');
  });
});

const MOCK_USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 12, text: 12, reasoning: undefined },
};

describe('wrapWithReasoningMiddleware', () => {
  it('strips empty <thought> </thought> across chunk boundaries in streamText and yields clean text', async () => {
    const rawModel = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'gemma-test',
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start', warnings: [] },
            { type: 'text-start', id: 't1' },
            { type: 'text-delta', id: 't1', delta: '<tho' },
            { type: 'text-delta', id: 't1', delta: 'ught> ' },
            { type: 'text-delta', id: 't1', delta: '</tho' },
            { type: 'text-delta', id: 't1', delta: 'ught>The portfolio shows...' },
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

    const wrapped = wrapWithReasoningMiddleware(rawModel);
    const result = streamText({ model: wrapped, prompt: 'Check portfolio' });

    const textParts: string[] = [];
    const reasoningParts: string[] = [];
    for await (const part of result.fullStream) {
      if (part.type === 'text-delta') textParts.push(part.text);
      if (part.type === 'reasoning-delta') reasoningParts.push(part.text);
    }

    expect(textParts.join('')).toBe('The portfolio shows...');
    expect(textParts.join('')).not.toContain('<thought>');
    expect(reasoningParts.join('').trim()).toBe('');
  });

  it('extracts non-empty <thought> and <think> blocks into reasoning parts in both streamText and generateText', async () => {
    const thoughtStreamModel = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'gemma-thought',
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start', warnings: [] },
            { type: 'text-start', id: 't1' },
            { type: 'text-delta', id: 't1', delta: '<tho' },
            { type: 'text-delta', id: 't1', delta: 'ught>Checking Base positions</thought>' },
            { type: 'text-delta', id: 't1', delta: 'The portfolio shows Base exposure.' },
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

    const streamRes = streamText({
      model: wrapWithReasoningMiddleware(thoughtStreamModel),
      prompt: 'Check Base',
    });
    expect(await streamRes.reasoningText).toBe('Checking Base positions');
    expect(await streamRes.text).toBe('The portfolio shows Base exposure.');

    const thinkGenModel = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'qwen-think',
      doGenerate: async () => ({
        content: [{ type: 'text', text: '<think>Step 1</think>Done.' }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: MOCK_USAGE,
        warnings: [],
      }),
    });

    const genRes = await generateText({
      model: wrapWithReasoningMiddleware(thinkGenModel),
      prompt: 'Summarize',
    });
    expect(genRes.reasoningText).toBe('Step 1');
    expect(genRes.text).toBe('Done.');
  });

  it('chains reasoning extraction before the repetition guard on clean text output', async () => {
    const loopAfterThought = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'gemma-thought-loop',
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start', warnings: [] },
            { type: 'text-start', id: 't1' },
            { type: 'text-delta', id: 't1', delta: '<thought>Checking BNB</thought>' },
            { type: 'text-delta', id: 't1', delta: 'BNB exposure is $160M. ' },
            ...Array.from({ length: 18 }, () => ({
              type: 'text-delta' as const,
              id: 't1',
              delta: 'de- ',
            })),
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

    const streamRes = streamText({
      model: wrapWithReasoningMiddleware(loopAfterThought),
      prompt: 'Check BNB',
    });
    expect(await streamRes.reasoningText).toBe('Checking BNB');
    const cleanText = await streamRes.text;
    expect(cleanText).toContain('BNB exposure is $160M.');
    expect((cleanText.match(/de-/g) ?? []).length).toBeLessThan(9);
  });
});

function makeChunkedSseResponse(parts: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(encoder.encode(part));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  });
}

describe('createResilientSseFetch', () => {
  it('drops spurious post-stop provider_error frame (even split across chunks and without trailing blank line) so streamText completes cleanly', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const ssePayload = [
        'data: {"id":"gen-1","object":"chat.completion.chunk","model":"gemma-4-31b-it","choices":[{"index":0,"finish_reason":null,"delta":{"role":"assistant","content":"Total value is $7.78."}}]}\n\n',
        'data: {"id":"gen-1","object":"chat.completion.chunk","model":"gemma-4-31b-it","choices":[{"index":0,"finish_reason":"stop","delta":{}}]}\n\n',
        // Split spurious trailing error across chunks with no final \n\n (exact Adaption gen-* behavior)
        'data: {"id":"gen-1","object":"chat.completion.chunk","model":"gemma-4-31b-it","error":{"message":"The model provider did not return a valid completion","type":"api_error","code":"provider_error","param":null},',
        '"choices":[{"index":0,"delta":{},"finish_reason":"error"}]}',
      ];

      const mockFetch: typeof fetch = vi.fn(async () => makeChunkedSseResponse(ssePayload));
      const registry = createModelRegistryFromEnv(
        { AI_BASE_URL: 'https://mock.adaption.test/v1', AI_API_KEY: 'test', AI_MODEL: 'gemma-4-31b-it' },
        { fetch: mockFetch },
      );

      const errors: unknown[] = [];
      const result = streamText({
        model: registry.resolve('default').model,
        prompt: 'Summarize Ethereum holdings',
        onError: ({ error }) => {
          errors.push(error);
        },
      });

      expect(await result.text).toBe('Total value is $7.78.');
      expect(await result.finishReason).toBe('stop');
      expect(errors).toEqual([]);
      expect(warnSpy).toHaveBeenCalledWith(
        '[agent-core] dropped spurious post-finish provider error frame',
        { id: 'gen-1', code: 'provider_error' },
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('drops spurious provider_error frame arriving after finish_reason tool_calls', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const mockFetch: typeof fetch = vi.fn(async () =>
        makeChunkedSseResponse([
          'data: {"id":"gen-2","choices":[{"index":0,"finish_reason":"tool_calls","delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"inspect","arguments":"{}"}}]}}]}\n\n',
          'data: {"id":"gen-2","error":{"message":"provider_error","code":"provider_error"},"choices":[{"index":0,"delta":{},"finish_reason":"error"}]}\n\n',
          'data: [DONE]\n\n',
        ]),
      );

      const resilient = createResilientSseFetch(mockFetch);
      const res = await resilient('https://mock.adaption.test/v1/chat/completions');
      const body = await res.text();

      expect(body).toContain('"finish_reason":"tool_calls"');
      expect(body).not.toContain('provider_error');
      expect(body).toContain('data: [DONE]');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('preserves genuine pre-finish provider errors untouched and leaves non-SSE responses unmodified', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const preFinishFetch: typeof fetch = vi.fn(async () =>
        makeChunkedSseResponse([
          'data: {"id":"gen-3","choices":[{"index":0,"finish_reason":null,"delta":{"content":"Partial..."}}]}\n\n',
          'data: {"id":"gen-3","error":{"message":"Upstream crashed mid-stream","code":"server_error"},"choices":[{"index":0,"delta":{},"finish_reason":"error"}]}\n\n',
        ]),
      );

      const resilient = createResilientSseFetch(preFinishFetch);
      const res = await resilient('https://mock.adaption.test/v1/chat/completions');
      const body = await res.text();

      expect(body).toContain('Upstream crashed mid-stream');
      expect(warnSpy).not.toHaveBeenCalled();

      const jsonRes = new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
      const jsonFetch = createResilientSseFetch(vi.fn(async () => jsonRes));
      expect(await jsonFetch('https://mock.adaption.test/v1/models')).toBe(jsonRes);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('aborts hanging upstream fetches at requestTimeoutMs with a TimeoutError mapped safely by formatSafeStreamError', async () => {
    vi.useFakeTimers();
    try {
      const hangingFetch: typeof fetch = vi.fn(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(init.signal?.reason ?? new Error('aborted')),
              { once: true },
            );
          }),
      );

      const resilient = createResilientSseFetch(hangingFetch, { requestTimeoutMs: 500 });
      const pending = resilient('https://mock.adaption.test/v1/chat/completions');
      const captured = pending.catch((err) => err);

      await vi.advanceTimersByTimeAsync(500);
      const err = await captured;
      expect(err).toBeInstanceOf(DOMException);
      expect((err as DOMException).name).toBe('TimeoutError');
      expect(formatSafeStreamError(err)).toBe('The request timed out before finishing. Please retry.');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts immediately when caller signal fires before requestTimeoutMs and clears timers cleanly', async () => {
    vi.useFakeTimers();
    try {
      const hangingFetch: typeof fetch = vi.fn(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(init.signal?.reason ?? new Error('aborted')),
              { once: true },
            );
          }),
      );

      const caller = new AbortController();
      const resilient = createResilientSseFetch(hangingFetch, { requestTimeoutMs: 10_000 });
      const pending = resilient('https://mock.adaption.test/v1/chat/completions', {
        signal: caller.signal,
      });
      const captured = pending.catch((err) => err);

      expect(vi.getTimerCount()).toBe(1);
      caller.abort(new DOMException('Caller cancelled', 'AbortError'));
      const err = await captured;
      expect((err as DOMException).name).toBe('AbortError');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears timeout timers on normal SSE completion and early stream cancellation without leaks', async () => {
    vi.useFakeTimers();
    try {
      const sseFetch: typeof fetch = vi.fn(async () =>
        makeChunkedSseResponse([
          'data: {"id":"gen-ok","choices":[{"index":0,"finish_reason":"stop","delta":{"content":"Done"}}]}\n\n',
          'data: [DONE]\n\n',
        ]),
      );

      const resilient = createResilientSseFetch(sseFetch, { requestTimeoutMs: 30_000 });
      const res = await resilient('https://mock.adaption.test/v1/chat/completions');
      expect(vi.getTimerCount()).toBe(1);
      expect(await res.text()).toContain('Done');
      expect(vi.getTimerCount()).toBe(0);

      // Early consumer cancellation also releases the pending timer immediately
      const slowFetch: typeof fetch = vi.fn(async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('data: {"id":"gen-slow","choices":[]}\n\n'));
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
      );
      const slowResilient = createResilientSseFetch(slowFetch, { requestTimeoutMs: 30_000 });
      const slowRes = await slowResilient('https://mock.adaption.test/v1/chat/completions');
      expect(vi.getTimerCount()).toBe(1);
      await slowRes.body?.cancel();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
