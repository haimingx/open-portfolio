import { randomUUID } from 'node:crypto';
import { tool, type ToolSet } from 'ai';
import type { z } from 'zod';
import type { Actor, AgentDataPart, LifecycleHooks } from './types';

export interface ToolContext<TPageCtx = unknown, TServices = unknown> {
  actor: Actor;
  sessionId: string;
  pageContext: TPageCtx;
  services: TServices;
  abortSignal: AbortSignal;
  emitData: (part: AgentDataPart) => void;
}

export interface ServerToolResult<TUiPayload = unknown> {
  llmView: string | Record<string, unknown>;
  uiCard?: {
    type: string;
    payload: TUiPayload;
    title?: string;
  };
}

export interface ServerAgentTool<
  TInput = unknown,
  TUiPayload = unknown,
  TPageCtx = unknown,
  TServices = unknown,
> {
  kind: 'server';
  name: string;
  description: string;
  inputSchema: z.ZodType<TInput>;
  execute: (
    input: TInput,
    ctx: ToolContext<TPageCtx, TServices>,
  ) => Promise<ServerToolResult<TUiPayload>> | ServerToolResult<TUiPayload>;
}

export interface ClientAgentTool<TInput = unknown> {
  kind: 'client';
  name: string;
  description: string;
  inputSchema: z.ZodType<TInput>;
  mode: 'fire-and-forget' | 'await-client';
  summarizeForLlm?: (input: TInput) => string;
}

// Existential variance wrapper so heterogeneous tool definitions can sit in one typed array.
export type AgentTool<TPageCtx = unknown, TServices = unknown> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | ServerAgentTool<any, any, TPageCtx, TServices>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | ClientAgentTool<any>;

export function defineServerTool<
  TInput,
  TUiPayload = unknown,
  TPageCtx = unknown,
  TServices = unknown,
>(
  definition: Omit<ServerAgentTool<TInput, TUiPayload, TPageCtx, TServices>, 'kind'>,
): ServerAgentTool<TInput, TUiPayload, TPageCtx, TServices> {
  return { kind: 'server', ...definition };
}

export function defineClientTool<TInput>(
  definition: Omit<ClientAgentTool<TInput>, 'kind'>,
): ClientAgentTool<TInput> {
  return { kind: 'client', ...definition };
}

export class ToolInputValidationError extends Error {
  readonly toolName: string;
  readonly issues: unknown[];

  constructor(toolName: string, message: string, issues: unknown[]) {
    super(`Invalid input for tool "${toolName}": ${message}`);
    this.name = 'ToolInputValidationError';
    this.toolName = toolName;
    this.issues = issues;
  }
}

export interface CompileToolsOptions<TPageCtx = unknown, TServices = unknown> {
  context: ToolContext<TPageCtx, TServices>;
  hooks?: Pick<LifecycleHooks<TPageCtx>, 'onToolStart' | 'onToolFinish'>;
  generateId?: () => string;
}

function extractSoftError(llmView: unknown): string | undefined {
  if (!llmView || typeof llmView !== 'object' || Array.isArray(llmView)) return undefined;
  const err = (llmView as Record<string, unknown>).error;
  return typeof err === 'string' && err.trim() ? err.trim() : undefined;
}

function parseToolInput<T>(toolName: string, schema: z.ZodType<T>, rawInput: unknown): T {
  const parsed = schema.safeParse(rawInput);
  if (!parsed.success) {
    const summary = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new ToolInputValidationError(toolName, summary, parsed.error.issues);
  }
  return parsed.data;
}

