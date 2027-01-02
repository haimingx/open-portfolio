import { StatusPage } from '@/components/status-page';

// Shared by malformed addresses and names that do not resolve. The copy is fixed and ignores the URL; the lookup field prefills the input in the browser.
export default function NotFound() {
  return (
    <StatusPage
      eyebrow="404 · WALLET NOT FOUND"
      title="Wallet not found"
      description="This path is not a valid 0x address or resolvable ENS name. Enter another wallet below or return home."
      primaryHref="/"
      primaryLabel="Back to Home"
      showAddressLookup
      prefillFromPath
    />
  );
}
