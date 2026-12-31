import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import {
  extractReasoningMiddleware,
  wrapLanguageModel,
  type LanguageModel,
} from 'ai';
import { createRepetitionGuardMiddleware } from './repetition-guard';
import type { ModelSlot } from './types';

type WrappableLanguageModel = Parameters<typeof wrapLanguageModel>[0]['model'];

const CLEAN_FINISH_REASONS = new Set(['stop', 'tool_calls', 'length', 'content_filter']);
const SSE_EVENT_SPLIT_RE = /\r?\n\r?\n/;

function hasCleanFinishReason(choices: unknown): boolean {
  if (!Array.isArray(choices)) return false;
  return choices.some(
    (choice) =>
      choice != null &&
      typeof choice === 'object' &&
      typeof (choice as { finish_reason?: unknown }).finish_reason === 'string' &&
      CLEAN_FINISH_REASONS.has((choice as { finish_reason: string }).finish_reason),
  );
}

function hasErrorFinishReason(choices: unknown): boolean {
  if (!Array.isArray(choices)) return false;
  return choices.some(
    (choice) =>
      choice != null &&
      typeof choice === 'object' &&
      (choice as { finish_reason?: unknown }).finish_reason === 'error',
  );
}

function extractErrorCode(errorValue: unknown): string | undefined {
  if (!errorValue || typeof errorValue !== 'object') return undefined;
  const rec = errorValue as Record<string, unknown>;
  if (typeof rec.code === 'string' && rec.code.trim()) return rec.code.trim();
  if (typeof rec.type === 'string' && rec.type.trim()) return rec.type.trim();
  return undefined;
}

function extractSseEventData(block: string): string | null {
  const dataLines: string[] = [];
  for (const rawLine of block.split(/\r?\n/)) {
    if (rawLine.startsWith('data:')) {
      const value = rawLine.slice(5);
      dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
    }
  }
  return dataLines.length > 0 ? dataLines.join('\n').trim() : null;
}

/**
 * Wraps an HTTP fetch implementation to sanitize OpenAI-compatible SSE streams where an
 * upstream router emits a spurious `error` / `finish_reason: "error"` frame *after* a
 * clean terminal `finish_reason` (`stop`, `tool_calls`, `length`, `content_filter`).
 * Genuine pre-finish errors always pass through untouched.
 */
export function createResilientSseFetch(baseFetch?: typeof fetch): typeof fetch {
  return async (input, init) => {
    const fetcher = baseFetch ?? globalThis.fetch;
    const response = await fetcher(input, init);
    if (!response.ok || !response.body) return response;

    const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (!contentType.includes('text/event-stream')) return response;

    const decoder = new TextDecoder('utf-8');
    const encoder = new TextEncoder();
    let buffer = '';
    let sawCleanFinish = false;

    const shouldDropEventBlock = (block: string): boolean => {
      const data = extractSseEventData(block);
      if (!data || data === '[DONE]') return false;

      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        return false;
      }

      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
      const rec = parsed as Record<string, unknown>;
      const hasError =
        ('error' in rec && rec.error != null) || hasErrorFinishReason(rec.choices);

      if (sawCleanFinish && hasError) {
        console.warn('[agent-core] dropped spurious post-finish provider error frame', {
          id: typeof rec.id === 'string' ? rec.id : undefined,
          code: extractErrorCode(rec.error),
        });
        return true;
      }

      if (!hasError && hasCleanFinishReason(rec.choices)) {
        sawCleanFinish = true;
      }
      return false;
    };

    const sanitizedBody = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          buffer += decoder.decode(chunk, { stream: true });
          while (true) {
            const match = SSE_EVENT_SPLIT_RE.exec(buffer);
            if (!match) break;
            const block = buffer.slice(0, match.index);
            const delimiter = match[0];
            buffer = buffer.slice(match.index + delimiter.length);
            if (!shouldDropEventBlock(block)) {
              controller.enqueue(encoder.encode(block + delimiter));
            }
          }
        },
        flush(controller) {
          buffer += decoder.decode();
          if (buffer.length > 0 && !shouldDropEventBlock(buffer)) {
            controller.enqueue(encoder.encode(buffer));
          }
          buffer = '';
        },
      }),
    );

    const headers = new Headers(response.headers);
    headers.delete('content-length');
    return new Response(sanitizedBody, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}

/**
 * Wraps OpenAI-compatible models with:
 * 1. Inline <thought> (Gemma 4) & <think> (Qwen / DeepSeek / GLM) reasoning extraction
 * 2. Outermost repetition circuit-breaker guarding text-delta/text output cleanly
 */
export function wrapWithReasoningMiddleware(
  model: WrappableLanguageModel,
): LanguageModel {
  return wrapLanguageModel({
    model,
    // wrapLanguageModel applies middleware right-to-left: extractors run first on raw output, then repetition guard runs on clean text.
    middleware: [
      createRepetitionGuardMiddleware(),
      extractReasoningMiddleware({ tagName: 'thought' }),
      extractReasoningMiddleware({ tagName: 'think' }),
    ],
  });
}

