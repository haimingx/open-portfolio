'use client';

import { StatusPage } from '@/components/status-page';

export default function WalletError({ reset }: { error: Error; reset: () => void }) {
  return (
    <StatusPage
      eyebrow="DATA UNAVAILABLE"
      title="Chain data could not be loaded"
      description="Live balances could not be fetched from upstream chain indexes right now. Try again in a moment, or inspect another wallet below."
      onRetry={reset}
      showAddressLookup
    />
  );
}
