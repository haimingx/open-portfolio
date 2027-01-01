'use client';

import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, type ChatStatus } from 'ai';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AgentCardPart, AgentUIMessage } from '../types';
import {
  createActionDispatcher,
  extractActionIds,
  type ActionHandlerMap,
} from './action-dispatcher';

const SESSION_ID_HEADER = 'X-Agent-Session-Id';

export function extractCardsFromMessage(
  message: Pick<AgentUIMessage, 'parts'>,
): AgentCardPart[] {
  const cards: AgentCardPart[] = [];
  for (const part of message.parts) {
    if (part.type === 'data-ui-card' && part.data) {
      cards.push(part.data);
    }
  }
  return cards;
}

export function extractFollowupsFromMessages(
  messages: readonly Pick<AgentUIMessage, 'parts'>[],
): string[] {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const parts = messages[i].parts;
    for (let j = parts.length - 1; j >= 0; j -= 1) {
      const part = parts[j];
      if (part.type === 'data-followups' && Array.isArray(part.data?.suggestions)) {
        return part.data.suggestions;
      }
    }
  }
  return [];
}

export interface AgentMessageView {
  message: AgentUIMessage;
  cards: AgentCardPart[];
}

export interface UseAgentChatOptions<TPageCtx = unknown> {
  endpoint?: string;
  sessionId?: string;
  initialMessages?: AgentUIMessage[];
  getPageContext?: () => TPageCtx;
  actionHandlers?: ActionHandlerMap;
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  fetch?: typeof fetch;
  onSessionId?: (sessionId: string) => void;
  onError?: (error: Error) => void;
  onFinish?: (message: AgentUIMessage) => void;
}

export interface UseAgentChatResult {
  sessionId: string | undefined;
  messages: AgentUIMessage[];
  messagesWithCards: AgentMessageView[];
  followups: string[];
  status: ChatStatus;
  isStreaming: boolean;
  error: Error | undefined;
  sendMessage: (text: string) => Promise<void>;
  stop: () => Promise<void>;
  regenerate: () => Promise<void>;
  loadHistory: (sessionId: string | undefined, messages: AgentUIMessage[]) => void;
  newSession: () => void;
  clearError: () => void;
  addToolOutput: (options: {
    tool: string;
    toolCallId: string;
    output: unknown;
  }) => Promise<void>;
}

export interface OutgoingUserMessage {
  id?: string;
  text: string;
}

export function extractLatestUserMessage(
  messages: readonly Pick<AgentUIMessage, 'id' | 'role' | 'parts'>[],
): OutgoingUserMessage | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.role !== 'user') continue;
    const text = msg.parts
      .filter((part): part is Extract<typeof part, { type: 'text' }> => part.type === 'text')
      .map((part) => part.text)
      .join('\n')
      .trim();
    if (text) {
      return msg.id ? { id: msg.id, text } : { text };
    }
  }
  return null;
}

export function buildCompactChatRequestBody(options: {
  messages: readonly Pick<AgentUIMessage, 'id' | 'role' | 'parts'>[];
  extraBody?: Record<string, unknown>;
}): Record<string, unknown> {
  const { messages, extraBody } = options;
  const { messages: _ignoredMessages, ...rest } = extraBody ?? {};
  void _ignoredMessages;
  const latestMessage = extractLatestUserMessage(messages);
  return {
    ...rest,
    ...(latestMessage ? { message: latestMessage } : {}),
  };
}

export interface TransportBridge<TPageCtx> {
  sync(next: {
    sessionId: string | undefined;
    getPageContext: (() => TPageCtx) | undefined;
    onSessionId: ((sessionId: string) => void) | undefined;
    setSessionId: (next: string) => void;
  }): void;
  setSessionId(next: string | undefined): void;
  applyServerSessionId(serverSessionId: string | null): void;
  buildRequestBody(): Record<string, unknown>;
}

// Encapsulates mutable session/page-context lookup behind methods so requests always read fresh state without recreating the transport.
export function createTransportBridge<TPageCtx>(initial: {
  sessionId: string | undefined;
  getPageContext: (() => TPageCtx) | undefined;
  onSessionId: ((sessionId: string) => void) | undefined;
  setSessionId: (next: string) => void;
}): TransportBridge<TPageCtx> {
  let currentSessionId = initial.sessionId;
  let currentGetPageContext = initial.getPageContext;
  let currentOnSessionId = initial.onSessionId;
  let currentSetSessionId = initial.setSessionId;

  return {
    sync(next) {
      currentSessionId = next.sessionId;
      currentGetPageContext = next.getPageContext;
      currentOnSessionId = next.onSessionId;
      currentSetSessionId = next.setSessionId;
    },
    setSessionId(next) {
      currentSessionId = next;
    },
    applyServerSessionId(serverSessionId) {
      if (serverSessionId && serverSessionId !== currentSessionId) {
        currentSessionId = serverSessionId;
        currentSetSessionId(serverSessionId);
        currentOnSessionId?.(serverSessionId);
      }
    },
    buildRequestBody() {
      const pageContext = currentGetPageContext?.();
      return {
        ...(currentSessionId ? { sessionId: currentSessionId } : {}),
        ...(pageContext !== undefined ? { pageContext } : {}),
      };
    },
  };
}

