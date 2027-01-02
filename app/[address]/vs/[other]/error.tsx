'use client';

import { StatusPage } from '@/components/status-page';

export default function CompareError({ reset }: { error: Error; reset: () => void }) {
  return (
    <StatusPage
      eyebrow="DATA UNAVAILABLE"
      title="Comparison could not be loaded"
      description="Live chain data for one or both wallets could not be fetched right now. Try again in a moment, or inspect a single wallet below."
      onRetry={reset}
      showAddressLookup
    />
  );
}
