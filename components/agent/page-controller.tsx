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
import {
  CARD_STYLES,
  SECTIONS,
  type CardStyle,
  type SectionId,
  type ViewState,
} from '@/lib/view-state';
import { AgentDrawer } from './agent-drawer';

const WALLET_SEGMENT_RE =
  /^(0x[a-fA-F0-9]{40}|[a-zA-Z0-9-]{1,63}(\.[a-zA-Z0-9-]{1,63})*\.eth)$/;
const AGENT_OPEN_STORAGE_KEY = 'op-agent-open';
const AGENT_WIDTH_STORAGE_KEY = 'op-agent-width';
const DESKTOP_DEFAULT_OPEN_MEDIA = '(min-width: 1280px)';
const DESKTOP_DOCKED_MEDIA = '(min-width: 768px)';
const NARROW_DOCKED_BREAKPOINT = 1024;
export const MIN_NARROW_AGENT_WIDTH = 300;
export const MIN_AGENT_WIDTH = 340;
export const MAX_AGENT_WIDTH = 880;
export const MIN_HOST_WIDTH = 540;
export const MIN_NARROW_HOST_WIDTH = 420;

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
    return Number.isFinite(parsed) && parsed >= MIN_NARROW_AGENT_WIDTH ? Math.round(parsed) : null;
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

export function getMinAgentWidth(viewportWidth: number): number {
  return viewportWidth > 0 && viewportWidth < NARROW_DOCKED_BREAKPOINT
    ? MIN_NARROW_AGENT_WIDTH
    : MIN_AGENT_WIDTH;
}

export function getMinHostWidth(viewportWidth: number): number {
  if (viewportWidth <= 0 || viewportWidth >= NARROW_DOCKED_BREAKPOINT) {
    return MIN_HOST_WIDTH;
  }
  return Math.min(
    MIN_HOST_WIDTH,
    Math.max(MIN_NARROW_HOST_WIDTH, Math.round(viewportWidth * 0.55)),
  );
}

export function getMaxAgentWidth(viewportWidth: number): number {
  const minW = getMinAgentWidth(viewportWidth);
  if (viewportWidth <= 0) return MAX_AGENT_WIDTH;
  const available = viewportWidth - getMinHostWidth(viewportWidth);
  return Math.max(minW, Math.min(MAX_AGENT_WIDTH, available));
}

export function getDefaultDockedWidth(viewportWidth: number): number {
  if (viewportWidth > 0 && viewportWidth < NARROW_DOCKED_BREAKPOINT) {
    return Math.round(Math.min(380, Math.max(MIN_NARROW_AGENT_WIDTH, viewportWidth * 0.34)));
  }
  return Math.round(Math.min(460, Math.max(MIN_AGENT_WIDTH, viewportWidth * 0.28)));
}

export function clampAgentWidth(raw: number, viewportWidth: number): number {
  const minW = getMinAgentWidth(viewportWidth);
  const maxW = getMaxAgentWidth(viewportWidth);
  return Math.round(Math.min(maxW, Math.max(minW, raw)));
}

function subscribeViewport(cb: () => void): () => void {
  window.addEventListener('resize', cb);
  return () => window.removeEventListener('resize', cb);
}

function getViewportWidth(): number {
  return window.innerWidth;
}

function subscribeDesktopDocked(cb: () => void): () => void {
  const mql = window.matchMedia(DESKTOP_DOCKED_MEDIA);
  mql.addEventListener('change', cb);
  return () => mql.removeEventListener('change', cb);
}

function getIsDockedDesktop(): boolean {
  return window.matchMedia(DESKTOP_DOCKED_MEDIA).matches;
}

