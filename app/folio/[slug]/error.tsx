'use client';

import { StatusPage } from '@/components/status-page';

export default function FolioError({ reset }: { error: Error; reset: () => void }) {
  return (
    <StatusPage
      eyebrow="DATA UNAVAILABLE"
      title="Folio could not be loaded"
      description="Live portfolio or market data for this Folio could not be fetched right now. Try again in a moment, or inspect another wallet below."
      onRetry={reset}
      showAddressLookup
    />
  );
}
