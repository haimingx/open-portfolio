'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  useAgentChat,
  type ActionHandlerMap,
  type AgentSession,
  type AgentUIMessage,
  type StoredMessage,
} from '@/lib/agent-core/client';
import {
  getSuggestedPrompts,
  scopeKeyForContext,
  type FocusedEntity,
  type PortfolioPageContext,
} from '@/lib/portfolio-agent/context';
import { SparklesIcon } from '../icons';
import { AgentMessages } from './agent-messages';
import { createPortfolioCardRegistry } from './cards';
import { useDrawerScrollIsolation } from './scroll-lock';
import { useStickToBottom } from './use-stick-to-bottom';

interface AgentMeResponse {
  actor: {
    kind: 'authenticated' | 'anonymous' | 'none';
    authenticated: boolean;
    user?: { id: string; name?: string | null; email?: string | null } | null;
  };
  persistenceEnabled: boolean;
  authEnabled: boolean;
  providers: { google: boolean; twitter: boolean };
}

function PlusIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
      <path d="M8 3.25v9.5M3.25 8h9.5" />
    </svg>
  );
}

function HistoryIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
      <circle cx="8" cy="8" r="5.25" />
      <path d="M8 5v3.25l2.25 1.25" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
      <path d="M4.25 4.25l7.5 7.5M11.75 4.25l-7.5 7.5" />
    </svg>
  );
}

function DeleteCrossIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
      <path d="M3 3l6 6M9 3l-6 6" />
    </svg>
  );
}

function ArrowUpIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M8 12.5V3.5M4 7.25 8 3.25l4 4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ArrowDownIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M8 3.5v9M4 8.75 8 12.75l4-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function StopSquareIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
      <rect x="2" y="2" width="8" height="8" rx="1" />
    </svg>
  );
}

