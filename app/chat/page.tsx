import { randomInt } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ChatWorkspaceView } from '@/components/agent/chat-workspace-view';
import { isPortfolioAgentEnabled } from '@/lib/portfolio-agent/agent';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Chat · Open Portfolio',
  robots: { index: false, follow: false },
};

export default function ChatPage() {
  if (!isPortfolioAgentEnabled()) {
    notFound();
  }

  return <ChatWorkspaceView initialLandingSeed={randomInt(0, 1_000_000)} />;
}
