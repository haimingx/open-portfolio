'use client';

import {
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type RefObject,
} from 'react';
import { Brand } from '@/components/brand';
import { CloseIcon, ExternalArrowIcon, PlusIcon } from '@/components/icons';
import { FolioStatus } from '@/components/portfolio-blocks/primitives';
import type { AgentSession } from '@/lib/agent-core/client';
import { CARD_DESIGNS } from '@/lib/card';
import { pageSwatchBackground } from '@/lib/portfolio-pages/theme';
import { useHorizontalResize } from './use-horizontal-resize';
import type { PageStudioPageSummary } from './use-page-studio';

export type WorkspaceTab = 'chats' | 'folios';

export const DEFAULT_SIDEBAR_WIDTH = 280;
export const MIN_SIDEBAR_WIDTH = 220;
export const MAX_SIDEBAR_WIDTH = 420;
export const SIDEBAR_WIDTH_STORAGE_KEY = 'op-workspace-sidebar-width';

export function clampSidebarWidth(raw: number): number {
  if (!Number.isFinite(raw)) return DEFAULT_SIDEBAR_WIDTH;
  return Math.round(Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, raw)));
}

const noopSubscribe = () => () => {};

function readStoredSidebarWidth(): number | null {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampSidebarWidth(parsed) : null;
  } catch {
    return null;
  }
}

function writeStoredSidebarWidth(width: number): void {
  try {
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(clampSidebarWidth(width)));
  } catch {
    // Ignore private-mode / quota storage failures.
  }
}

