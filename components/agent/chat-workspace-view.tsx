'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { ActionHandlerMap, StoredMessage } from '@/lib/agent-core/client';
import type { PortfolioPageContext } from '@/lib/portfolio-agent/context';
import { AgentDrawer } from './agent-drawer';
import {
  getIsDockedDesktop,
  navigateWalletTarget,
  subscribeDesktopDocked,
} from './page-controller';
import { usePageStudio } from './use-page-studio';

const STANDALONE_CHAT_CONTEXT: PortfolioPageContext = { pageType: 'chat' };

export function ChatWorkspaceView({
  initialSessionId = null,
  initialMessages,
  initialLandingSeed = 0,
}: {
  initialSessionId?: string | null;
  initialMessages?: StoredMessage[];
  initialLandingSeed?: number;
}) {
  const router = useRouter();
  const isDesktop = useSyncExternalStore(subscribeDesktopDocked, getIsDockedDesktop, () => true);
  const studio = usePageStudio();

  const loadPageRef = useRef(studio.loadPage);
  const expandInlineRef = useRef(studio.expandInlinePreview);
  const refreshPagesRef = useRef(studio.refreshPagesList);

  useEffect(() => {
    loadPageRef.current = studio.loadPage;
    expandInlineRef.current = studio.expandInlinePreview;
    refreshPagesRef.current = studio.refreshPagesList;
  }, [studio.loadPage, studio.expandInlinePreview, studio.refreshPagesList]);

  const actionHandlers = useMemo<ActionHandlerMap>(
    () => ({
      ui_navigate: (args) => navigateWalletTarget(router, args),

      ui_open_page_studio: (args) => {
        const action = args.action === 'close' ? 'close' : 'open';
        if (action === 'close') return;
        const pageId = typeof args.pageId === 'string' ? args.pageId.trim() : '';
        if (!pageId) return;
        void loadPageRef.current(pageId);
        expandInlineRef.current(pageId, { forceRefresh: true });
        void refreshPagesRef.current();
      },
    }),
    [router],
  );

  return (
    <AgentDrawer
      variant="workspace"
      open
      isOverlay={!isDesktop}
      initialSessionId={initialSessionId}
      initialMessages={initialMessages}
      initialLandingSeed={initialLandingSeed}
      pageContext={STANDALONE_CHAT_CONTEXT}
      actionHandlers={actionHandlers}
      studio={studio}
    />
  );
}
