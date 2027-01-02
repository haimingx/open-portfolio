'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from 'react';
import { Brand } from '@/components/brand';
import { ThemeToggle } from '@/components/theme-toggle';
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
  type SuggestedPromptIcon,
} from '@/lib/portfolio-agent/context';
import { AssistantSparkle, CloseIcon, PlusIcon } from '../icons';
import { AgentMessages } from './agent-messages';
import { createPortfolioCardRegistry } from './cards';
import {
  isChatEmptyLanding,
  nextChatLandingSeed,
  pickChatLandingContent,
} from './chat-state';
import {
  findLatestFolioCardElement,
  folioEditPath,
  resolveFolioRowClick,
} from './folio-locate';
import { shouldCloseOnEscape } from './page-controller';
import { useDrawerScrollIsolation } from './scroll-lock';
import { useHorizontalResize } from './use-horizontal-resize';
import type { PageStudioController, PageStudioPageSummary } from './use-page-studio';
import { useStickToBottom } from './use-stick-to-bottom';
import {
  SidebarPanelIcon,
  WorkspaceLists,
  WorkspaceSidebar,
  type WorkspaceTab,
} from './workspace-sidebar';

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

const WIDE_SIDEBAR_MEDIA = '(min-width: 1024px)';
const LANDING_DESKTOP_MEDIA = '(min-width: 720px)';
const CHAT_SESSION_PATH_RE = /^\/chat\/([^/?#]+)$/;
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function subscribeWideSidebar(cb: () => void): () => void {
  const mql = window.matchMedia(WIDE_SIDEBAR_MEDIA);
  mql.addEventListener('change', cb);
  return () => mql.removeEventListener('change', cb);
}

function getIsWideSidebar(): boolean {
  return window.matchMedia(WIDE_SIDEBAR_MEDIA).matches;
}

function parseChatPathSessionId(pathname: string): string | null {
  const match = CHAT_SESSION_PATH_RE.exec(pathname);
  if (!match) return null;
  try {
    const decoded = decodeURIComponent(match[1]).trim();
    return decoded || null;
  } catch {
    return null;
  }
}

function HistoryIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
      <circle cx="8" cy="8" r="5.25" />
      <path d="M8 5v3.25l2.25 1.25" />
    </svg>
  );
}

function ExpandIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
      <path d="M9.5 3h3.5v3.5M6.5 13H3V9.5" />
      <path d="M12.75 3.25 9 7M3.25 12.75 7 9" />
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
      <rect x="2" y="2" width="8" height="8" rx="0" />
    </svg>
  );
}

function StarterPromptIcon({ kind }: { kind?: SuggestedPromptIcon }) {
  switch (kind) {
    case 'compare':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 5.25h9.5M10 2.75 12.5 5.25 10 7.75" />
          <path d="M13 10.75H3.5M6 8.25 3.5 10.75 6 13.25" />
        </svg>
      );
    case 'folio':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
          <rect x="2.5" y="2.5" width="11" height="11" rx="1" />
          <path d="M2.5 6.5h11M7.5 6.5v7" />
        </svg>
      );
    case 'market':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2.5 11.5 6 8l2.5 2.25 5-5.75" />
          <path d="M10.5 4.5h3v3" />
        </svg>
      );
    case 'wallet':
    default:
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="2.25" y="3.5" width="11.5" height="9" rx="1.25" />
          <path d="M9.75 8h4" />
          <circle cx="10.25" cy="8" r="0.6" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}

function storedToUiMessages(messages: StoredMessage[]): AgentUIMessage[] {
  return messages.map((m) => ({
    id: m.id,
    role: m.role,
    parts: m.parts as unknown as AgentUIMessage['parts'],
  }));
}

