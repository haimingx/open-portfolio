'use client';

import { StatusPage } from '@/components/status-page';

export default function RootError({ reset }: { error: Error; reset: () => void }) {
  return (
    <StatusPage
      eyebrow="UNEXPECTED ERROR"
      title="Something went wrong"
      description="An unexpected error interrupted this page. Try reloading, or jump straight to another wallet or chat."
      onRetry={reset}
      showAddressLookup
    />
  );
}
