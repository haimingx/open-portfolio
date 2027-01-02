'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { ActionHandlerMap } from '@/lib/agent-core/client';
import type { FocusedEntity, PortfolioPageContext } from '@/lib/portfolio-agent/context';
import { ENS_NAME_RE, ETH_ADDRESS_RE } from '@/lib/portfolio-pages/constants';
import type { ResolvedPortfolioPageData } from '@/lib/portfolio-pages/resolved-types';
import {
  CARD_STYLES,
  SECTIONS,
  type CardStyle,
  type SectionId,
  type ViewState,
} from '@/lib/view-state';
import { AgentDrawer } from './agent-drawer';
import {
  usePageStudio,
  type PageStudioController,
  type PageStudioPageSummary,
} from './use-page-studio';

const AGENT_OPEN_STORAGE_KEY = 'op-agent-open';
const AGENT_WIDTH_STORAGE_KEY = 'op-agent-width';
const DESKTOP_DEFAULT_OPEN_MEDIA = '(min-width: 1280px)';
const DESKTOP_DOCKED_MEDIA = '(min-width: 768px)';
const DEFAULT_WIDTH_RATIO = 0.28;
const DEFAULT_MAX_WIDTH = 460;
export const MIN_AGENT_WIDTH = 300;
export const MAX_AGENT_WIDTH = 880;
export const MIN_HOST_WIDTH = 440;

export function shouldCloseOnEscape(
  isOpen: boolean,
  options: { hasTopLayerOverlay: boolean; historyOpen: boolean },
): { handled: boolean; closeHistory: boolean; closeDrawer: boolean } {
  if (!isOpen || options.hasTopLayerOverlay) {
    return { handled: false, closeHistory: false, closeDrawer: false };
  }
  if (options.historyOpen) {
    return { handled: true, closeHistory: true, closeDrawer: false };
  }
  return { handled: true, closeHistory: false, closeDrawer: true };
}

function readStoredOpenPref(): '1' | '0' | null {
  try {
    const val = window.localStorage.getItem(AGENT_OPEN_STORAGE_KEY);
    return val === '1' || val === '0' ? val : null;
  } catch {
    return null;
  }
}

function writeStoredOpenPref(open: boolean): void {
  try {
    window.localStorage.setItem(AGENT_OPEN_STORAGE_KEY, open ? '1' : '0');
  } catch {
    // Ignore storage errors (private mode / blocked storage).
  }
}

