import { DEPLOY_URL } from '@/lib/site';
import { StatusPage } from './status-page';

export function RateLimited() {
  return (
    <StatusPage
      eyebrow="RATE LIMITED"
      title="Too many requests right now"
      description="Upstream chain data is briefly rate-limited. Wait 30 seconds and refresh, or check another address below."
      primaryHref="/"
      primaryLabel="Back to Home"
      showAddressLookup
      footerNote={
        <>
          Need higher throughput? <a href={DEPLOY_URL}>Deploy your own copy</a> with your own API key.
        </>
      }
    />
  );
}
