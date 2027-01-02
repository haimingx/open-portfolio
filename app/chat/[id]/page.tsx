import { randomInt } from 'node:crypto';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { ChatWorkspaceView } from '@/components/agent/chat-workspace-view';
import { isPortfolioAgentEnabled } from '@/lib/portfolio-agent/agent';
import { loadOwnedChatSession } from '@/lib/portfolio-agent/chat-session-loader';

interface ChatSessionRouteProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: ChatSessionRouteProps): Promise<Metadata> {
  if (!isPortfolioAgentEnabled()) {
    return { title: 'Chat · Open Portfolio', robots: { index: false, follow: false } };
  }
  const { id } = await params;
  const owned = await loadOwnedChatSession(id, await headers()).catch(() => null);
  return {
    title: owned?.session.title
      ? `${owned.session.title} · Open Portfolio`
      : 'Chat · Open Portfolio',
    robots: { index: false, follow: false },
  };
}

export default async function ChatSessionPage({ params }: ChatSessionRouteProps) {
  if (!isPortfolioAgentEnabled()) {
    notFound();
  }

  const { id } = await params;
  const owned = await loadOwnedChatSession(id, await headers());
  if (!owned) {
    notFound();
  }

  return (
    <ChatWorkspaceView
      initialSessionId={owned.session.id}
      initialMessages={owned.messages}
      initialLandingSeed={randomInt(0, 1_000_000)}
    />
  );
}
