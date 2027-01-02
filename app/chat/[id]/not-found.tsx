import { StatusPage } from '@/components/status-page';

export default function ChatSessionNotFound() {
  return (
    <StatusPage
      eyebrow="404 · CONVERSATION NOT FOUND"
      title="Conversation not found"
      description="This conversation does not exist or belongs to a different browser session."
      primaryHref="/chat"
      primaryLabel="Start New Chat"
      showAddressLookup
    />
  );
}