export const DEFAULT_AI_BASE_URL = 'https://api.prod.adaptionlabs.ai/api/v1';
export const DEFAULT_AI_MODEL = 'gemma-4-31b-it';
export const DEFAULT_AI_REASONING_MODEL = 'qwen4-35b-a3b';

export interface ModelCapabilities {
  reasoning?: boolean;
  structuredOutput?: boolean;
  vision?: boolean;
}

export interface ModelSpec {
  id: string;
  provider: string;
  model: LanguageModel;
  capabilities: ModelCapabilities;
}

export interface ModelRegistry {
  resolve(slotOrId?: ModelSlot | string): ModelSpec;
  list(): ModelSpec[];
}

export interface ModelRegistryConfig {
  models: ModelSpec[];
  slots?: Partial<Record<ModelSlot, string>>;
}

export type ModelRegistryInput = ModelSpec[] | ModelRegistryConfig;

const MODEL_SLOTS: readonly ModelSlot[] = ['default', 'fast', 'reasoning'];

function isModelSlot(value: string): value is ModelSlot {
  return (MODEL_SLOTS as readonly string[]).includes(value);
}

export function createModelRegistry(input: ModelRegistryInput): ModelRegistry {
  const models = Array.isArray(input) ? input : input.models;
  const declaredSlots = Array.isArray(input) ? {} : (input.slots ?? {});

  if (models.length === 0) {
    throw new Error('ModelRegistry requires at least one ModelSpec.');
  }

  const byId = new Map<string, ModelSpec>();
  for (const spec of models) {
    if (!spec.id.trim()) {
      throw new Error('ModelSpec id must be a non-empty string.');
    }
    if (byId.has(spec.id)) {
      throw new Error(`Duplicate ModelSpec id "${spec.id}".`);
    }
    byId.set(spec.id, spec);
  }

  const slotMap = new Map<ModelSlot, ModelSpec>();
  const defaultId = declaredSlots.default ?? models[0].id;
  const defaultSpec = byId.get(defaultId);
  if (!defaultSpec) {
    throw new Error(`Default model slot references unknown model id "${defaultId}".`);
  }
  slotMap.set('default', defaultSpec);

  for (const slot of ['fast', 'reasoning'] as const) {
    const targetId = declaredSlots[slot];
    if (targetId !== undefined) {
      const target = byId.get(targetId);
      if (!target) {
        throw new Error(`Model slot "${slot}" references unknown model id "${targetId}".`);
      }
      slotMap.set(slot, target);
    }
  }

  return {
    resolve(slotOrId?: ModelSlot | string): ModelSpec {
      if (!slotOrId) {
        return defaultSpec;
      }
      if (isModelSlot(slotOrId)) {
        return slotMap.get(slotOrId) ?? defaultSpec;
      }
      const match = byId.get(slotOrId);
      if (!match) {
        throw new Error(`Unknown model slot or id "${slotOrId}".`);
      }
      return match;
    },
    list(): ModelSpec[] {
      return Array.from(byId.values());
    },
  };
}

export interface ModelRegistryEnvOptions {
  providerName?: string;
  fetch?: typeof fetch;
  extraModels?: ModelSpec[];
}

export function createModelRegistryFromEnv(
  env: Record<string, string | undefined> = process.env,
  options?: ModelRegistryEnvOptions,
): ModelRegistry {
  const providerName = options?.providerName?.trim() || 'openai-compatible';
  const baseURL = env.AI_BASE_URL?.trim() || DEFAULT_AI_BASE_URL;
  const apiKey = env.AI_API_KEY?.trim() || undefined;
  const defaultModelId = env.AI_MODEL?.trim() || DEFAULT_AI_MODEL;
  const fastModelId = env.AI_FAST_MODEL?.trim() || defaultModelId;
  const reasoningModelId = env.AI_REASONING_MODEL?.trim() || DEFAULT_AI_REASONING_MODEL;

  const provider = createOpenAICompatible({
    name: providerName,
    baseURL,
    apiKey,
    fetch: createResilientSseFetch(options?.fetch),
  });

  const byId = new Map<string, ModelSpec>();
  const register = (modelId: string, capabilities: ModelCapabilities) => {
    const existing = byId.get(modelId);
    if (existing) {
      existing.capabilities = { ...existing.capabilities, ...capabilities };
      return;
    }
    byId.set(modelId, {
      id: modelId,
      provider: providerName,
      model: wrapWithReasoningMiddleware(provider.chatModel(modelId)),
      capabilities,
    });
  };

  register(defaultModelId, { structuredOutput: true });
  register(fastModelId, { structuredOutput: true });
  register(reasoningModelId, { reasoning: true, structuredOutput: true });

  for (const extra of options?.extraModels ?? []) {
    byId.set(extra.id, extra);
  }

  return createModelRegistry({
    models: Array.from(byId.values()),
    slots: {
      default: defaultModelId,
      fast: fastModelId,
      reasoning: reasoningModelId,
    },
  });
}
