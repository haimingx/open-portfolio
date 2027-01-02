import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import {
  extractReasoningMiddleware,
  wrapLanguageModel,
  type LanguageModel,
} from 'ai';
import { createRepetitionGuardMiddleware } from './repetition-guard';
import type { ModelSlot, ReasoningEffort } from './types';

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

export interface ResilientSseFetchOptions {
  /** Optional total upstream request timeout in milliseconds (headers + SSE body). */
  requestTimeoutMs?: number;
}

interface RequestTimeoutScope {
  signal: AbortSignal;
  cleanup: () => void;
}

function createRequestTimeoutScope(
  callerSignal: AbortSignal | null | undefined,
  timeoutMs: number,
): RequestTimeoutScope {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const cleanup = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    callerSignal?.removeEventListener('abort', onCallerAbort);
  };

  function onCallerAbort() {
    cleanup();
    controller.abort(
      callerSignal?.reason ?? new DOMException('The operation was aborted.', 'AbortError'),
    );
  }

  if (callerSignal) {
    if (callerSignal.aborted) {
      onCallerAbort();
      return { signal: controller.signal, cleanup };
    }
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  timer = setTimeout(() => {
    timer = undefined;
    callerSignal?.removeEventListener('abort', onCallerAbort);
    controller.abort(
      new DOMException(`The upstream request timed out after ${timeoutMs}ms.`, 'TimeoutError'),
    );
  }, timeoutMs);

  return { signal: controller.signal, cleanup };
}

/**
 * Wraps an HTTP fetch implementation to:
 * 1. Enforce an optional leak-free upstream request timeout composed with caller abort signals.
 * 2. Sanitize OpenAI-compatible SSE streams where an upstream router emits a spurious `error` /
 *    `finish_reason: "error"` frame *after* a clean terminal `finish_reason`.
 * Genuine pre-finish errors always pass through untouched.
 */
export function createResilientSseFetch(
  baseFetch?: typeof fetch,
  options?: ResilientSseFetchOptions,
): typeof fetch {
  const rawTimeout = options?.requestTimeoutMs;
  const timeoutMs =
    typeof rawTimeout === 'number' && Number.isFinite(rawTimeout) && rawTimeout > 0
      ? Math.floor(rawTimeout)
      : undefined;

  return async (input, init) => {
    const fetcher = baseFetch ?? globalThis.fetch;
    const callerSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const timeoutScope =
      timeoutMs !== undefined ? createRequestTimeoutScope(callerSignal, timeoutMs) : null;

    let response: Response;
    try {
      response = await fetcher(
        input,
        timeoutScope ? { ...init, signal: timeoutScope.signal } : init,
      );
    } catch (error) {
      timeoutScope?.cleanup();
      throw error;
    }

    if (!response.ok || !response.body) {
      timeoutScope?.cleanup();
      return response;
    }

    const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (!contentType.includes('text/event-stream')) {
      timeoutScope?.cleanup();
      return response;
    }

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

    const transform = new TransformStream<Uint8Array, Uint8Array>({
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
    });

    const piped = response.body.pipeThrough(transform);
    let sanitizedBody: ReadableStream<Uint8Array> = piped;
    if (timeoutScope) {
      const reader = piped.getReader();
      sanitizedBody = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const { done, value } = await reader.read();
            if (done) {
              timeoutScope.cleanup();
              controller.close();
              return;
            }
            controller.enqueue(value);
          } catch (error) {
            timeoutScope.cleanup();
            controller.error(error);
          }
        },
        async cancel(reason) {
          timeoutScope.cleanup();
          await reader.cancel(reason).catch(() => {});
        },
      });
    }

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

export const REASONING_EFFORT_LEVELS: readonly ReasoningEffort[] = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];

const REASONING_EFFORT_SET = new Set<string>(REASONING_EFFORT_LEVELS);

/**
 * Validates optional AI_REASONING_EFFORT against the OpenAI-compatible effort whitelist.
 * Blank or unset values return undefined so non-reasoning models never receive reasoning_effort.
 */