function storedToUiMessages(messages: StoredMessage[]): AgentUIMessage[] {
  return messages.map((m) => ({
    id: m.id,
    role: m.role,
    parts: m.parts as unknown as AgentUIMessage['parts'],
  }));
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d`;
  const diffMo = Math.floor(diffDay / 30);
  return `${diffMo}mo`;
}

export function AgentDrawer({
  open,
  isOverlay = false,
  autoFocusNonce = 0,
  pageContext,
  actionHandlers,
  pendingPrompt,
  onConsumePendingPrompt,
  onClose,
  onStreamingChange,
  currentWidth = 360,
  minWidth = 300,
  maxWidth = 880,
  isResizing = false,
  onResizingChange,
  onResizeWidth,
  onResetWidth,
}: {
  open: boolean;
  isOverlay?: boolean;
  autoFocusNonce?: number;
  pageContext: PortfolioPageContext;
  actionHandlers: ActionHandlerMap;
  pendingPrompt: { text: string; focusedEntity?: FocusedEntity; nonce: number } | null;
  onConsumePendingPrompt: () => void;
  onClose: (options?: { restoreFocus?: boolean }) => void;
  onStreamingChange?: (isStreaming: boolean) => void;
  currentWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  isResizing?: boolean;
  onResizingChange?: (resizing: boolean) => void;
  onResizeWidth?: (width: number, commit: boolean) => void;
  onResetWidth?: () => void;
}) {
  const [input, setInput] = useState('');
  const [promptNonce, setPromptNonce] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [me, setMe] = useState<AgentMeResponse | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodyContentRef = useRef<HTMLDivElement>(null);
  const historyBtnRef = useRef<HTMLButtonElement>(null);
  const historyPopoverRef = useRef<HTMLDivElement>(null);
  const historyListRef = useRef<HTMLDivElement>(null);
  const lastConsumedNonceRef = useRef<number>(0);
  const lastFocusNonceRef = useRef<number>(0);
  const oneShotFocusRef = useRef<FocusedEntity | null>(null);

  const pageContextRef = useRef(pageContext);
  useEffect(() => {
    pageContextRef.current = pageContext;
  }, [pageContext]);

  // Clear any unconsumed one-shot focus whenever the drawer closes or the user navigates/changes chain filter.
  const activeWalletAddr = pageContext.wallet?.address;
  const activeViewChain = pageContext.view?.chain;
  useEffect(() => {
    if (!open) {
      oneShotFocusRef.current = null;
    }
  }, [open, activeWalletAddr, activeViewChain]);

  const getPageContext = useCallback((): PortfolioPageContext => {
    const base = pageContextRef.current;
    const ephemeral = oneShotFocusRef.current;
    if (!ephemeral) return base;
    // Consume one-shot focusedEntity atomically so subsequent turns never inherit stale row focus.
    oneShotFocusRef.current = null;
    return { ...base, focusedEntity: ephemeral };
  }, []);

  const chat = useAgentChat<PortfolioPageContext>({
    endpoint: '/api/agent/chat',
    getPageContext,
    actionHandlers,
  });

  useEffect(() => {
    onStreamingChange?.(chat.isStreaming);
  }, [chat.isStreaming, onStreamingChange]);

  useEffect(() => {
    return () => {
      onStreamingChange?.(false);
    };
  }, [onStreamingChange]);

  const cardRegistry = useMemo(
    () =>
      createPortfolioCardRegistry({
        currentWalletAddress: activeWalletAddr?.toLowerCase() ?? null,
        onFocusItem: (kind, key) => {
          if (isOverlay) {
            setHistoryOpen(false);
            onClose({ restoreFocus: false });
          }
          void actionHandlers.ui_focus_item?.(
            { kind, key },
            { actionId: `card:${key}`, name: 'ui_focus_item', args: { kind, key } },
          );
        },
        onFilterChain: (chain) => {
          void actionHandlers.ui_filter_chain?.(
            { chain },
            { actionId: `card:chain:${chain ?? 'all'}`, name: 'ui_filter_chain', args: { chain } },
          );
        },
        onNavigateWallet: (wallet) => {
          void actionHandlers.ui_navigate?.(
            { target: { type: 'wallet', wallet } },
            { actionId: `card:nav:${wallet}`, name: 'ui_navigate', args: { target: { type: 'wallet', wallet } } },
          );
        },
        onNavigateCompare: (first, second) => {
          void actionHandlers.ui_navigate?.(
            { target: { type: 'compare', first, second } },
            { actionId: `card:vs:${first}:${second}`, name: 'ui_navigate', args: { target: { type: 'compare', first, second } } },
          );
        },
        onOpenPageStudio: (pageId, slug) => {
          void actionHandlers.ui_open_page_studio?.(
            { pageId, slug, action: 'open' },
            { actionId: `card:studio:${pageId}`, name: 'ui_open_page_studio', args: { pageId, slug, action: 'open' } },
          );
        },
      }),
    [actionHandlers, activeWalletAddr, isOverlay, onClose],
  );

  useDrawerScrollIsolation({
    locked: open && isOverlay,
    containHistory: open && historyOpen,
    drawerRef,
    historyListRef,
  });

  // Sync subtle bottom hairline weight with the host .top bar on scroll (height is pure CSS --topbar-h).
  useEffect(() => {
    if (!open) return;
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [open]);

  // Layered Escape handling: TopBar popover / native Share dialog first -> History popover -> Assistant panel.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('dialog[open]') || document.querySelector('.top .popover')) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if (historyOpen) {
        setHistoryOpen(false);
        historyBtnRef.current?.focus();
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, historyOpen, onClose]);

  // Close floating History popover when clicking outside the popover or its trigger button.
  useEffect(() => {
    if (!open || !historyOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (historyPopoverRef.current?.contains(target)) return;
      if (historyBtnRef.current?.contains(target)) return;
      setHistoryOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, historyOpen]);

  // Only focus composer on explicit user-initiated opens on fine-pointer devices (never on passive default-open or coarse touch).
  useEffect(() => {
    if (open && autoFocusNonce > lastFocusNonceRef.current) {
      lastFocusNonceRef.current = autoFocusNonce;
      if (!window.matchMedia('(pointer: coarse)').matches) {
        inputRef.current?.focus({ preventScroll: true });
      }
    }
  }, [open, autoFocusNonce]);

  // Auto-size single-row textarea cleanly between 30px and 132px and reset after submit.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(132, Math.max(30, el.scrollHeight))}px`;
  }, [input]);

  const scrollFollowTrigger = useMemo(
    () => ({ messages: chat.messages, status: chat.status, hasError: Boolean(chat.error) }),
    [chat.messages, chat.status, chat.error],
  );

  const { showJumpToBottom, scrollToBottom, pinToBottom } = useStickToBottom({
    containerRef: bodyRef,
    contentRef: bodyContentRef,
    enabled: open,
    contentTrigger: scrollFollowTrigger,
  });

  // Dispatch prefilled prompt with optional one-shot focusedEntity when triggered from a table row Ask micro-button.
  useEffect(() => {
    if (!open || !pendingPrompt || pendingPrompt.nonce === lastConsumedNonceRef.current) return;
    lastConsumedNonceRef.current = pendingPrompt.nonce;
    oneShotFocusRef.current = pendingPrompt.focusedEntity ?? null;
    onConsumePendingPrompt();
    pinToBottom();
    void chat.sendMessage(pendingPrompt.text);
  }, [open, pendingPrompt, onConsumePendingPrompt, pinToBottom, chat]);

  const scopeKey = scopeKeyForContext(pageContext);

  const refreshSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const qs = new URLSearchParams({ scopeKey, limit: '30' });
      const res = await fetch(`/api/agent/sessions?${qs.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { sessions?: AgentSession[] };
        setSessions(data.sessions ?? []);
      }
    } finally {
      setLoadingSessions(false);
    }
  }, [scopeKey]);

  const refreshMe = useCallback(async () => {
    if (me) return;
    try {
      const res = await fetch('/api/agent/me', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as AgentMeResponse;
        setMe(data);
      }
    } catch {
      // Non-fatal: keep History usable without auth sync banner.
    }
  }, [me]);

  const toggleHistory = () => {
    const next = !historyOpen;
    setHistoryOpen(next);
    if (next) {
      void refreshSessions();
      void refreshMe();
    }
  };

  const selectSession = async (id: string) => {
    const res = await fetch(`/api/agent/sessions/${encodeURIComponent(id)}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = (await res.json()) as { session: AgentSession; messages: StoredMessage[] };
    oneShotFocusRef.current = null;
    pinToBottom();
    chat.loadHistory(data.session.id, storedToUiMessages(data.messages));
    setHistoryOpen(false);
  };

  const removeSession = async (id: string) => {
    const res = await fetch(`/api/agent/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) return;
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (chat.sessionId === id) {
      oneShotFocusRef.current = null;
      pinToBottom();
      chat.newSession();
    }
  };

  const handleSubmit = (event?: FormEvent) => {
    event?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || chat.isStreaming) return;
    oneShotFocusRef.current = null;
    setInput('');
    pinToBottom();
    void chat.sendMessage(trimmed);
  };

  const handlePromptClick = (prompt: string) => {
    if (chat.isStreaming) return;
    oneShotFocusRef.current = null;
    pinToBottom();
    void chat.sendMessage(prompt);
  };

  const startSocialSignIn = async (provider: 'google' | 'twitter') => {
    try {
      const res = await fetch('/api/auth/sign-in/social', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, callbackURL: window.location.href }),
      });
      if (res.ok) {
        const data = (await res.json()) as { url?: string };
        if (data.url) window.location.assign(data.url);
      }
    } catch {
      // Non-fatal: keep user on current view.
    }
  };

  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, []);

  const handleResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || !onResizeWidth) return;
      event.preventDefault();
      cleanupDragRef.current?.();

      const prevUserSelect = document.documentElement.style.userSelect;
      const prevCursor = document.documentElement.style.cursor;
      document.documentElement.style.userSelect = 'none';
      document.documentElement.style.cursor = 'col-resize';
      onResizingChange?.(true);

      let latestWidth: number | null = null;

      const onPointerMove = (moveEvent: PointerEvent) => {
        const nextWidth = document.documentElement.clientWidth - moveEvent.clientX;
        latestWidth = nextWidth;
        onResizeWidth(nextWidth, false);
      };

      const finish = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        document.documentElement.style.userSelect = prevUserSelect;
        document.documentElement.style.cursor = prevCursor;
        onResizingChange?.(false);
        if (latestWidth !== null) {
          onResizeWidth(latestWidth, true);
        }
        cleanupDragRef.current = null;
      };

      cleanupDragRef.current = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        document.documentElement.style.userSelect = prevUserSelect;
        document.documentElement.style.cursor = prevCursor;
        onResizingChange?.(false);
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [onResizeWidth, onResizingChange],
  );

  const handleResizeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!onResizeWidth) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        onResizeWidth(currentWidth + 24, true);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        onResizeWidth(currentWidth - 24, true);
      } else if (event.key === 'Home') {
        event.preventDefault();
        onResetWidth?.();
      }
    },
    [currentWidth, onResizeWidth, onResetWidth],
  );

  const suggested = getSuggestedPrompts(pageContext, promptNonce);
  const isBusy = chat.status === 'submitted' || chat.status === 'streaming';
  const isHistoryVisible = open && historyOpen;
  const showAuthSync =
    Boolean(me?.authEnabled) &&
    !me?.actor.authenticated &&
    Boolean(me?.providers.google || me?.providers.twitter);

  const handleClose = () => {
    setHistoryOpen(false);
    onClose();
  };

  return (
    <>
      {open && <div className="agent-backdrop" onClick={handleClose} aria-hidden="true" />}
      <aside
        ref={drawerRef}
        className={open ? 'agent-drawer' : 'agent-drawer agent-drawer-closed'}
        role="complementary"
        aria-label="Assistant"
        data-testid="agent-drawer"
        data-open={open ? 'true' : 'false'}
        hidden={!open}
        aria-hidden={!open || undefined}
        inert={!open || undefined}
        data-resizing={isResizing ? 'true' : undefined}
      >
        <div
          className="agent-resize-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize assistant panel"
          aria-valuemin={minWidth}
          aria-valuemax={maxWidth}
          aria-valuenow={currentWidth}
          tabIndex={0}
          data-resizing={isResizing ? 'true' : undefined}
          onPointerDown={handleResizePointerDown}
          onDoubleClick={onResetWidth}
          onKeyDown={handleResizeKeyDown}
        />
        <div className="agent-header" data-scrolled={scrolled ? 'true' : undefined}>
          <div className="agent-header-title">
            <SparklesIcon
              size={16}
              className={isBusy ? 'agent-brand-icon is-streaming' : 'agent-brand-icon'}
            />
            <span className="agent-brand-label">Assistant</span>
          </div>
          <div className="agent-header-actions">
            <button
              type="button"
              className="agent-icon-btn"
              aria-label="New chat"
              title="New chat"
              onClick={() => {
                oneShotFocusRef.current = null;
                pinToBottom();
                chat.newSession();
                setPromptNonce((n) => n + 1);
                setHistoryOpen(false);
              }}
            >
              <PlusIcon />
            </button>
            <button
              ref={historyBtnRef}
              type="button"
              className="agent-icon-btn"
              aria-label="History"
              title="History"
              aria-haspopup="dialog"
              aria-expanded={historyOpen}
              onClick={toggleHistory}
            >
              <HistoryIcon />
            </button>
            <span className="agent-header-sep" aria-hidden="true" />
            <button
              type="button"
              className="agent-icon-btn"
              aria-label="Close Assistant"
              title="Close (Esc)"
              onClick={handleClose}
            >
              <CloseIcon />
            </button>
          </div>

          {isHistoryVisible && (
            <div
              ref={historyPopoverRef}
              className="agent-history-popover"
              data-testid="agent-history-panel"
              role="dialog"
              aria-label="Recent chats"
            >
              {loadingSessions ? (
                <div className="agent-history-status">Loading…</div>
              ) : sessions.length === 0 ? (
                <div className="agent-history-status">No recent chats</div>
              ) : (
                <div ref={historyListRef} className="agent-history-list">
                  {sessions.map((s) => (
                    <div
                      key={s.id}
                      className="agent-history-item"
                      data-active={chat.sessionId === s.id}
                    >
                      <button
                        type="button"
                        className="agent-history-select"
                        onClick={() => void selectSession(s.id)}
                      >
                        <span
                          className="agent-history-title"
                          title={s.title || 'Untitled chat'}
                        >
                          {s.title || 'Untitled chat'}
                        </span>
                        <span className="agent-history-time">{formatRelativeTime(s.updatedAt)}</span>
                      </button>
                      <button
                        type="button"
                        className="agent-history-delete"
                        aria-label={`Delete ${s.title || 'chat'}`}
                        title="Delete"
                        onClick={() => void removeSession(s.id)}
                      >
                        <DeleteCrossIcon />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {showAuthSync && (
                <div className="agent-auth-banner">
                  <span>Sync across devices</span>
                  <div className="agent-auth-links">
                    {me?.providers.google && (
                      <button
                        type="button"
                        className="agent-auth-btn"
                        onClick={() => void startSocialSignIn('google')}
                      >
                        Google
                      </button>
                    )}
                    {me?.providers.twitter && (
                      <button
                        type="button"
                        className="agent-auth-btn"
                        onClick={() => void startSocialSignIn('twitter')}
                      >
                        X
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {isHistoryVisible && (
          <div
            className="agent-history-scrim"
            data-testid="agent-history-scrim"
            aria-hidden="true"
            onClick={() => setHistoryOpen(false)}
          />
        )}

        <div className="agent-body-wrap">
          <div className="agent-body" ref={bodyRef}>
            <div className="agent-body-inner" ref={bodyContentRef}>
              {chat.messagesWithCards.length === 0 ? (
                <div className="agent-empty">
                  <p className="agent-empty-title">Ask about this portfolio</p>
                  <div className="agent-prompt-list" data-testid="agent-suggested-prompts">
                    {suggested.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        className="agent-prompt-chip"
                        onClick={() => handlePromptClick(item.prompt)}
                      >
                        <span className="agent-prompt-chip-label">{item.label}</span>
                        <span className="agent-prompt-chip-arrow" aria-hidden="true">→</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <AgentMessages
                  messagesWithCards={chat.messagesWithCards}
                  cardRegistry={cardRegistry}
                  status={chat.status}
                  isStreaming={chat.isStreaming}
                />
              )}

              {chat.error && (
                <div className="agent-error" role="alert" data-testid="agent-error">
                  <span className="agent-error-text">
                    {chat.error.message || 'Something went wrong.'}
                  </span>
                  <span className="agent-error-actions">
                    {chat.messages.length > 0 && (
                      <button
                        type="button"
                        className="agent-error-action"
                        onClick={() => {
                          pinToBottom();
                          void chat.regenerate();
                        }}
                        disabled={chat.isStreaming}
                      >
                        Retry
                      </button>
                    )}
                    <button
                      type="button"
                      className="agent-error-action"
                      onClick={() => chat.clearError()}
                    >
                      Dismiss
                    </button>
                  </span>
                </div>
              )}
            </div>
          </div>

          {showJumpToBottom && !isHistoryVisible && (
            <button
              type="button"
              className="agent-scroll-bottom"
              aria-label="Scroll to bottom"
              title="Scroll to bottom"
              data-testid="agent-scroll-bottom"
              onClick={() => scrollToBottom({ behavior: 'smooth' })}
            >
              <ArrowDownIcon />
            </button>
          )}
        </div>

        <form className="agent-composer" data-testid="agent-composer" onSubmit={handleSubmit}>
          <div className="agent-composer-box">
            <textarea
              ref={inputRef}
              className="agent-input"
              rows={1}
              placeholder={chat.messagesWithCards.length === 0 ? 'Ask anything…' : 'Ask a follow-up…'}
              aria-label="Ask Assistant"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
            />
            {chat.isStreaming ? (
              <button
                type="button"
                className="agent-send-btn"
                aria-label="Stop generating"
                title="Stop generating"
                onClick={() => void chat.stop()}
              >
                <StopSquareIcon />
              </button>
            ) : (
              <button
                type="submit"
                className="agent-send-btn"
                aria-label="Send"
                title="Send message"
                disabled={!input.trim()}
              >
                <ArrowUpIcon />
              </button>
            )}
          </div>
        </form>
      </aside>
    </>
  );
}