function isValidWalletSegment(value: unknown): value is string {
  return typeof value === 'string' && WALLET_SEGMENT_RE.test(value.trim());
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
  openAgent: (prefillPrompt?: string, options?: { focusedEntity?: FocusedEntity }) => void;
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
  const defaultOpenOnWallet = useSyncExternalStore(
    noopSubscribe,
    initialDefaultSnapshot,
    () => false,
  );
  const viewportWidth = useSyncExternalStore(subscribeViewport, getViewportWidth, () => 0);
  const storedWidth = useSyncExternalStore(noopSubscribe, readStoredAgentWidth, () => null);
  const [customWidth, setCustomWidth] = useState<number | null | undefined>(undefined);
  const [isResizing, setIsResizing] = useState(false);

  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const isOpen =
    agentEnabled && (manualOpen ?? (pageContext.pageType === 'wallet' && defaultOpenOnWallet));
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
  const rawCustomWidth = customWidth !== undefined ? customWidth : storedWidth;
  const effectiveCustomWidth =
    isDockedDesktop && rawCustomWidth !== null
      ? clampAgentWidth(rawCustomWidth, viewportWidth)
      : null;
  const minDockedWidth = getMinAgentWidth(viewportWidth);
  const maxDockedWidth = getMaxAgentWidth(viewportWidth);
  const defaultDesktopWidth = isDockedDesktop ? getDefaultDockedWidth(viewportWidth) : 360;
  const currentWidth = effectiveCustomWidth ?? defaultDesktopWidth;

  const handleResizeWidth = useCallback((nextWidth: number, commit: boolean) => {
    const clamped = clampAgentWidth(nextWidth, window.innerWidth);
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
  const askButtonRef = useRef<HTMLButtonElement | null>(null);
  const nonceRef = useRef(0);

  // Keep latest mutable view props in refs updated via effect so action handlers stay stable.
  const viewRef = useRef(view);
  const chainsRef = useRef(availableChains);
  const onViewChangeRef = useRef(onViewChange);
  const onOpenShareRef = useRef(onOpenShare);

  useEffect(() => {
    isOpenRef.current = isOpen;
    viewRef.current = view;
    chainsRef.current = availableChains;
    onViewChangeRef.current = onViewChange;
    onOpenShareRef.current = onOpenShare;
  }, [isOpen, view, availableChains, onViewChange, onOpenShare]);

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
    const next = !isOpenRef.current;
    setManualOpen(next);
    writeStoredOpenPref(next);
    if (next) {
      setAutoFocusNonce((n) => n + 1);
    }
  }, [agentEnabled]);

  const consumePendingPrompt = useCallback(() => {
    setPendingPrompt(null);
  }, []);

  const registerAskButton = useCallback((node: HTMLButtonElement | null) => {
    askButtonRef.current = node;
  }, []);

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
        // Always leave at least one section visible.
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
        // Auto-unhide the target section if the user currently has it hidden so highlighting never silently fails.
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

      ui_navigate: (args) => {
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
      },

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
    }),
    [router],
  );

  const value = useMemo<PageControllerValue>(
    () => ({
      agentEnabled,
      isOpen,
      isStreaming,
      openAgent,
      closeAgent,
      toggleAgent,
      pageContext,
      focusedItem,
      registerAskButton,
    }),
    [agentEnabled, isOpen, isStreaming, openAgent, closeAgent, toggleAgent, pageContext, focusedItem, registerAskButton],
  );

  const sharedWidthStyle = useMemo<CSSProperties | undefined>(
    () =>
      effectiveCustomWidth !== null
        ? ({ '--agent-w': `${effectiveCustomWidth}px` } as CSSProperties)
        : undefined,
    [effectiveCustomWidth],
  );

  return (
    <PageControllerContext.Provider value={value}>
      <div
        className={isOpen ? 'agent-host agent-open' : 'agent-host'}
        style={sharedWidthStyle}
        data-resizing={isResizing ? 'true' : undefined}
      >
        {children}
      </div>
      {agentEnabled && (
        <AgentDrawer
          open={isOpen}
          isOverlay={isOverlay}
          autoFocusNonce={autoFocusNonce}
          pageContext={pageContext}
          actionHandlers={actionHandlers}
          pendingPrompt={pendingPrompt}
          onConsumePendingPrompt={consumePendingPrompt}
          onClose={closeAgent}
          onStreamingChange={setStreamingState}
          widthStyle={sharedWidthStyle}
          currentWidth={currentWidth}
          minWidth={minDockedWidth}
          maxWidth={maxDockedWidth}
          isResizing={isResizing}
          onResizingChange={setIsResizing}
          onResizeWidth={handleResizeWidth}
          onResetWidth={handleResetWidth}
        />
      )}
    </PageControllerContext.Provider>
  );
}