export function createAgentTransport<TPageCtx>(options: {
  endpoint: string;
  headers?: UseAgentChatOptions<TPageCtx>['headers'];
  customFetch?: typeof fetch;
  bridge: TransportBridge<TPageCtx>;
}): DefaultChatTransport<AgentUIMessage> {
  const { endpoint, headers, customFetch, bridge } = options;
  const sessionAwareFetch: typeof fetch = async (input, init) => {
    const baseFetch = customFetch ?? globalThis.fetch.bind(globalThis);
    const response = await baseFetch(input, init);
    bridge.applyServerSessionId(response.headers.get(SESSION_ID_HEADER));
    return response;
  };

  return new DefaultChatTransport<AgentUIMessage>({
    api: endpoint,
    headers,
    fetch: sessionAwareFetch,
    // Send only the latest user message + live session/page context; the server loads canonical history by sessionId.
    prepareSendMessagesRequest: ({ messages, body }) => ({
      body: buildCompactChatRequestBody({
        messages,
        extraBody: {
          ...bridge.buildRequestBody(),
          ...(body ?? {}),
        },
      }),
    }),
  });
}

export function useAgentChat<TPageCtx = unknown>(
  options: UseAgentChatOptions<TPageCtx> = {},
): UseAgentChatResult {
  const {
    endpoint = '/api/agent/chat',
    sessionId: initialSessionId,
    initialMessages = [],
    getPageContext,
    actionHandlers,
    headers,
    fetch: customFetch,
    onSessionId,
    onError,
    onFinish,
  } = options;

  const [sessionId, setSessionId] = useState<string | undefined>(initialSessionId);

  const [dispatcher] = useState(() => {
    const instance = createActionDispatcher(actionHandlers);
    instance.markSeen(extractActionIds(initialMessages));
    return instance;
  });

  const [bridge] = useState(() =>
    createTransportBridge<TPageCtx>({
      sessionId: initialSessionId,
      getPageContext,
      onSessionId,
      setSessionId,
    }),
  );

  useEffect(() => {
    bridge.sync({ sessionId, getPageContext, onSessionId, setSessionId });
  }, [bridge, sessionId, getPageContext, onSessionId]);

  useEffect(() => {
    dispatcher.setHandlers(actionHandlers ?? {});
  }, [dispatcher, actionHandlers]);

  const transport = useMemo(
    () => createAgentTransport({ endpoint, headers, customFetch, bridge }),
    [customFetch, endpoint, headers, bridge],
  );

  const {
    messages,
    status,
    error,
    sendMessage: chatSendMessage,
    setMessages: chatSetMessages,
    stop,
    regenerate,
    clearError,
    addToolOutput: chatAddToolOutput,
  } = useChat<AgentUIMessage>({
    messages: initialMessages,
    transport,
    onData: (dataPart) => {
      if (dataPart.type === 'data-ui-action' && dataPart.data) {
        dispatcher.dispatch(dataPart.data);
      }
    },
    onError,
    onFinish: ({ message }) => {
      onFinish?.(message);
    },
  });

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      await chatSendMessage({ text: trimmed });
    },
    [chatSendMessage],
  );

  const loadHistory = useCallback(
    (nextSessionId: string | undefined, nextMessages: AgentUIMessage[]) => {
      // Stop any in-flight stream and clear stale error state before switching sessions.
      void stop();
      clearError();
      // Pre-seed seen action IDs before setting messages so history playback never replays UI actions.
      dispatcher.markSeen(extractActionIds(nextMessages));
      bridge.setSessionId(nextSessionId);
      setSessionId(nextSessionId);
      chatSetMessages(nextMessages);
    },
    [bridge, chatSetMessages, clearError, dispatcher, stop],
  );

  const newSession = useCallback(() => {
    void stop();
    clearError();
    bridge.setSessionId(undefined);
    setSessionId(undefined);
    chatSetMessages([]);
  }, [bridge, chatSetMessages, clearError, stop]);

  const addToolOutput = useCallback(
    async (opts: { tool: string; toolCallId: string; output: unknown }) => {
      await chatAddToolOutput(opts as Parameters<typeof chatAddToolOutput>[0]);
    },
    [chatAddToolOutput],
  );

  const messagesWithCards = useMemo<AgentMessageView[]>(
    () =>
      messages.map((message) => ({
        message,
        cards: extractCardsFromMessage(message),
      })),
    [messages],
  );

  const followups = useMemo(() => extractFollowupsFromMessages(messages), [messages]);

  return {
    sessionId,
    messages,
    messagesWithCards,
    followups,
    status,
    isStreaming: status === 'submitted' || status === 'streaming',
    error,
    sendMessage,
    stop,
    regenerate,
    loadHistory,
    newSession,
    clearError,
    addToolOutput,
  };
}