export function compileTools<TPageCtx = unknown, TServices = unknown>(
  tools: readonly AgentTool<TPageCtx, TServices>[],
  options: CompileToolsOptions<TPageCtx, TServices>,
): ToolSet {
  const { context, hooks, generateId = randomUUID } = options;
  const compiled: ToolSet = {};

  for (const def of tools) {
    if (Object.prototype.hasOwnProperty.call(compiled, def.name)) {
      throw new Error(`Duplicate tool name "${def.name}".`);
    }

    if (def.kind === 'server') {
      compiled[def.name] = tool({
        description: def.description,
        inputSchema: def.inputSchema,
        execute: async (rawInput, execOptions) => {
          const input = parseToolInput(def.name, def.inputSchema, rawInput);
          const startedAt = Date.now();
          await hooks?.onToolStart?.({
            sessionId: context.sessionId,
            toolName: def.name,
            toolCallId: execOptions.toolCallId,
            kind: 'server',
            input,
          });

          try {
            const toolCtx: ToolContext<TPageCtx, TServices> = {
              ...context,
              abortSignal: execOptions.abortSignal ?? context.abortSignal,
            };
            const result = await def.execute(input, toolCtx);

            if (result.uiCard) {
              const cardId = generateId();
              context.emitData({
                type: 'data-ui-card',
                id: cardId,
                data: {
                  cardId,
                  cardType: result.uiCard.type,
                  ...(result.uiCard.title !== undefined ? { title: result.uiCard.title } : {}),
                  payload: result.uiCard.payload,
                },
              });
            }

            const durationMs = Date.now() - startedAt;
            const softError = extractSoftError(result.llmView);

            context.emitData({
              type: 'data-tool-status',
              id: `${execOptions.toolCallId}:status`,
              data: {
                toolCallId: execOptions.toolCallId,
                toolName: def.name,
                phase: softError ? 'error' : 'completed',
                durationMs,
                ...(softError ? { error: softError } : {}),
              },
            });

            await hooks?.onToolFinish?.({
              sessionId: context.sessionId,
              toolName: def.name,
              toolCallId: execOptions.toolCallId,
              kind: 'server',
              input,
              output: result.llmView,
              durationMs,
              hasUiCard: Boolean(result.uiCard),
            });

            // Dual-output isolation: return only llmView to the model; uiCard was emitted out-of-band.
            return result.llmView;
          } catch (error) {
            const durationMs = Date.now() - startedAt;
            const errMessage = error instanceof Error ? error.message : String(error);
            context.emitData({
              type: 'data-tool-status',
              id: `${execOptions.toolCallId}:status`,
              data: {
                toolCallId: execOptions.toolCallId,
                toolName: def.name,
                phase: 'error',
                durationMs,
                error: errMessage,
              },
            });
            await hooks?.onToolFinish?.({
              sessionId: context.sessionId,
              toolName: def.name,
              toolCallId: execOptions.toolCallId,
              kind: 'server',
              input,
              error,
              durationMs,
              hasUiCard: false,
            });
            throw error;
          }
        },
      });
      continue;
    }

    if (def.mode === 'fire-and-forget') {
      compiled[def.name] = tool({
        description: def.description,
        inputSchema: def.inputSchema,
        execute: async (rawInput, execOptions) => {
          const input = parseToolInput(def.name, def.inputSchema, rawInput);
          const startedAt = Date.now();
          await hooks?.onToolStart?.({
            sessionId: context.sessionId,
            toolName: def.name,
            toolCallId: execOptions.toolCallId,
            kind: 'client',
            input,
          });

          const actionId = generateId();
          const args =
            input !== null && typeof input === 'object' && !Array.isArray(input)
              ? (input as Record<string, unknown>)
              : { value: input };

          context.emitData({
            type: 'data-ui-action',
            id: actionId,
            data: { actionId, name: def.name, args },
          });

          const confirmation = def.summarizeForLlm
            ? def.summarizeForLlm(input)
            : `Dispatched UI action "${def.name}".`;

          const durationMs = Date.now() - startedAt;
          context.emitData({
            type: 'data-tool-status',
            id: `${execOptions.toolCallId}:status`,
            data: {
              toolCallId: execOptions.toolCallId,
              toolName: def.name,
              phase: 'completed',
              durationMs,
            },
          });

          await hooks?.onToolFinish?.({
            sessionId: context.sessionId,
            toolName: def.name,
            toolCallId: execOptions.toolCallId,
            kind: 'client',
            input,
            output: confirmation,
            durationMs,
          });

          return confirmation;
        },
      });
      continue;
    }

    // await-client: omit execute so the stream yields tool input to the frontend for client execution.
    compiled[def.name] = tool({
      description: def.description,
      inputSchema: def.inputSchema,
    });
  }

  return compiled;
}
