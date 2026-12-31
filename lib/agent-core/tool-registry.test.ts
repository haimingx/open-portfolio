import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  ToolInputValidationError,
  compileTools,
  defineClientTool,
  defineServerTool,
  type ToolContext,
} from './tool-registry';
import type { AgentDataPart } from './types';

function makeContext(emitted: AgentDataPart[]): ToolContext<{ route: string }, { factor: number }> {
  return {
    actor: { kind: 'anonymous', anonId: 'anon-1' },
    sessionId: 'sess-1',
    pageContext: { route: '/test' },
    services: { factor: 10 },
    abortSignal: new AbortController().signal,
    emitData: (part) => {
      emitted.push(part);
    },
  };
}

describe('tool-registry', () => {
  it('enforces dual-output isolation on server tools and fires tool lifecycle hooks', async () => {
    const emitted: AgentDataPart[] = [];
    const onToolStart = vi.fn();
    const onToolFinish = vi.fn();
    let seq = 0;

    const inspectTool = defineServerTool({
      name: 'inspect_metric',
      description: 'Reads a metric and emits a rich chart card',
      inputSchema: z.object({ key: z.string().min(1), count: z.number().int().positive() }),
      execute: async (input, ctx: ToolContext<{ route: string }, { factor: number }>) => ({
        llmView: { key: input.key, scaled: input.count * ctx.services.factor },
        uiCard: {
          type: 'metric-chart',
          title: `Metric ${input.key}`,
          payload: { series: [1, 2, 3], secretHeavyBlob: 'should-not-go-to-llm' },
        },
      }),
    });

    const compiled = compileTools([inspectTool], {
      context: makeContext(emitted),
      hooks: { onToolStart, onToolFinish },
      generateId: () => `id-${++seq}`,
    });

    const exec = compiled.inspect_metric.execute!;
    const llmResult = await exec(
      { key: 'tvl', count: 5 },
      { toolCallId: 'call-1', messages: [], context: {} },
    );

    // LLM receives ONLY llmView, never uiCard payload.
    expect(llmResult).toEqual({ key: 'tvl', scaled: 50 });
    expect(JSON.stringify(llmResult)).not.toContain('should-not-go-to-llm');

    // UI stream receives the data-ui-card with generated unique cardId plus data-tool-status with durationMs.
    expect(emitted).toEqual([
      {
        type: 'data-ui-card',
        id: 'id-1',
        data: {
          cardId: 'id-1',
          cardType: 'metric-chart',
          title: 'Metric tvl',
          payload: { series: [1, 2, 3], secretHeavyBlob: 'should-not-go-to-llm' },
        },
      },
      {
        type: 'data-tool-status',
        id: 'call-1:status',
        data: {
          toolCallId: 'call-1',
          toolName: 'inspect_metric',
          phase: 'completed',
          durationMs: expect.any(Number),
        },
      },
    ]);

    expect(onToolStart).toHaveBeenCalledWith({
      sessionId: 'sess-1',
      toolName: 'inspect_metric',
      toolCallId: 'call-1',
      kind: 'server',
      input: { key: 'tvl', count: 5 },
    });
    expect(onToolFinish).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'sess-1',
        toolName: 'inspect_metric',
        toolCallId: 'call-1',
        kind: 'server',
        output: { key: 'tvl', scaled: 50 },
        hasUiCard: true,
      }),
    );
  });

  it('emits data-ui-action and immediately returns confirmation for fire-and-forget client tools', async () => {
    const emitted: AgentDataPart[] = [];
    let seq = 0;

    const filterTool = defineClientTool({
      name: 'ui_filter',
      description: 'Filters current table view',
      inputSchema: z.object({ tag: z.string().min(1) }),
      mode: 'fire-and-forget',
      summarizeForLlm: ({ tag }) => `Filtered view to "${tag}".`,
    });

    const compiled = compileTools([filterTool], {
      context: makeContext(emitted),
      generateId: () => `act-${++seq}`,
    });

    const llmResult = await compiled.ui_filter.execute!(
      { tag: 'urgent' },
      { toolCallId: 'call-2', messages: [], context: {} },
    );

    expect(llmResult).toBe('Filtered view to "urgent".');
    expect(emitted).toEqual([
      {
        type: 'data-ui-action',
        id: 'act-1',
        data: { actionId: 'act-1', name: 'ui_filter', args: { tag: 'urgent' } },
      },
      {
        type: 'data-tool-status',
        id: 'call-2:status',
        data: {
          toolCallId: 'call-2',
          toolName: 'ui_filter',
          phase: 'completed',
          durationMs: expect.any(Number),
        },
      },
    ]);
  });

  it('defines await-client tools without a server execute handler', () => {
    const promptUser = defineClientTool({
      name: 'ui_confirm',
      description: 'Asks the user to confirm in the browser',
      inputSchema: z.object({ question: z.string() }),
      mode: 'await-client',
    });

    const compiled = compileTools([promptUser], { context: makeContext([]) });
    expect(compiled.ui_confirm.execute).toBeUndefined();
  });

  it('rejects invalid tool inputs via Zod before running execute or emitting data', async () => {
    const emitted: AgentDataPart[] = [];
    const executeSpy = vi.fn();

    const strictServerTool = defineServerTool({
      name: 'strict_server',
      description: 'Requires positive integer',
      inputSchema: z.object({ limit: z.number().int().positive() }),
      execute: executeSpy,
    });

    const strictClientTool = defineClientTool({
      name: 'strict_client',
      description: 'Requires enum mode',
      inputSchema: z.object({ mode: z.enum(['a', 'b']) }),
      mode: 'fire-and-forget',
    });

    const compiled = compileTools([strictServerTool, strictClientTool], {
      context: makeContext(emitted),
    });

    await expect(
      compiled.strict_server.execute!({ limit: -5 }, { toolCallId: 'c1', messages: [], context: {} }),
    ).rejects.toBeInstanceOf(ToolInputValidationError);
    expect(executeSpy).not.toHaveBeenCalled();

    await expect(
      compiled.strict_client.execute!(
        { mode: 'invalid' },
        { toolCallId: 'c2', messages: [], context: {} },
      ),
    ).rejects.toBeInstanceOf(ToolInputValidationError);
    expect(emitted).toHaveLength(0);
  });

  it('rejects duplicate tool names', () => {
    const dup = defineClientTool({
      name: 'same_name',
      description: 'First',
      inputSchema: z.object({}),
      mode: 'fire-and-forget',
    });
    expect(() => compileTools([dup, dup], { context: makeContext([]) })).toThrow(/Duplicate/);
  });

  it('emits data-tool-status with phase error for both soft llmView.error returns and thrown errors', async () => {
    const emitted: AgentDataPart[] = [];
    const softErrorTool = defineServerTool({
      name: 'soft_fail',
      description: 'Returns a soft error object',
      inputSchema: z.object({}),
      execute: async () => ({ llmView: { error: 'Upstream timeout on eth' } }),
    });
    const hardErrorTool = defineServerTool({
      name: 'hard_fail',
      description: 'Throws an exception',
      inputSchema: z.object({}),
      execute: async () => {
        throw new Error('Network unreachable');
      },
    });

    const compiled = compileTools([softErrorTool, hardErrorTool], {
      context: makeContext(emitted),
    });

    const softResult = await compiled.soft_fail.execute!(
      {},
      { toolCallId: 'tc-soft', messages: [], context: {} },
    );
    expect(softResult).toEqual({ error: 'Upstream timeout on eth' });

    await expect(
      compiled.hard_fail.execute!({}, { toolCallId: 'tc-hard', messages: [], context: {} }),
    ).rejects.toThrow('Network unreachable');

    expect(emitted).toEqual([
      {
        type: 'data-tool-status',
        id: 'tc-soft:status',
        data: {
          toolCallId: 'tc-soft',
          toolName: 'soft_fail',
          phase: 'error',
          durationMs: expect.any(Number),
          error: 'Upstream timeout on eth',
        },
      },
      {
        type: 'data-tool-status',
        id: 'tc-hard:status',
        data: {
          toolCallId: 'tc-hard',
          toolName: 'hard_fail',
          phase: 'error',
          durationMs: expect.any(Number),
          error: 'Network unreachable',
        },
      },
    ]);
  });
});