export function parseReasoningEffort(raw: string | undefined): ReasoningEffort | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  const normalized = trimmed.toLowerCase();
  if (REASONING_EFFORT_SET.has(normalized)) {
    return normalized as ReasoningEffort;
  }
  throw new Error(
    `Invalid AI_REASONING_EFFORT "${trimmed}". Expected one of: ${REASONING_EFFORT_LEVELS.join(', ')}.`,
  );
}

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
  reasoningEffort?: ReasoningEffort;
}

export interface ModelRegistry {
  resolve(slotOrId?: ModelSlot | string): ModelSpec;
  list(): ModelSpec[];
}

export interface ModelRegistryConfig {
  models: ModelSpec[];
  slots?: Partial<Record<ModelSlot, string | ModelSpec>>;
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

  const resolveSlotTarget = (slot: ModelSlot, target: string | ModelSpec): ModelSpec => {
    if (typeof target === 'string') {
      const match = byId.get(target);
      if (!match) {
        throw new Error(
          slot === 'default'
            ? `Default model slot references unknown model id "${target}".`
            : `Model slot "${slot}" references unknown model id "${target}".`,
        );
      }
      return match;
    }
    if (!target.id.trim()) {
      throw new Error(`Model slot "${slot}" requires a non-empty ModelSpec id.`);
    }
    return target;
  };

  const slotMap = new Map<ModelSlot, ModelSpec>();
  const defaultTarget = declaredSlots.default ?? models[0].id;
  const defaultSpec = resolveSlotTarget('default', defaultTarget);
  slotMap.set('default', defaultSpec);

  for (const slot of ['fast', 'reasoning'] as const) {
    const target = declaredSlots[slot];
    if (target !== undefined) {
      slotMap.set(slot, resolveSlotTarget(slot, target));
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
  requestTimeoutMs?: number;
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
  const rawFastModelId = env.AI_FAST_MODEL?.trim();
  const rawReasoningModelId = env.AI_REASONING_MODEL?.trim();
  const fastModelId = rawFastModelId || defaultModelId;
  const reasoningModelId = rawReasoningModelId || defaultModelId;
  const reasoningEffort = parseReasoningEffort(env.AI_REASONING_EFFORT);

  const provider = createOpenAICompatible({
    name: providerName,
    baseURL,
    apiKey,
    fetch: createResilientSseFetch(options?.fetch, {
      requestTimeoutMs: options?.requestTimeoutMs,
    }),
  });

  const wrappedModels = new Map<string, LanguageModel>();
  const getWrappedModel = (modelId: string): LanguageModel => {
    let wrapped = wrappedModels.get(modelId);
    if (!wrapped) {
      wrapped = wrapWithReasoningMiddleware(provider.chatModel(modelId));
      wrappedModels.set(modelId, wrapped);
    }
    return wrapped;
  };

  // Build distinct per-slot ModelSpecs so shared modelIds never bleed capabilities or effort across slots.
  const defaultSpec: ModelSpec = {
    id: defaultModelId,
    provider: providerName,
    model: getWrappedModel(defaultModelId),
    capabilities: {
      structuredOutput: true,
      ...(reasoningEffort !== undefined ? { reasoning: reasoningEffort !== 'none' } : {}),
    },
    ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
  };

  const fastSpec: ModelSpec = {
    id: fastModelId,
    provider: providerName,
    model: getWrappedModel(fastModelId),
    capabilities: {
      structuredOutput: true,
    },
  };

  const reasoningSpec: ModelSpec = {
    id: reasoningModelId,
    provider: providerName,
    model: getWrappedModel(reasoningModelId),
    capabilities: {
      structuredOutput: true,
      ...(reasoningEffort !== undefined
        ? { reasoning: reasoningEffort !== 'none' }
        : rawReasoningModelId
          ? { reasoning: true }
          : {}),
    },
    ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
  };

  const byId = new Map<string, ModelSpec>();
  byId.set(defaultSpec.id, defaultSpec);
  if (!byId.has(fastSpec.id)) {
    byId.set(fastSpec.id, fastSpec);
  }
  if (!byId.has(reasoningSpec.id)) {
    byId.set(reasoningSpec.id, reasoningSpec);
  }

  for (const extra of options?.extraModels ?? []) {
    byId.set(extra.id, extra);
  }

  return createModelRegistry({
    models: Array.from(byId.values()),
    slots: {
      default: defaultSpec,
      fast: fastSpec,
      reasoning: reasoningSpec,
    },
  });
}
