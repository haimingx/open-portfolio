import { StatusPage } from '@/components/status-page';

export default function NotFound() {
  return (
    <StatusPage
      eyebrow="404 · NOT FOUND"
      title="Page not found"
      description="This link does not match an active page. Check the address, return home, or inspect any wallet below."
      primaryHref="/"
      primaryLabel="Back to Home"
      showAddressLookup
    />
  );
}
