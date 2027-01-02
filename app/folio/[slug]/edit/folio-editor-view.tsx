'use client';

import { useCallback, useMemo } from 'react';
import {
  PageControllerProvider,
  usePageController,
} from '@/components/agent/page-controller';
import { PageStudioCanvas } from '@/components/agent/page-studio-canvas';
import type { PageStudioPageSummary } from '@/components/agent/use-page-studio';
import type { ResolvedPortfolioPageData } from '@/lib/portfolio-pages/resolved-types';
import { buildFolioPageContext } from '@/lib/portfolio-pages/view-helpers';

function FolioEditorSurface() {
  const {
    agentEnabled,
    isOpen,
    studio,
    toggleAgent,
    prefillComposer,
    registerAskButton,
  } = usePageController();

  const handleAskBlock = useCallback(
    (blockId: string, blockTitle?: string) => {
      const targetName = blockTitle?.trim() || blockId;
      prefillComposer(`About "${targetName}": `);
    },
    [prefillComposer],
  );

  return (
    <PageStudioCanvas
      studio={studio}
      onAskBlock={handleAskBlock}
      agentEnabled={agentEnabled}
      isAssistantOpen={isOpen}
      onToggleAssistant={toggleAgent}
      registerAskButton={registerAskButton}
    />
  );
}

export function FolioEditorView({
  initialPage,
  initialPreviewData,
  agentEnabled = true,
}: {
  initialPage: PageStudioPageSummary;
  initialPreviewData: ResolvedPortfolioPageData;
  agentEnabled?: boolean;
}) {
  const pageContext = useMemo(
    () => buildFolioPageContext(initialPreviewData.masthead),
    [initialPreviewData.masthead],
  );

  return (
    <PageControllerProvider
      pageContext={pageContext}
      agentEnabled={agentEnabled}
      defaultOpen
      isStudioRoute
      initialPage={initialPage}
      initialPreviewData={initialPreviewData}
      initialSessionId={initialPage.sourceSessionId}
    >
      <FolioEditorSurface />
    </PageControllerProvider>
  );
}