function readStoredAgentWidth(): number | null {
  try {
    const raw = window.localStorage.getItem(AGENT_WIDTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= MIN_AGENT_WIDTH ? Math.round(parsed) : null;
  } catch {
    return null;
  }
}

function writeStoredAgentWidth(width: number): void {
  try {
    window.localStorage.setItem(AGENT_WIDTH_STORAGE_KEY, String(Math.round(width)));
  } catch {
    // Ignore storage errors (private mode / blocked storage).
  }
}

function clearStoredAgentWidth(): void {
  try {
    window.localStorage.removeItem(AGENT_WIDTH_STORAGE_KEY);
  } catch {
    // Ignore storage errors (private mode / blocked storage).
  }
}

export function getMaxAgentWidth(viewportWidth: number): number {
  if (viewportWidth <= 0) return MAX_AGENT_WIDTH;
  return Math.max(MIN_AGENT_WIDTH, Math.min(MAX_AGENT_WIDTH, viewportWidth - MIN_HOST_WIDTH));
}

export function clampAgentWidth(raw: number, viewportWidth: number): number {
  return Math.round(Math.min(getMaxAgentWidth(viewportWidth), Math.max(MIN_AGENT_WIDTH, raw)));
}

function subscribeViewport(cb: () => void): () => void {
  window.addEventListener('resize', cb);
  return () => window.removeEventListener('resize', cb);
}

function getViewportWidth(): number {
  return window.innerWidth;
}

export function subscribeDesktopDocked(cb: () => void): () => void {
  const mql = window.matchMedia(DESKTOP_DOCKED_MEDIA);
  mql.addEventListener('change', cb);
  return () => mql.removeEventListener('change', cb);
}

export function getIsDockedDesktop(): boolean {
  return window.matchMedia(DESKTOP_DOCKED_MEDIA).matches;
}

function isValidWalletSegment(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return ETH_ADDRESS_RE.test(trimmed) || ENS_NAME_RE.test(trimmed);
}

export function navigateWalletTarget(
  router: { push: (href: string) => void },
  args: Record<string, unknown>,
): void {
  const target = args.target as
    | { type: 'wallet'; wallet: string }
    | { type: 'compare'; first: string; second: string }
    | undefined;
  if (!target) return;
  if (target.type === 'wallet' && isValidWalletSegment(target.wallet)) {
    router.push(`/${encodeURIComponent(target.wallet.trim())}`);
  } else if (
    target.type === 'compare' &&
    isValidWalletSegment(target.first) &&
    isValidWalletSegment(target.second)
  ) {
    router.push(
      `/${encodeURIComponent(target.first.trim())}/vs/${encodeURIComponent(target.second.trim())}`,
    );
  }
}

export interface FocusedPageItem {
  kind: 'token' | 'position';
  key: string;
  nonce: number;
}

export interface PageControllerValue {
  agentEnabled: boolean;
  isOpen: boolean;
  isStreaming: boolean;
  isStudioRoute: boolean;
  activePageId: string | null;
  studio: PageStudioController;
  openAgent: (prefillPrompt?: string, options?: { focusedEntity?: FocusedEntity }) => void;
  prefillComposer: (text: string) => void;
  closeAgent: (options?: { restoreFocus?: boolean }) => void;
  toggleAgent: () => void;
  pageContext: PortfolioPageContext;
  focusedItem: FocusedPageItem | null;
  registerAskButton: (node: HTMLButtonElement | null) => void;
}

const PageControllerContext = createContext<PageControllerValue | null>(null);

export function useOptionalPageController(): PageControllerValue | null {
  return useContext(PageControllerContext);
}

export function usePageController(): PageControllerValue {
  const ctx = useContext(PageControllerContext);
  if (!ctx) {
    throw new Error('usePageController must be used inside PageControllerProvider.');
  }
  return ctx;
}

export interface PageControllerProviderProps {
  pageContext: PortfolioPageContext;
  view?: ViewState;
  availableChains?: readonly string[];
  onViewChange?: (next: ViewState) => void;
  onOpenShare?: (options?: { card?: CardStyle; story?: boolean }) => void;
  agentEnabled?: boolean;
  defaultOpen?: boolean;
  isStudioRoute?: boolean;
  initialPage?: PageStudioPageSummary | null;
  initialPreviewData?: ResolvedPortfolioPageData | null;
  initialSessionId?: string | null;
  children: ReactNode;
}

const noopSubscribe = () => () => {};

function getClientDefaultOpenWallet(): boolean {
  const stored = readStoredOpenPref();
  if (stored === '0') return false;
  if (stored === '1') return window.matchMedia(DESKTOP_DOCKED_MEDIA).matches;
  return window.matchMedia(DESKTOP_DEFAULT_OPEN_MEDIA).matches;
}

export function PageControllerProvider({
  pageContext,
  view,
  availableChains,
  onViewChange,
  onOpenShare,
  agentEnabled = true,
  defaultOpen,
  isStudioRoute = false,
  initialPage = null,
  initialPreviewData = null,
  initialSessionId = null,
  children,
}: PageControllerProviderProps) {
  const router = useRouter();
  const [initialDefaultSnapshot] = useState(() => {
    let cached: boolean | null = null;
    return () => {
      if (cached === null) {
        cached = getClientDefaultOpenWallet();
      }
      return cached;
    };
  });
  const defaultOpenDesktop = useSyncExternalStore(
    noopSubscribe,
    initialDefaultSnapshot,
    () => false,
  );
  const viewportWidth = useSyncExternalStore(subscribeViewport, getViewportWidth, () => 0);
  const storedWidth = useSyncExternalStore(noopSubscribe, readStoredAgentWidth, () => null);
  const [customWidth, setCustomWidth] = useState<number | null | undefined>(undefined);
  const [isResizing, setIsResizing] = useState(false);

  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const shouldDefaultOpen =
    defaultOpen ?? (pageContext.pageType === 'wallet' || isStudioRoute);

  const isOpen = agentEnabled && (manualOpen ?? (shouldDefaultOpen && defaultOpenDesktop));
  const isOpenRef = useRef(isOpen);

  const [streamingState, setStreamingState] = useState(false);
  const isStreaming = agentEnabled && streamingState;
  const [autoFocusNonce, setAutoFocusNonce] = useState(0);
  const [focusedItem, setFocusedItem] = useState<FocusedPageItem | null>(null);

  const isDockedDesktop = useSyncExternalStore(
    subscribeDesktopDocked,
    getIsDockedDesktop,
    () => false,
  );
  const isOverlay = !isDockedDesktop;
  const userWidth = customWidth !== undefined ? customWidth : storedWidth;
  const maxDockedWidth = getMaxAgentWidth(viewportWidth);
  const defaultWidth = Math.round(
    Math.min(DEFAULT_MAX_WIDTH, Math.max(MIN_AGENT_WIDTH, viewportWidth * DEFAULT_WIDTH_RATIO)),
  );
  const currentWidth = clampAgentWidth(userWidth ?? defaultWidth, viewportWidth);

  const studio = usePageStudio({
    initialPage,
    initialPreviewData,
    onActivePageDeleted: () => {
      if (isStudioRoute) {
        const primary = initialPage?.primaryAddress;
        router.push(primary ? `/${encodeURIComponent(primary)}` : '/');
      }
    },
  });

  const studioLoadPageRef = useRef(studio.loadPage);
  const studioExpandInlineRef = useRef(studio.expandInlinePreview);
  const studioRefreshPagesRef = useRef(studio.refreshPagesList);
  const studioActivePageIdRef = useRef(studio.activePageId);

  const handleResizeWidth = useCallback((nextWidth: number, commit: boolean) => {
    const clamped = clampAgentWidth(nextWidth, document.documentElement.clientWidth);
    setCustomWidth(clamped);
    if (commit) {
      writeStoredAgentWidth(clamped);
    }
  }, []);

  const handleResetWidth = useCallback(() => {
    clearStoredAgentWidth();
    setCustomWidth(null);
  }, []);

  const [pendingPrompt, setPendingPrompt] = useState<{
    text: string;
    focusedEntity?: FocusedEntity;
    nonce: number;
  } | null>(null);
  const [composerPrefill, setComposerPrefill] = useState<{
    text: string;
    nonce: number;
  } | null>(null);
  const askButtonRef = useRef<HTMLButtonElement | null>(null);
  const nonceRef = useRef(0);

  const viewRef = useRef(view);
  const chainsRef = useRef(availableChains);
  const onViewChangeRef = useRef(onViewChange);
  const onOpenShareRef = useRef(onOpenShare);
  const isStudioRouteRef = useRef(isStudioRoute);

  useEffect(() => {
    isOpenRef.current = isOpen;
    studioLoadPageRef.current = studio.loadPage;
    studioExpandInlineRef.current = studio.expandInlinePreview;
    studioRefreshPagesRef.current = studio.refreshPagesList;
    studioActivePageIdRef.current = studio.activePageId;
    viewRef.current = view;
    chainsRef.current = availableChains;
    onViewChangeRef.current = onViewChange;
    onOpenShareRef.current = onOpenShare;
    isStudioRouteRef.current = isStudioRoute;
  }, [
    isOpen,
    studio.loadPage,
    studio.expandInlinePreview,
    studio.refreshPagesList,
    studio.activePageId,
    view,
    availableChains,
    onViewChange,
    onOpenShare,
    isStudioRoute,
  ]);

  const openAgent = useCallback(
    (prefillPrompt?: string, options?: { focusedEntity?: FocusedEntity }) => {
      if (!agentEnabled) return;
      setManualOpen(true);
      writeStoredOpenPref(true);
      setAutoFocusNonce((n) => n + 1);
      if (prefillPrompt && prefillPrompt.trim()) {
        nonceRef.current += 1;
        setPendingPrompt({
          text: prefillPrompt.trim(),
          focusedEntity: options?.focusedEntity,
          nonce: nonceRef.current,
        });
      }
    },
    [agentEnabled],
  );

  const prefillComposer = useCallback(
    (text: string) => {
      if (!agentEnabled) return;
      setManualOpen(true);
      writeStoredOpenPref(true);
      nonceRef.current += 1;
      setComposerPrefill({ text, nonce: nonceRef.current });
    },
    [agentEnabled],
  );

  const closeAgent = useCallback((options?: { restoreFocus?: boolean }) => {
    setManualOpen(false);
    writeStoredOpenPref(false);
    setPendingPrompt(null);
    if (options?.restoreFocus !== false) {
      askButtonRef.current?.focus({ preventScroll: true });
    }
  }, []);

  const toggleAgent = useCallback(() => {
    if (!agentEnabled) return;
    if (isOpenRef.current) {
      setManualOpen(false);
      writeStoredOpenPref(false);
      setPendingPrompt(null);
    } else {
      setManualOpen(true);
      writeStoredOpenPref(true);
      setAutoFocusNonce((n) => n + 1);
    }
  }, [agentEnabled]);

  const handleExpandToChat = useCallback(
    (sessionId?: string | null) => {
      const trimmed = sessionId?.trim();
      router.push(trimmed ? `/chat/${encodeURIComponent(trimmed)}` : '/chat');
    },
    [router],
  );

  const consumePendingPrompt = useCallback(() => {
    setPendingPrompt(null);
  }, []);

  const consumeComposerPrefill = useCallback(() => {
    setComposerPrefill(null);
  }, []);

  const registerAskButton = useCallback((node: HTMLButtonElement | null) => {
    askButtonRef.current = node;
  }, []);

  const handleNavigateStudioInPlace = useCallback(
    (slug: string) => {
      const trimmed = slug.trim();
      if (!trimmed) return;
      router.push(`/folio/${encodeURIComponent(trimmed)}/edit`);
    },
    [router],
  );

  // Global keyboard shortcut: Cmd/Ctrl+K toggles the Assistant panel when enabled.
  useEffect(() => {
    if (!agentEnabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        toggleAgent();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [agentEnabled, toggleAgent]);

  const actionHandlers = useMemo<ActionHandlerMap>(
    () => ({
      ui_filter_chain: (args) => {
        const currentView = viewRef.current;
        const updateView = onViewChangeRef.current;
        if (!currentView || !updateView) return;
        const rawChain = typeof args.chain === 'string' ? args.chain.trim() : null;
        const knownChains = chainsRef.current;
        const validChain =
          rawChain === null
            ? null
            : rawChain === 'other' || !knownChains || knownChains.includes(rawChain)
              ? rawChain
              : null;
        updateView({ ...currentView, story: false, chain: validChain });
      },

      ui_switch_mode: (args) => {
        const currentView = viewRef.current;
        const updateView = onViewChangeRef.current;
        if (!currentView || !updateView) return;
        const story = args.mode === 'story';
        updateView({ ...currentView, story, chain: story ? null : currentView.chain });
      },

      ui_toggle_sections: (args) => {
        const currentView = viewRef.current;
        const updateView = onViewChangeRef.current;
        if (!currentView || !updateView) return;
        const nextHidden = new Set<SectionId>(currentView.hidden);
        if (Array.isArray(args.hide)) {
          for (const item of args.hide) {
            if (SECTIONS.includes(item as SectionId)) nextHidden.add(item as SectionId);
          }
        }
        if (Array.isArray(args.show)) {
          for (const item of args.show) {
            nextHidden.delete(item as SectionId);
          }
        }
        if (nextHidden.size >= SECTIONS.length) return;
        updateView({
          ...currentView,
          hidden: SECTIONS.filter((id) => nextHidden.has(id)),
        });
      },

      ui_focus_item: (args) => {
        const kind = args.kind === 'position' ? 'position' : 'token';
        const key = typeof args.key === 'string' ? args.key.trim() : '';
        if (!key) return;
        const sectionId: SectionId = kind === 'position' ? 'positions' : 'tokens';
        const currentView = viewRef.current;
        const updateView = onViewChangeRef.current;
        if (currentView && updateView && currentView.hidden.includes(sectionId)) {
          updateView({
            ...currentView,
            hidden: currentView.hidden.filter((id) => id !== sectionId),
          });
        }
        nonceRef.current += 1;
        setFocusedItem({ kind, key, nonce: nonceRef.current });
      },

      ui_navigate: (args) => navigateWalletTarget(router, args),

      ui_open_share: (args) => {
        const card = CARD_STYLES.includes(args.card as CardStyle)
          ? (args.card as CardStyle)
          : undefined;
        const story = typeof args.story === 'boolean' ? args.story : undefined;
        const currentView = viewRef.current;
        const updateView = onViewChangeRef.current;
        if (currentView && updateView && (card !== undefined || story !== undefined)) {
          const nextStory = story ?? currentView.story;
          updateView({
            ...currentView,
            card: card ?? currentView.card,
            story: nextStory,
            chain: nextStory ? null : currentView.chain,
          });
        }
        onOpenShareRef.current?.({ card, story });
      },

      ui_open_page_studio: (args) => {
        const action = args.action === 'close' ? 'close' : 'open';
        if (action === 'close') return;
        const pageId = typeof args.pageId === 'string' ? args.pageId.trim() : '';
        const slug = typeof args.slug === 'string' ? args.slug.trim() : '';
        if (!pageId) return;

        if (isStudioRouteRef.current) {
          if (studioActivePageIdRef.current && studioActivePageIdRef.current !== pageId && slug) {
            router.push(`/folio/${encodeURIComponent(slug)}/edit`);
            return;
          }
          void studioLoadPageRef.current(pageId);
          return;
        }

        // On explorer: expand inline preview card & sync active draft + Folios list.
        void studioLoadPageRef.current(pageId);
        studioExpandInlineRef.current(pageId, { forceRefresh: true });
        void studioRefreshPagesRef.current();
      },
    }),
    [router],
  );

  // Merge live Studio draft into pageContext so manual Studio edits are visible to the LLM on the next turn.
  const effectivePageContext = useMemo<PortfolioPageContext>(
    () =>
      studio.activePageDraft
        ? { ...pageContext, activePageDraft: studio.activePageDraft }
        : pageContext,
    [pageContext, studio.activePageDraft],
  );

  const value = useMemo<PageControllerValue>(
    () => ({
      agentEnabled,
      isOpen,
      isStreaming,
      isStudioRoute,
      activePageId: studio.activePageId,
      studio,
      openAgent,
      prefillComposer,
      closeAgent,
      toggleAgent,
      pageContext: effectivePageContext,
      focusedItem,
      registerAskButton,
    }),
    [
      agentEnabled,
      isOpen,
      isStreaming,
      isStudioRoute,
      studio,
      openAgent,
      prefillComposer,
      closeAgent,
      toggleAgent,
      effectivePageContext,
      focusedItem,
      registerAskButton,
    ],
  );

  const shellWidthStyle = useMemo<CSSProperties | undefined>(
    () =>
      userWidth !== null ? ({ '--agent-user-w': `${userWidth}px` } as CSSProperties) : undefined,
    [userWidth],
  );

  return (
    <PageControllerContext.Provider value={value}>
      <div
        className={isOpen ? 'agent-shell agent-open' : 'agent-shell'}
        style={shellWidthStyle}
        data-resizing={isResizing ? 'true' : undefined}
      >
        <div className="agent-host">{children}</div>
        {agentEnabled && (
          <AgentDrawer
            open={isOpen}
            isOverlay={isOverlay}
            isStudioRoute={isStudioRoute}
            initialSessionId={initialSessionId}
            autoFocusNonce={autoFocusNonce}
            pageContext={effectivePageContext}
            actionHandlers={actionHandlers}
            pendingPrompt={pendingPrompt}
            onConsumePendingPrompt={consumePendingPrompt}
            composerPrefill={composerPrefill}
            onConsumeComposerPrefill={consumeComposerPrefill}
            onClose={closeAgent}
            onExpandToChat={handleExpandToChat}
            onNavigateStudioInPlace={handleNavigateStudioInPlace}
            studio={studio}
            onStreamingChange={setStreamingState}
            currentWidth={currentWidth}
            minWidth={MIN_AGENT_WIDTH}
            maxWidth={maxDockedWidth}
            isResizing={isResizing}
            onResizingChange={setIsResizing}
            onResizeWidth={handleResizeWidth}
            onResetWidth={handleResetWidth}
          />
        )}
      </div>
    </PageControllerContext.Provider>
  );
}