function clearStoredSidebarWidth(): void {
  try {
    window.localStorage.removeItem(SIDEBAR_WIDTH_STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
}

export function formatRelativeTime(iso: string): string {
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

// Path-only icons (zero <rect> primitives so header SVG invariants stay clean).
export function SidebarPanelIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      <path d="M2.25 3.25h11.5v9.5H2.25Z" />
      <path d="M6.25 3.25v9.5" />
    </svg>
  );
}

function folioSwatchBackground(
  palette: PageStudioPageSummary['spec']['theme']['palette'],
): string {
  const design = CARD_DESIGNS[palette] ?? CARD_DESIGNS.vivid;
  return pageSwatchBackground(design);
}

export interface WorkspaceListsProps {
  variant: 'sidebar' | 'popover';
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  sessions: AgentSession[];
  loadingSessions: boolean;
  activeSessionId?: string | null;
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  pages: PageStudioPageSummary[];
  loadingPages: boolean;
  pagesError: string | null;
  activePageId: string | null;
  onSelectPage?: (page: PageStudioPageSummary) => void;
  onDeletePage: (pageId: string) => void;
  listRef?: RefObject<HTMLDivElement | null>;
  showAuthSync?: boolean;
  authProviders?: { google: boolean; twitter: boolean };
  onSocialSignIn?: (provider: 'google' | 'twitter') => void;
}

export function WorkspaceLists({
  variant,
  activeTab,
  onTabChange,
  sessions,
  loadingSessions,
  activeSessionId,
  onSelectSession,
  onDeleteSession,
  pages,
  loadingPages,
  pagesError,
  activePageId,
  onSelectPage,
  onDeletePage,
  listRef,
  showAuthSync = false,
  authProviders,
  onSocialSignIn,
}: WorkspaceListsProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const isSidebar = variant === 'sidebar';
  const chatsTabTestId = isSidebar ? 'workspace-tab-chats' : 'agent-history-tab-chats';
  const foliosTabTestId = isSidebar ? 'workspace-tab-folios' : 'agent-history-tab-folios';
  const foliosListTestId = isSidebar ? 'workspace-folios-list' : 'agent-folios-list';

  return (
    <div className={isSidebar ? 'workspace-lists workspace-lists-sidebar' : 'workspace-lists'}>
      <div className="agent-history-tabs" role="tablist" aria-label="Workspace sections">
        <button
          type="button"
          role="tab"
          className="agent-history-tab"
          aria-selected={activeTab === 'chats'}
          data-testid={chatsTabTestId}
          onClick={() => {
            setConfirmDeleteId(null);
            onTabChange('chats');
          }}
        >
          <span>Chats</span>
          {isSidebar && sessions.length > 0 && (
            <span className="workspace-tab-count">{sessions.length}</span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          className="agent-history-tab"
          aria-selected={activeTab === 'folios'}
          data-testid={foliosTabTestId}
          onClick={() => {
            setConfirmDeleteId(null);
            onTabChange('folios');
          }}
        >
          <span>Folios</span>
          {isSidebar && pages.length > 0 && (
            <span className="workspace-tab-count">{pages.length}</span>
          )}
        </button>
      </div>

      {activeTab === 'chats' ? (
        <>
          {loadingSessions ? (
            <div className="agent-history-status">Loading…</div>
          ) : sessions.length === 0 ? (
            <div className="agent-history-status">No recent chats</div>
          ) : (
            <div
              ref={listRef}
              className="agent-history-list"
              data-testid={isSidebar ? 'workspace-chats-list' : undefined}
            >
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className="agent-history-item"
                  data-active={activeSessionId === s.id}
                >
                  <button
                    type="button"
                    className="agent-history-select"
                    onClick={() => onSelectSession(s.id)}
                  >
                    <span
                      className="agent-history-title"
                      title={s.title || 'Untitled chat'}
                    >
                      {s.title || 'Untitled chat'}
                    </span>
                    <span className="agent-history-time">
                      {formatRelativeTime(s.updatedAt)}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="agent-history-delete"
                    aria-label={`Delete ${s.title || 'chat'}`}
                    title="Delete"
                    onClick={() => onDeleteSession(s.id)}
                  >
                    <CloseIcon size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {showAuthSync && authProviders && onSocialSignIn && (
            <div className="agent-auth-banner">
              <span>Sync across devices</span>
              <div className="agent-auth-links">
                {authProviders.google && (
                  <button
                    type="button"
                    className="agent-auth-btn"
                    onClick={() => onSocialSignIn('google')}
                  >
                    Google
                  </button>
                )}
                {authProviders.twitter && (
                  <button
                    type="button"
                    className="agent-auth-btn"
                    onClick={() => onSocialSignIn('twitter')}
                  >
                    X
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          {loadingPages && pages.length === 0 ? (
            <div className="agent-history-status">Loading…</div>
          ) : pagesError && pages.length === 0 ? (
            <div className="agent-history-status">{pagesError}</div>
          ) : pages.length === 0 ? (
            <div className="agent-history-status">No folios yet</div>
          ) : (
            <div
              ref={listRef}
              className="agent-history-list"
              data-testid={foliosListTestId}
            >
              {pages.map((p) => {
                const published = p.visibility !== 'draft';
                const walletCount = p.spec.wallets.length || p.walletAddresses.length || 1;
                const palette = p.spec.theme.palette;
                const title = p.title || 'Untitled Folio';
                const tooltip =
                  walletCount > 1 ? `${title} · ${walletCount} wallets` : title;
                const editHref = `/folio/${encodeURIComponent(p.slug)}/edit`;
                const isConfirming = confirmDeleteId === p.id;

                if (isConfirming) {
                  return (
                    <div
                      key={p.id}
                      className="agent-history-item agent-brief-item agent-brief-confirm-row"
                      data-testid="folio-live-delete-confirm"
                      role="group"
                      aria-label={`Confirm removing live folio ${title}`}
                    >
                      <span className="agent-brief-confirm-text">Remove live link?</span>
                      <div className="agent-brief-confirm-actions">
                        <button
                          type="button"
                          className="agent-brief-confirm-btn agent-brief-confirm-danger"
                          data-testid="folio-confirm-remove-btn"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onDeletePage(p.id);
                          }}
                        >
                          Remove
                        </button>
                        <button
                          type="button"
                          className="agent-brief-confirm-btn"
                          data-testid="folio-confirm-cancel-btn"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  );
                }

                // Single horizontal row matching Chats rhythm (36px height); right status swaps in-place for delete icon on hover.
                const rowInner = (
                  <span className="agent-brief-row">
                    <span
                      className="agent-brief-swatch"
                      style={{ background: folioSwatchBackground(palette) }}
                      aria-hidden="true"
                    />
                    <span className="agent-history-title" title={tooltip}>
                      {title}
                    </span>
                    <FolioStatus
                      status={published ? 'live' : 'draft'}
                      className="agent-brief-status"
                    />
                  </span>
                );

                return (
                  <div
                    key={p.id}
                    className="agent-history-item agent-brief-item"
                    data-active={activePageId === p.id}
                  >
                    <button
                      type="button"
                      className="agent-history-select agent-page-select"
                      title={tooltip}
                      onClick={() => onSelectPage?.(p)}
                    >
                      {rowInner}
                    </button>

                    <div className="agent-brief-hover-actions">
                      <a
                        href={editHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="agent-brief-action-btn agent-brief-open-btn"
                        aria-label="Open Folio in new tab"
                        title="Open Folio"
                        data-testid="folio-row-open-new-tab"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <ExternalArrowIcon size={12} />
                      </a>
                      <button
                        type="button"
                        className="agent-brief-action-btn agent-brief-delete"
                        aria-label={`Delete ${title}`}
                        title={published ? 'Remove live folio' : 'Delete folio'}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (published) {
                            setConfirmDeleteId(p.id);
                          } else {
                            onDeletePage(p.id);
                          }
                        }}
                      >
                        <CloseIcon size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export interface WorkspaceSidebarProps extends Omit<WorkspaceListsProps, 'variant' | 'listRef'> {
  onNewChat: () => void;
  onCollapseSidebar: () => void;
}

export function WorkspaceSidebar({
  onNewChat,
  onCollapseSidebar,
  ...listProps
}: WorkspaceSidebarProps) {
  const storedWidth = useSyncExternalStore(noopSubscribe, readStoredSidebarWidth, () => null);
  const [customWidth, setCustomWidth] = useState<number | null | undefined>(undefined);
  const sidebarRef = useRef<HTMLElement>(null);

  const width = clampSidebarWidth(
    customWidth !== undefined ? (customWidth ?? DEFAULT_SIDEBAR_WIDTH) : (storedWidth ?? DEFAULT_SIDEBAR_WIDTH),
  );

  const commitWidth = useCallback((next: number, persist: boolean) => {
    const clamped = clampSidebarWidth(next);
    setCustomWidth(clamped);
    if (persist) {
      writeStoredSidebarWidth(clamped);
    }
  }, []);

  const handleResetWidth = useCallback(() => {
    clearStoredSidebarWidth();
    setCustomWidth(null);
  }, []);

  const measureSidebarWidth = useCallback(
    (clientX: number) => clientX - (sidebarRef.current?.getBoundingClientRect().left ?? 0),
    [],
  );

  const { isResizing, handleResizePointerDown, handleResizeKeyDown } = useHorizontalResize({
    width,
    direction: 'right',
    measureWidth: measureSidebarWidth,
    onCommit: commitWidth,
    onReset: handleResetWidth,
  });

  const widthStyle = { '--workspace-sidebar-w': `${width}px` } as CSSProperties;

  return (
    <nav
      ref={sidebarRef}
      className="workspace-sidebar"
      style={widthStyle}
      aria-label="Workspace navigation"
      data-testid="workspace-sidebar"
      data-resizing={isResizing ? 'true' : undefined}
    >
      <div className="workspace-sidebar-head">
        <Brand
          compact
          ariaLabel="Open Portfolio home"
          title="Open Portfolio home"
        />
        <button
          type="button"
          className="agent-icon-btn"
          aria-label="Collapse sidebar"
          title="Collapse sidebar"
          data-testid="workspace-sidebar-collapse"
          onClick={onCollapseSidebar}
        >
          <SidebarPanelIcon />
        </button>
      </div>

      <div className="workspace-sidebar-cta">
        <button
          type="button"
          className="workspace-new-chat-btn"
          data-testid="workspace-new-chat"
          onClick={onNewChat}
        >
          <PlusIcon size={14} />
          <span>New chat</span>
        </button>
      </div>

      <WorkspaceLists variant="sidebar" {...listProps} />

      <div
        className="workspace-sidebar-resize-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize workspace sidebar"
        aria-valuemin={MIN_SIDEBAR_WIDTH}
        aria-valuemax={MAX_SIDEBAR_WIDTH}
        aria-valuenow={width}
        tabIndex={0}
        data-testid="workspace-sidebar-resize-handle"
        data-resizing={isResizing ? 'true' : undefined}
        onPointerDown={handleResizePointerDown}
        onDoubleClick={handleResetWidth}
        onKeyDown={handleResizeKeyDown}
      />
    </nav>
  );
}
