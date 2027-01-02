import 'server-only';

import {
  buildSystemPrompt,
  createAgentRuntime,
  createModelRegistryFromEnv,
  deriveSessionTitle,
  type AgentRuntime,
  type ModelRegistry,
  type SessionStore,
} from '@/lib/agent-core';
import { getSessionStore } from '@/lib/agent-identity';
import {
  buildPortfolioSystemPrompt,
  formatPortfolioPageContext,
  formatUtcDateLine,
  type PortfolioPageContext,
} from './context';
import { portfolioClientTools } from './tools/client/page-actions';
import { createPortfolioServerTools } from './tools/server';
import {
  createDefaultWebSearchProvider,
  type WebSearchProvider,
} from './web-search-provider';

export function isAiProviderConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.AI_API_KEY?.trim());
}

export function isPortfolioAgentEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return isAiProviderConfigured(env);
}

export const DEFAULT_MAX_OUTPUT_TOKENS = 2400;
export const DEFAULT_REASONING_MAX_OUTPUT_TOKENS = 4096;

export interface PortfolioAgentRuntimeOptions {
  modelRegistry?: ModelRegistry;
  sessionStore?: SessionStore;
  webSearchProvider?: WebSearchProvider;
  env?: Record<string, string | undefined>;
  maxSteps?: number;
  temperature?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  maxOutputTokens?: number;
  reasoningMaxOutputTokens?: number;
  now?: () => Date;
}

export function createPortfolioAgentRuntime(
  options: PortfolioAgentRuntimeOptions = {},
): AgentRuntime<PortfolioPageContext> {
  const env = options.env ?? process.env;
  const modelRegistry =
    options.modelRegistry ?? createModelRegistryFromEnv(env, { requestTimeoutMs: 50_000 });
  const sessionStore = options.sessionStore ?? getSessionStore(env);
  const webSearchProvider =
    options.webSearchProvider ?? createDefaultWebSearchProvider(env);
  const serverTools = createPortfolioServerTools({ webSearchProvider });
  const staticSystem = buildPortfolioSystemPrompt();
  const now = options.now ?? (() => new Date());

  return createAgentRuntime<PortfolioPageContext>({
    modelRegistry,
    sessionStore,
    staticSystem,
    formatPageContext: formatPortfolioPageContext,
    tools: [...serverTools, ...portfolioClientTools],
    maxSteps: options.maxSteps ?? 8,
    temperature: options.temperature ?? 0.45,
    frequencyPenalty: options.frequencyPenalty ?? 0.25,
    presencePenalty: options.presencePenalty ?? 0.15,
    maxOutputTokens: options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
    reasoningMaxOutputTokens:
      options.reasoningMaxOutputTokens ??
      (options.maxOutputTokens === undefined ? DEFAULT_REASONING_MAX_OUTPUT_TOKENS : undefined),
    generateTitle: ({ userText }) => deriveSessionTitle(userText),
    hooks: {
      // Keep staticSystem invariant for prefix caching while placing the trusted UTC date outside <page_context>.
      prepareStep: ({ pageContext }) => ({
        system: buildSystemPrompt(
          `${staticSystem}\n\n${formatUtcDateLine(now())}`,
          pageContext,
          formatPortfolioPageContext,
        ),
      }),
      onError: ({ sessionId, error }) => {
        const err = error instanceof Error ? error : null;
        const rawMessage = err?.message ?? String(error);
        // Redact any accidental credential/URL tokens before writing to server logs.
        const safeMessage = rawMessage
          .replace(/(?:postgres(?:ql)?:\/\/|Bearer\s+)\S+/gi, '[redacted]')
          .slice(0, 300);
        console.error('[portfolio-agent] chat error', {
          sessionId,
          name: err?.name ?? typeof error,
          message: safeMessage,
        });
      },
    },
  });
}

let testRuntimeOverride: AgentRuntime<PortfolioPageContext> | null = null;

export function setPortfolioAgentRuntimeForTesting(
  runtime: AgentRuntime<PortfolioPageContext> | null,
): void {
  testRuntimeOverride = runtime;
}

export function getPortfolioAgentRuntime(
  env: Record<string, string | undefined> = process.env,
): AgentRuntime<PortfolioPageContext> | null {
  if (testRuntimeOverride) return testRuntimeOverride;
  if (!isAiProviderConfigured(env)) return null;
  return createPortfolioAgentRuntime({ env });
}