export function AgentDrawer({
  variant = 'drawer',
  open = true,
  isOverlay = false,
  isStudioRoute = false,
  initialSessionId = null,
  initialMessages,
  initialLandingSeed = 0,
  autoFocusNonce = 0,
  pageContext,
  actionHandlers,
  pendingPrompt = null,
  onConsumePendingPrompt,
  composerPrefill = null,
  onConsumeComposerPrefill,
  onClose,
  onExpandToChat,
  onNavigateStudioInPlace,
  studio,
  onStreamingChange,
  currentWidth = 360,
  minWidth = 300,
  maxWidth = 880,
  isResizing = false,
  onResizingChange,
  onResizeWidth,
  onResetWidth,
}: {
  variant?: 'drawer' | 'workspace';
  open?: boolean;
  isOverlay?: boolean;
  isStudioRoute?: boolean;
  initialSessionId?: string | null;
  initialMessages?: StoredMessage[];
  initialLandingSeed?: number;
  autoFocusNonce?: number;
  pageContext: PortfolioPageContext;
  actionHandlers: ActionHandlerMap;
  pendingPrompt?: { text: string; focusedEntity?: FocusedEntity; nonce: number } | null;
  onConsumePendingPrompt?: () => void;
  composerPrefill?: { text: string; nonce: number } | null;
  onConsumeComposerPrefill?: () => void;
  onClose?: (options?: { restoreFocus?: boolean }) => void;
  onExpandToChat?: (sessionId?: string | null) => void;
  onNavigateStudioInPlace?: (slug: string) => void;
  studio?: PageStudioController;
  onStreamingChange?: (isStreaming: boolean) => void;
  currentWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  isResizing?: boolean;
  onResizingChange?: (resizing: boolean) => void;
  onResizeWidth?: (width: number, commit: boolean) => void;
  onResetWidth?: () => void;
}) {
  const isWorkspace = variant === 'workspace';
  const isOpen = isWorkspace ? true : open;

  const [input, setInput] = useState('');
  const [promptNonce, setPromptNonce] = useState(0);
  const [landingSeed, setLandingSeed] = useState(initialLandingSeed);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('chats');
  const [sidebarOverride, setSidebarOverride] = useState<boolean | null>(null);
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [isLoadingSession, setIsLoadingSession] = useState(false);
  const [me, setMe] = useState<AgentMeResponse | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [locatedFolioId, setLocatedFolioId] = useState<string | null>(null);
  const [highlightedFolioId, setHighlightedFolioId] = useState<string | null>(null);
  const isWideDesktop = useSyncExternalStore(
    subscribeWideSidebar,
    getIsWideSidebar,
    () => false,
  );
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composerRef = useRef<HTMLFormElement>(null);
  const composerTopRef = useRef<number | null>(null);
  const sessionLoadSeqRef = useRef(0);
  const containerRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodyContentRef = useRef<HTMLDivElement>(null);
  const historyBtnRef = useRef<HTMLButtonElement>(null);
  const historyPopoverRef = useRef<HTMLDivElement>(null);
  const historyListRef = useRef<HTMLDivElement>(null);
  const lastConsumedNonceRef = useRef<number>(0);
  const lastPrefillNonceRef = useRef<number>(0);
  const lastFocusNonceRef = useRef<number>(0);
  const hydratedSourceSessionRef = useRef<string | null>(null);
  const landedSessionRef = useRef<string | undefined>(undefined);
  const oneShotFocusRef = useRef<FocusedEntity | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const locateReqSeqRef = useRef(0);
  const pendingLocateRef = useRef<{
    pageId: string;
    slug: string;
    sessionId: string;
  } | null>(null);

  const pageContextRef = useRef(pageContext);
  useEffect(() => {
    pageContextRef.current = pageContext;
  }, [pageContext]);

  const activeWalletAddr = pageContext.wallet?.address;
  const activeViewChain = pageContext.view?.chain;
  useEffect(() => {
    if (!isOpen) {
      oneShotFocusRef.current = null;
    }
  }, [isOpen, activeWalletAddr, activeViewChain]);

  const getPageContext = useCallback((): PortfolioPageContext => {
    const base = pageContextRef.current;
    const ephemeral = oneShotFocusRef.current;
    if (!ephemeral) return base;
    oneShotFocusRef.current = null;
    return { ...base, focusedEntity: ephemeral };
  }, []);

  const scopeKey = scopeKeyForContext(pageContext);

  const refreshSessions = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!options?.silent) setLoadingSessions(true);
      try {
        const qs = new URLSearchParams({ limit: '30' });
        if (!isWorkspace) {
          qs.set('scopeKey', scopeKey);
        }
        const res = await fetch(`/api/agent/sessions?${qs.toString()}`, { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as { sessions?: AgentSession[] };
          setSessions(data.sessions ?? []);
        }
      } finally {
        if (!options?.silent) setLoadingSessions(false);
      }
    },
    [isWorkspace, scopeKey],
  );

  // First-class /chat route: stabilize URL to /chat/[id] on message #1 without remounting or interrupting SSE.
  const handleWorkspaceSessionId = useCallback(
    (newSessionId: string) => {
      if (!isWorkspace || typeof window === 'undefined') return;
      const targetPath = `/chat/${encodeURIComponent(newSessionId)}`;
      if (window.location.pathname !== targetPath) {
        window.history.replaceState({ chatSessionId: newSessionId }, '', targetPath);
      }
    },
    [isWorkspace],
  );

  const handleChatFinish = useCallback(() => {
    if (!isWorkspace) return;
    void refreshSessions({ silent: true });
  }, [isWorkspace, refreshSessions]);

  const initialUiMessages = useMemo(
    () => (isWorkspace && initialMessages?.length ? storedToUiMessages(initialMessages) : undefined),
    [isWorkspace, initialMessages],
  );

  const chat = useAgentChat<PortfolioPageContext>({
    endpoint: '/api/agent/chat',
    sessionId: isWorkspace ? (initialSessionId ?? undefined) : undefined,
    initialMessages: initialUiMessages,
    getPageContext,
    actionHandlers,
    onSessionId: handleWorkspaceSessionId,
    onFinish: handleChatFinish,
  });

  useEffect(() => {
    onStreamingChange?.(chat.isStreaming);
  }, [chat.isStreaming, onStreamingChange]);

  useEffect(() => {
    return () => {
      onStreamingChange?.(false);
    };
  }, [onStreamingChange]);

  // On /folio/[slug]/edit docked drawer, resume the folio's sourceSessionId cleanly (silently ignored on 404).
  const loadChatHistory = chat.loadHistory;
  const resetChatSession = chat.newSession;
  useEffect(() => {
    if (isWorkspace || !initialSessionId) return;
    if (hydratedSourceSessionRef.current === initialSessionId) return;

    let cancelled = false;
    void fetch(`/api/agent/sessions/${encodeURIComponent(initialSessionId)}`, {
      cache: 'no-store',
    })
      .then((res) =>
        res.ok
          ? (res.json() as Promise<{ session: AgentSession; messages: StoredMessage[] }>)
          : null,
      )
      .then((data) => {
        if (cancelled) return;
        hydratedSourceSessionRef.current = initialSessionId;
        if (data?.session?.id) {
          loadChatHistory(data.session.id, storedToUiMessages(data.messages ?? []));
        }
      })
      .catch(() => {
        // Non-fatal: keep fresh chat if session cannot be loaded.
      });
    return () => {
      cancelled = true;
    };
  }, [isWorkspace, initialSessionId, loadChatHistory]);

  // Support native browser Back/Forward across /chat and /chat/[id] without remounting the sidebar.
  useEffect(() => {
    if (!isWorkspace || typeof window === 'undefined') return;
    let cancelled = false;

    const onPopState = () => {
      const targetId = parseChatPathSessionId(window.location.pathname);
      const loadSeq = (sessionLoadSeqRef.current += 1);
      if (!targetId) {
        setIsLoadingSession(false);
        resetChatSession();
        return;
      }
      setIsLoadingSession(true);
      void fetch(`/api/agent/sessions/${encodeURIComponent(targetId)}`, { cache: 'no-store' })
        .then((res) =>
          res.ok
            ? (res.json() as Promise<{ session: AgentSession; messages: StoredMessage[] }>)
            : null,
        )
        .then((data) => {
          if (cancelled || sessionLoadSeqRef.current !== loadSeq) return;
          if (data?.session?.id) {
            loadChatHistory(data.session.id, storedToUiMessages(data.messages ?? []));
          } else {
            resetChatSession();
            window.history.replaceState({ chatSessionId: null }, '', '/chat');
          }
        })
        .catch(() => {
          // Keep current state on transient network error.
        })
        .finally(() => {
          if (!cancelled && sessionLoadSeqRef.current === loadSeq) {
            setIsLoadingSession(false);
          }
        });
    };

    window.addEventListener('popstate', onPopState);
    return () => {
      cancelled = true;
      window.removeEventListener('popstate', onPopState);
    };
  }, [isWorkspace, loadChatHistory, resetChatSession]);

  // Only treat a folio as "Viewing" when the user is actually looking at it side-by-side on /folio/[slug]/edit.
  const activeStudioPageId =
    !isWorkspace && isStudioRoute && isOpen && !isOverlay
      ? (studio?.activePageId ?? null)
      : null;
  const studioGetHydratedPage = studio?.getHydratedPage;
  const studioExpandedInlineIds = studio?.expandedInlineIds;
  const studioInlinePreviews = studio?.inlinePreviews;
  const studioToggleInline = studio?.toggleInlinePreview;
  const studioFetchInline = studio?.fetchInlinePreview;
  const studioPublishById = studio?.publishPageById;
  const studioRestorePage = studio?.restorePage;

  const cardRegistry = useMemo(
    () =>
      createPortfolioCardRegistry({
        currentWalletAddress: activeWalletAddr?.toLowerCase() ?? null,
        activeStudioPageId,
        highlightedFolioId,
        getHydratedPage: studioGetHydratedPage,
        expandedInlineIds: studioExpandedInlineIds,
        inlinePreviews: studioInlinePreviews,
        onToggleInlinePreview: studioToggleInline,
        onRetryInlinePreview: studioFetchInline
          ? (id) => void studioFetchInline(id, true)
          : undefined,
        onPublishInlineBrief: studioPublishById
          ? (id) => void studioPublishById(id)
          : undefined,
        onRestoreInlineFolio: studioRestorePage
          ? (id) => void studioRestorePage(id)
          : undefined,
        onFocusItem: (kind, key) => {
          if (!isWorkspace && isOverlay) {
            setHistoryOpen(false);
            onClose?.({ restoreFocus: false });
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
      }),
    [
      actionHandlers,
      activeStudioPageId,
      activeWalletAddr,
      highlightedFolioId,
      isOverlay,
      isWorkspace,
      onClose,
      studioExpandedInlineIds,
      studioFetchInline,
      studioGetHydratedPage,
      studioInlinePreviews,
      studioPublishById,
      studioRestorePage,
      studioToggleInline,
    ],
  );

  useDrawerScrollIsolation({
    locked: !isWorkspace && isOpen && isOverlay,
    containHistory: isOpen && historyOpen,
    drawerRef: containerRef,
    historyListRef,
  });

  useEffect(() => {
    if (!isOpen || isWorkspace) return;
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [isOpen, isWorkspace]);

  // Layered Escape handling: top-layer dialog/popover first -> History popover -> close docked drawer (never closes /chat route).
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (isWorkspace) {
        if (!historyOpen) return;
        event.stopImmediatePropagation();
        event.preventDefault();
        setHistoryOpen(false);
        historyBtnRef.current?.focus();
        return;
      }
      const hasTopLayerOverlay = Boolean(
        document.querySelector('dialog[open]') ||
          document.querySelector('[data-testid="share-scoped-dialog"]') ||
          document.querySelector('.top .popover') ||
          document.querySelector('.studio-palette-popover'),
      );
      const outcome = shouldCloseOnEscape(isOpen, { hasTopLayerOverlay, historyOpen });
      if (!outcome.handled) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if (outcome.closeHistory) {
        setHistoryOpen(false);
        historyBtnRef.current?.focus();
      } else if (outcome.closeDrawer) {
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, isWorkspace, historyOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !historyOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (historyPopoverRef.current?.contains(target)) return;
      if (historyBtnRef.current?.contains(target)) return;
      setHistoryOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [isOpen, historyOpen]);

  useEffect(() => {
    if (isOpen && autoFocusNonce > lastFocusNonceRef.current) {
      lastFocusNonceRef.current = autoFocusNonce;
      if (!window.matchMedia('(pointer: coarse)').matches) {
        inputRef.current?.focus({ preventScroll: true });
      }
    }
  }, [isOpen, autoFocusNonce]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(132, Math.max(isWorkspace ? 32 : 30, el.scrollHeight))}px`;
  }, [input, isWorkspace]);

  const isEmptyLanding = isChatEmptyLanding({
    isWorkspace,
    messageCount: chat.messagesWithCards.length,
    isLoadingSession,
  });
  const prevEmptyLandingRef = useRef(isEmptyLanding);

  // Smooth zero-dep FLIP transition when docking the single /chat composer from optical center to bottom on send.
  useIsomorphicLayoutEffect(() => {
    const wasEmpty = prevEmptyLandingRef.current;
    prevEmptyLandingRef.current = isEmptyLanding;
    const el = composerRef.current;
    if (!el) return;

    if (isEmptyLanding) {
      composerTopRef.current = el.getBoundingClientRect().top;
      return;
    }

    if (!wasEmpty) return;
    const prevTop = composerTopRef.current;
    composerTopRef.current = null;
    if (
      prevTop === null ||
      !window.matchMedia(LANDING_DESKTOP_MEDIA).matches ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const deltaY = prevTop - el.getBoundingClientRect().top;
    if (Math.abs(deltaY) < 2) return;

    el.style.transition = 'none';
    el.style.transform = `translateY(${deltaY}px)`;
    void el.getBoundingClientRect();

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      el.style.transition = '';
      el.style.transform = '';
      el.removeEventListener('transitionend', onEnd);
    };
    const onEnd = (e: TransitionEvent) => {
      if (e.target === el && e.propertyName === 'transform') cleanup();
    };
    el.addEventListener('transitionend', onEnd);
    const fallbackTimer = window.setTimeout(cleanup, 340);
    const raf = window.requestAnimationFrame(() => {
      el.style.transition = 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = 'translateY(0)';
    });

    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(fallbackTimer);
      cleanup();
    };
  }, [isEmptyLanding]);

  const captureComposerTop = useCallback(() => {
    if (isEmptyLanding && composerRef.current) {
      composerTopRef.current = composerRef.current.getBoundingClientRect().top;
    }
  }, [isEmptyLanding]);

  const isBusy = chat.status === 'submitted' || chat.status === 'streaming';
  const scrollFollowTrigger = useMemo(
    () => ({
      messageCount: chat.messages.length,
      streamingTick: isBusy ? chat.messages : null,
      status: chat.status,
      hasError: Boolean(chat.error),
    }),
    [chat.messages, chat.status, chat.error, isBusy],
  );

  // Only auto-follow ResizeObserver growth while actively streaming so toggling Preview/Hide never yanks scroll upward.
  const { showJumpToBottom, scrollToBottom, pinToBottom, unpin } = useStickToBottom({
    containerRef: bodyRef,
    contentRef: bodyContentRef,
    enabled: isOpen,
    contentTrigger: scrollFollowTrigger,
    autoFollowResize: isBusy,
  });

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const openFolioInNewTab = useCallback((slug: string) => {
    if (typeof window === 'undefined') return;
    window.open(folioEditPath(slug), '_blank', 'noopener,noreferrer');
  }, []);

  const triggerFolioHighlight = useCallback((pageId: string) => {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    setHighlightedFolioId(pageId);
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedFolioId(null);
    }, 1500);
  }, []);

  const scrollToLocatedFolioCard = useCallback(
    (pageId: string, slug: string) => {
      const cardEl = findLatestFolioCardElement(bodyRef.current, pageId);
      if (!cardEl) {
        openFolioInNewTab(slug);
        return;
      }
      unpin();
      studio?.expandInlinePreview(pageId);
      triggerFolioHighlight(pageId);
      const reduced =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const latest = findLatestFolioCardElement(bodyRef.current, pageId);
          latest?.scrollIntoView({
            behavior: reduced ? 'auto' : 'smooth',
            block: 'center',
          });
        });
      });
    },
    [openFolioInNewTab, studio, triggerFolioHighlight, unpin],
  );

  // Land at the bottom once when hydrating or switching into a saved session, unless locating a specific Folio card.
  useEffect(() => {
    if (!isOpen || !chat.sessionId || chat.sessionId === landedSessionRef.current) return;
    if (chat.messages.length === 0) return;
    landedSessionRef.current = chat.sessionId;
    if (pendingLocateRef.current?.sessionId === chat.sessionId) return;
    const raf = requestAnimationFrame(() => scrollToBottom({ behavior: 'auto' }));
    return () => cancelAnimationFrame(raf);
  }, [isOpen, chat.sessionId, chat.messages.length, scrollToBottom]);

  // Complete deferred cross-session Folio card locate once the target session's messages are committed to the DOM.
  useEffect(() => {
    const pending = pendingLocateRef.current;
    if (!pending || chat.sessionId !== pending.sessionId) return;
    const raf = requestAnimationFrame(() => {
      if (pendingLocateRef.current !== pending) return;
      pendingLocateRef.current = null;
      scrollToLocatedFolioCard(pending.pageId, pending.slug);
    });
    return () => cancelAnimationFrame(raf);
  }, [chat.sessionId, chat.messages, scrollToLocatedFolioCard]);

  useEffect(() => {
    if (!isOpen || !pendingPrompt || pendingPrompt.nonce === lastConsumedNonceRef.current) return;
    lastConsumedNonceRef.current = pendingPrompt.nonce;
    oneShotFocusRef.current = pendingPrompt.focusedEntity ?? null;
    onConsumePendingPrompt?.();
    pinToBottom();
    void chat.sendMessage(pendingPrompt.text);
  }, [isOpen, pendingPrompt, onConsumePendingPrompt, pinToBottom, chat]);

  useEffect(() => {
    if (!isOpen || !composerPrefill || composerPrefill.nonce === lastPrefillNonceRef.current) return;
    lastPrefillNonceRef.current = composerPrefill.nonce;
    const text = composerPrefill.text;
    onConsumeComposerPrefill?.();
    const raf = requestAnimationFrame(() => {
      setInput(text);
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(text.length, text.length);
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [isOpen, composerPrefill, onConsumeComposerPrefill]);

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
      if (workspaceTab === 'folios') {
        void studio?.refreshPagesList();
      } else {
        void refreshSessions();
        void refreshMe();
      }
    }
  };

  const selectWorkspaceTab = useCallback(
    (tab: WorkspaceTab) => {
      setWorkspaceTab(tab);
      if (tab === 'folios') {
        void studio?.refreshPagesList();
      } else {
        void refreshSessions();
        void refreshMe();
      }
    },
    [refreshMe, refreshSessions, studio],
  );

  // Hydrate Chats & Folios sidebar on mount strictly on first-class /chat routes (never on /[address] mount).
  const studioRefreshPagesList = studio?.refreshPagesList;
  const hasMe = Boolean(me);
  useEffect(() => {
    if (!isWorkspace) return;
    let cancelled = false;
    void fetch('/api/agent/sessions?limit=30', { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<{ sessions?: AgentSession[] }>) : null))
      .then((data) => {
        if (!cancelled && data) setSessions(data.sessions ?? []);
      })
      .catch(() => {
        // Non-fatal: keep sidebar usable without session history.
      });
    if (!hasMe) {
      void fetch('/api/agent/me', { cache: 'no-store' })
        .then((res) => (res.ok ? (res.json() as Promise<AgentMeResponse>) : null))
        .then((data) => {
          if (!cancelled && data) setMe(data);
        })
        .catch(() => {
          // Non-fatal: keep sidebar usable without auth sync banner.
        });
    }
    void studioRefreshPagesList?.();
    return () => {
      cancelled = true;
    };
  }, [isWorkspace, hasMe, studioRefreshPagesList]);

  const handleNewChat = useCallback(() => {
    locateReqSeqRef.current += 1;
    sessionLoadSeqRef.current += 1;
    pendingLocateRef.current = null;
    setIsLoadingSession(false);
    setLocatedFolioId(null);
    oneShotFocusRef.current = null;
    pinToBottom();
    chat.newSession();
    setPromptNonce((n) => n + 1);
    setLandingSeed((prev) => nextChatLandingSeed(prev));
    setHistoryOpen(false);
    if (isWorkspace && typeof window !== 'undefined' && window.location.pathname !== '/chat') {
      window.history.pushState({ chatSessionId: null }, '', '/chat');
    }
  }, [chat, isWorkspace, pinToBottom]);

  const selectSession = async (id: string) => {
    locateReqSeqRef.current += 1;
    const loadSeq = (sessionLoadSeqRef.current += 1);
    pendingLocateRef.current = null;
    setIsLoadingSession(true);
    try {
      const res = await fetch(`/api/agent/sessions/${encodeURIComponent(id)}`, {
        cache: 'no-store',
      });
      if (sessionLoadSeqRef.current !== loadSeq || !res.ok) return;
      const data = (await res.json()) as { session: AgentSession; messages: StoredMessage[] };
      if (sessionLoadSeqRef.current !== loadSeq) return;
      setLocatedFolioId(null);
      oneShotFocusRef.current = null;
      pinToBottom();
      chat.loadHistory(data.session.id, storedToUiMessages(data.messages));
      setHistoryOpen(false);
      if (isWorkspace && typeof window !== 'undefined') {
        const targetPath = `/chat/${encodeURIComponent(data.session.id)}`;
        if (window.location.pathname !== targetPath) {
          window.history.pushState({ chatSessionId: data.session.id }, '', targetPath);
        }
      }
    } finally {
      if (sessionLoadSeqRef.current === loadSeq) {
        setIsLoadingSession(false);
      }
    }
  };

  const handleSelectFolio = useCallback(
    async (page: PageStudioPageSummary) => {
      const resolution = resolveFolioRowClick({
        page,
        isStudioRoute,
        activeSessionId: chat.sessionId,
      });

      if (resolution.kind === 'navigate-in-place') {
        locateReqSeqRef.current += 1;
        pendingLocateRef.current = null;
        setHistoryOpen(false);
        onNavigateStudioInPlace?.(resolution.slug);
        return;
      }

      if (resolution.kind === 'open-new-tab') {
        locateReqSeqRef.current += 1;
        pendingLocateRef.current = null;
        setHistoryOpen(false);
        openFolioInNewTab(resolution.slug);
        return;
      }

      if (resolution.kind === 'locate-same-session') {
        locateReqSeqRef.current += 1;
        pendingLocateRef.current = null;
        setLocatedFolioId(resolution.pageId);
        setHistoryOpen(false);
        scrollToLocatedFolioCard(resolution.pageId, resolution.slug);
        return;
      }

      // Cross-session locate: switch to sourceSessionId while staying on the Folios tab, falling back to new tab on 404.
      const reqSeq = (locateReqSeqRef.current += 1);
      const loadSeq = (sessionLoadSeqRef.current += 1);
      setLocatedFolioId(resolution.pageId);
      setIsLoadingSession(true);
      try {
        const res = await fetch(
          `/api/agent/sessions/${encodeURIComponent(resolution.sessionId)}`,
          { cache: 'no-store' },
        );
        if (locateReqSeqRef.current !== reqSeq) return;
        if (!res.ok) {
          pendingLocateRef.current = null;
          setHistoryOpen(false);
          openFolioInNewTab(resolution.slug);
          return;
        }
        const data = (await res.json()) as {
          session?: AgentSession;
          messages?: StoredMessage[];
        };
        if (locateReqSeqRef.current !== reqSeq) return;
        if (!data?.session?.id) {
          pendingLocateRef.current = null;
          setHistoryOpen(false);
          openFolioInNewTab(resolution.slug);
          return;
        }

        oneShotFocusRef.current = null;
        pendingLocateRef.current = {
          pageId: resolution.pageId,
          slug: resolution.slug,
          sessionId: data.session.id,
        };
        unpin();
        chat.loadHistory(data.session.id, storedToUiMessages(data.messages ?? []));
        setHistoryOpen(false);
        if (isWorkspace && typeof window !== 'undefined') {
          const targetPath = `/chat/${encodeURIComponent(data.session.id)}`;
          if (window.location.pathname !== targetPath) {
            window.history.pushState({ chatSessionId: data.session.id }, '', targetPath);
          }
        }
      } catch {
        if (locateReqSeqRef.current !== reqSeq) return;
        pendingLocateRef.current = null;
        setHistoryOpen(false);
        openFolioInNewTab(resolution.slug);
      } finally {
        if (sessionLoadSeqRef.current === loadSeq) {
          setIsLoadingSession(false);
        }
      }
    },
    [
      chat,
      isStudioRoute,
      isWorkspace,
      onNavigateStudioInPlace,
      openFolioInNewTab,
      scrollToLocatedFolioCard,
      unpin,
    ],
  );

  const removeSession = async (id: string) => {
    const res = await fetch(`/api/agent/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) return;
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (chat.sessionId === id) {
      oneShotFocusRef.current = null;
      pinToBottom();
      chat.newSession();
      setLandingSeed((prev) => nextChatLandingSeed(prev));
      if (isWorkspace && typeof window !== 'undefined' && window.location.pathname !== '/chat') {
        window.history.replaceState({ chatSessionId: null }, '', '/chat');
      }
    }
  };

  const handleSubmit = (event?: FormEvent) => {
    event?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || chat.isStreaming) return;
    captureComposerTop();
    oneShotFocusRef.current = null;
    setInput('');
    pinToBottom();
    void chat.sendMessage(trimmed);
  };

  const handlePromptClick = (prompt: string) => {
    if (chat.isStreaming) return;
    captureComposerTop();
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

  const measureDrawerWidth = useCallback(
    (clientX: number) => document.documentElement.clientWidth - clientX,
    [],
  );
  const commitDrawerWidth = useCallback(
    (nextWidth: number, persist: boolean) => {
      onResizeWidth?.(nextWidth, persist);
    },
    [onResizeWidth],
  );
  const resetDrawerWidth = useCallback(() => {
    onResetWidth?.();
  }, [onResetWidth]);

  const { handleResizePointerDown, handleResizeKeyDown } = useHorizontalResize({
    width: currentWidth,
    step: 24,
    direction: 'left',
    measureWidth: measureDrawerWidth,
    onCommit: commitDrawerWidth,
    onReset: resetDrawerWidth,
    onResizingChange,
  });

  const landingContent = useMemo(
    () => (isWorkspace ? pickChatLandingContent(landingSeed) : null),
    [isWorkspace, landingSeed],
  );
  const suggested = landingContent
    ? landingContent.starters
    : getSuggestedPrompts(pageContext, promptNonce);
  const isHistoryVisible = isOpen && historyOpen;
  const showAuthSync =
    Boolean(me?.authEnabled) &&
    !me?.actor.authenticated &&
    Boolean(me?.providers.google || me?.providers.twitter);
  const isWorkspaceDesktop = isWorkspace && !isOverlay;
  const isSidebarVisible = isWorkspaceDesktop && (sidebarOverride ?? isWideDesktop);
  const showHistoryPopoverTrigger = !isWorkspaceDesktop;

  const activeSidebarFolioId = isStudioRoute ? activeStudioPageId : locatedFolioId;

  const handleClose = () => {
    setHistoryOpen(false);
    onClose?.();
  };

  const chatPaneInner = (
    <>
      {isSidebarVisible && (
        <WorkspaceSidebar
          activeTab={workspaceTab}
          onTabChange={selectWorkspaceTab}
          sessions={sessions}
          loadingSessions={loadingSessions}
          activeSessionId={chat.sessionId}
          onSelectSession={(id) => void selectSession(id)}
          onDeleteSession={(id) => void removeSession(id)}
          pages={studio?.pagesList ?? []}
          loadingPages={Boolean(studio?.loadingPages)}
          pagesError={studio?.pagesError ?? null}
          activePageId={activeSidebarFolioId}
          onSelectPage={(page) => void handleSelectFolio(page)}
          onDeletePage={(id) => void studio?.deletePage(id)}
          showAuthSync={showAuthSync}
          authProviders={me?.providers}
          onSocialSignIn={(provider) => void startSocialSignIn(provider)}
          onNewChat={handleNewChat}
          onCollapseSidebar={() => setSidebarOverride(false)}
        />
      )}

      <div className="agent-chat-pane">
        <div className="agent-header" data-scrolled={scrolled ? 'true' : undefined}>
          <div className="agent-header-title">
            {isWorkspace && !isSidebarVisible && (
              <>
                <div className="agent-header-brand">
                  <Brand
                    compact
                    ariaLabel="Open Portfolio home"
                    title="Open Portfolio home"
                  />
                </div>
                {isWorkspaceDesktop && (
                  <button
                    type="button"
                    className="agent-icon-btn"
                    aria-label="Expand sidebar"
                    title="Show workspace sidebar"
                    data-testid="workspace-sidebar-expand"
                    onClick={() => setSidebarOverride(true)}
                  >
                    <SidebarPanelIcon />
                  </button>
                )}
                <span className="agent-header-sep" aria-hidden="true" />
              </>
            )}
            <AssistantSparkle size={16} active={isBusy} />
            <span className="agent-brand-label">Assistant</span>
          </div>

          <div className="agent-header-actions">
            {!isSidebarVisible && (
              <button
                type="button"
                className="agent-icon-btn"
                aria-label="New chat"
                title="New chat"
                onClick={handleNewChat}
              >
                <PlusIcon />
              </button>
            )}
            {showHistoryPopoverTrigger && (
              <button
                ref={historyBtnRef}
                type="button"
                className="agent-icon-btn"
                aria-label="History"
                title="History & Folios"
                aria-haspopup="dialog"
                aria-expanded={historyOpen}
                onClick={toggleHistory}
              >
                <HistoryIcon />
              </button>
            )}
            {isWorkspace ? (
              <ThemeToggle />
            ) : (
              <>
                {onExpandToChat && (
                  <button
                    type="button"
                    className="agent-icon-btn"
                    aria-label="Open full-screen Chat"
                    title="Open in Chat"
                    data-testid="agent-expand-btn"
                    onClick={() => {
                      setHistoryOpen(false);
                      onExpandToChat(chat.sessionId);
                    }}
                  >
                    <ExpandIcon />
                  </button>
                )}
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
              </>
            )}
          </div>

          {isHistoryVisible && showHistoryPopoverTrigger && (
            <div
              ref={historyPopoverRef}
              className="agent-history-popover"
              data-testid="agent-history-panel"
              role="dialog"
              aria-label="Recent chats and folios"
            >
              <WorkspaceLists
                variant="popover"
                activeTab={workspaceTab}
                onTabChange={selectWorkspaceTab}
                sessions={sessions}
                loadingSessions={loadingSessions}
                activeSessionId={chat.sessionId}
                onSelectSession={(id) => void selectSession(id)}
                onDeleteSession={(id) => void removeSession(id)}
                pages={studio?.pagesList ?? []}
                loadingPages={Boolean(studio?.loadingPages)}
                pagesError={studio?.pagesError ?? null}
                activePageId={activeSidebarFolioId}
                onSelectPage={(page) => void handleSelectFolio(page)}
                onDeletePage={(id) => void studio?.deletePage(id)}
                listRef={historyListRef}
                showAuthSync={showAuthSync}
                authProviders={me?.providers}
                onSocialSignIn={(provider) => void startSocialSignIn(provider)}
              />
            </div>
          )}
        </div>

        <div
          className="agent-chat-stream-shell"
          data-empty-landing={isEmptyLanding ? 'true' : undefined}
        >
          {isEmptyLanding ? (
            <div
              key="landing-head"
              className="chat-landing-head"
              data-testid="chat-landing-head"
            >
              <h1 className="chat-landing-title" data-testid="agent-landing-headline">
                {landingContent?.headline ?? 'Where should we start?'}
              </h1>
            </div>
          ) : (
            <div key="body-wrap" className="agent-body-wrap">
              <div className="agent-body" ref={bodyRef}>
                <div
                  className="agent-body-inner"
                  ref={bodyContentRef}
                  data-streaming={isBusy ? 'true' : undefined}
                >
                  {chat.messagesWithCards.length === 0 ? (
                    isLoadingSession ? null : (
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
                    )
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
          )}

          <form
            key="composer"
            ref={composerRef}
            className="agent-composer"
            data-testid="agent-composer"
            onSubmit={handleSubmit}
          >
            <div className="agent-composer-box">
              <textarea
                ref={inputRef}
                className="agent-input"
                rows={1}
                placeholder={
                  chat.messagesWithCards.length === 0
                    ? isWorkspace
                      ? 'Ask about any wallet, token, or Folio…'
                      : 'Ask anything…'
                    : 'Ask a follow-up…'
                }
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

          {isEmptyLanding && (
            <div
              key="landing-starters"
              className="chat-landing-starters"
              data-testid="agent-suggested-prompts"
            >
              {suggested.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="chat-landing-starter"
                  onClick={() => handlePromptClick(item.prompt)}
                >
                  <span className="chat-landing-starter-icon" aria-hidden="true">
                    <StarterPromptIcon kind={item.icon} />
                  </span>
                  <span className="chat-landing-starter-label">{item.label}</span>
                  <span className="chat-landing-starter-arrow" aria-hidden="true">→</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {isHistoryVisible && showHistoryPopoverTrigger && (
        <div
          className="agent-history-scrim"
          data-testid="agent-history-scrim"
          aria-hidden="true"
          onClick={() => setHistoryOpen(false)}
        />
      )}
    </>
  );

  const undoToast = studio?.undoToast ? (
    <div
      className="folio-undo-toast"
      role="status"
      aria-live="polite"
      data-testid="folio-undo-toast"
    >
      <span className="folio-undo-text">
        Removed &ldquo;{studio.undoToast.title}&rdquo;
      </span>
      <button
        type="button"
        className="folio-undo-btn"
        data-testid="folio-undo-btn"
        onClick={() => void studio.restorePage(studio.undoToast!.pageId)}
      >
        Undo
      </button>
      <button
        type="button"
        className="folio-undo-dismiss"
        aria-label="Dismiss notification"
        onClick={studio.dismissUndoToast}
      >
        <CloseIcon />
      </button>
    </div>
  ) : null;

  if (isWorkspace) {
    return (
      <>
        <main
          ref={containerRef}
          className="chat-workspace"
          aria-label="Open Portfolio Chat"
          data-testid="chat-workspace"
          data-sidebar={isWorkspaceDesktop ? (isSidebarVisible ? 'open' : 'collapsed') : undefined}
        >
          {chatPaneInner}
        </main>
        {undoToast}
      </>
    );
  }

  return (
    <>
      {isOpen && (
        <div className="agent-backdrop" onClick={handleClose} aria-hidden="true" />
      )}
      <aside
        ref={containerRef}
        className={isOpen ? 'agent-drawer' : 'agent-drawer agent-drawer-closed'}
        role="complementary"
        aria-label="Assistant"
        data-testid="agent-drawer"
        data-open={isOpen ? 'true' : 'false'}
        hidden={!isOpen}
        aria-hidden={!isOpen || undefined}
        inert={!isOpen || undefined}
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
        {chatPaneInner}
      </aside>
      {undoToast}
    </>
  );
}
