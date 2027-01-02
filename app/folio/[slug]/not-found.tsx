import { StatusPage } from '@/components/status-page';

export default function FolioNotFound() {
  return (
    <StatusPage
      eyebrow="404 · FOLIO NOT FOUND"
      title="Folio not found"
      description="This Folio does not exist, has been removed, or is not publicly shared."
      primaryHref="/"
      primaryLabel="Back to Home"
      showAddressLookup
    />
  );
}
