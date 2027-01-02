import type { UIMessage } from 'ai';

export type Actor =
  | { kind: 'anonymous'; anonId: string }
  | { kind: 'authenticated'; userId: string; anonId?: string };

export type ModelSlot = 'default' | 'fast' | 'reasoning';

export type ReasoningEffort =
  | 'none'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max';

export interface AgentCardPart<TPayload = unknown> {
  cardId: string;
  cardType: string;
  title?: string;
  payload: TPayload;
}

export interface AgentActionPart<TArgs extends Record<string, unknown> = Record<string, unknown>> {
  actionId: string;
  name: string;
  args: TArgs;
}

export interface AgentFollowupsPart {
  suggestions: string[];
}

export interface AgentToolStatusPart {
  toolCallId: string;
  toolName: string;
  phase: 'started' | 'progress' | 'completed' | 'error';
  label?: string;
  durationMs?: number;
  error?: string;
}

export type AgentDataTypes = {
  'ui-card': AgentCardPart;
  'ui-action': AgentActionPart;
  'tool-status': AgentToolStatusPart;
  followups: AgentFollowupsPart;
};

export type AgentDataPart =
  | { type: 'data-ui-card'; id?: string; data: AgentCardPart }
  | { type: 'data-ui-action'; id?: string; data: AgentActionPart }
  | { type: 'data-tool-status'; id?: string; data: AgentToolStatusPart }
  | { type: 'data-followups'; id?: string; data: AgentFollowupsPart };

export type AgentUIMessage = UIMessage<Record<string, unknown> | undefined, AgentDataTypes>;

export type StoredMessagePart =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'data-ui-card'; id?: string; data: AgentCardPart }
  | { type: 'data-ui-action'; id?: string; data: AgentActionPart }
  | { type: 'data-tool-status'; id?: string; data: AgentToolStatusPart }
  | { type: 'data-followups'; id?: string; data: AgentFollowupsPart }
  | {
      type: `tool-${string}` | 'dynamic-tool';
      toolCallId: string;
      toolName?: string;
      state?: string;
      input?: unknown;
      output?: unknown;
      errorText?: string;
    }
  | { type: string; [key: string]: unknown };

export interface TokenUsageSummary {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface StoredMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  parts: StoredMessagePart[];
  usage?: TokenUsageSummary;
  createdAt: string;
}

export interface AgentSession {
  id: string;
  ownerUserId: string | null;
  ownerAnonId: string | null;
  scopeKey?: string;
  title?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface RunStartEvent<TPageCtx = unknown> {
  sessionId: string;
  actor: Actor;
  modelId: string;
  pageContext?: TPageCtx;
  userText: string;
}

export interface PrepareStepEvent<TPageCtx = unknown> {
  sessionId: string;
  stepNumber: number;
  modelId: string;
  pageContext?: TPageCtx;
}

export interface PrepareStepOverride {
  model?: ModelSlot | string;
  activeTools?: string[];
  system?: string;
}

export interface ToolStartEvent {
  sessionId: string;
  toolName: string;
  toolCallId: string;
  kind: 'server' | 'client';
  input: unknown;
}

export interface ToolFinishEvent {
  sessionId: string;
  toolName: string;
  toolCallId: string;
  kind: 'server' | 'client';
  input: unknown;
  output?: unknown;
  error?: unknown;
  durationMs: number;
  hasUiCard?: boolean;
}

export interface StepFinishEvent {
  sessionId: string;
  stepNumber: number;
  finishReason: string;
  text: string;
  toolCalls: Array<{ toolCallId: string; toolName: string; input: unknown }>;
  usage: TokenUsageSummary;
}

export interface RunErrorEvent {
  sessionId: string;
  error: unknown;
}

export interface RunFinishEvent<TPageCtx = unknown> {
  sessionId: string;
  actor: Actor;
  modelId: string;
  pageContext?: TPageCtx;
  assistantMessage: StoredMessage;
  usage: TokenUsageSummary;
  finishReason?: string;
  isAborted: boolean;
}

export interface LifecycleHooks<TPageCtx = unknown> {
  onRunStart?: (event: RunStartEvent<TPageCtx>) => void | Promise<void>;
  prepareStep?: (
    event: PrepareStepEvent<TPageCtx>,
  ) => PrepareStepOverride | void | Promise<PrepareStepOverride | void>;
  onToolStart?: (event: ToolStartEvent) => void | Promise<void>;
  onToolFinish?: (event: ToolFinishEvent) => void | Promise<void>;
  onStepFinish?: (event: StepFinishEvent) => void | Promise<void>;
  onError?: (event: RunErrorEvent) => void | Promise<void>;
  onFinish?: (event: RunFinishEvent<TPageCtx>) => void | Promise<void>;
}
