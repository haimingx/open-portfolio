// Pure client-safe helpers shared by public /folio/[slug], Studio editor, and SSR metadata.
// Zero zod, zero server-only, zero LLM prompt imports.

import { formatMoney, formatPrice } from '@/lib/format';
import type { PortfolioPageContext } from '@/lib/portfolio-agent/context';
import type { CardStyle } from '@/lib/view-state';
import { buildLensQueryString } from './lens-url';
import type { ResolvedPageMasthead } from './resolved-types';

/**
 * Builds WYSIWYG Ask Assistant context strictly from active resolved Folio masthead entities
 * (zero stale/fake wallet binding on Mode A Market or Mode C Reusable Template Folios).
 */
export function buildFolioPageContext(masthead: ResolvedPageMasthead): PortfolioPageContext {
  if (
    masthead.displayMode === 'market' ||
    masthead.displayMode === 'template-prompt' ||
    masthead.wallets.length === 0
  ) {
    return {
      pageType: 'chat',
    };
  }

  const primary = masthead.wallets[0];
  const second = masthead.wallets[1];
  const isCompare = masthead.displayMode === 'compare' && Boolean(second);

  return {
    pageType: isCompare ? 'compare' : 'wallet',
    wallet: {
      address: primary.address,
      ensName: primary.ensName ?? null,
      ...(primary.label ? { label: primary.label } : {}),
    },
    walletLabel: primary.label ?? primary.ensName ?? undefined,
    ...(isCompare && second
      ? {
          compareWallet: {
            address: second.address,
            ensName: second.ensName ?? null,
            ...(second.label ? { label: second.label } : {}),
          },
          compareWalletLabel: second.label ?? second.ensName ?? undefined,
        }
      : {}),
    summary: {
      totalUsd: masthead.totalUsd,
      chainCount: masthead.chainCount,
      tokenCount: 0,
      positionCount: 0,
      debtUsd: masthead.debtUsd,
      asOf: new Date(masthead.generatedAt).toISOString(),
    },
  };
}

/**
 * Builds a compare-aware lens query string (?card=&address=&vs=&token=) preserving
 * active read-time address/vs/token overrides across public URLs, Share dialogs, and OG cards.
 */
export function buildFolioLensQuery(
  input: {
    isAddressOverridden: boolean;
    isTokenOverridden: boolean;
    activeAddresses: readonly string[];
    activeTokens: readonly string[];
    requiresComparePair: boolean;
  },
  options?: { card?: CardStyle | string | null },
): string {
  const addresses = input.isAddressOverridden ? input.activeAddresses : [];
  const tokens = input.isTokenOverridden ? input.activeTokens : [];
  if (input.requiresComparePair && addresses.length >= 2) {
    return buildLensQueryString({
      card: options?.card,
      addresses: [addresses[0]],
      vs: addresses[1],
      tokens,
    });
  }
  return buildLensQueryString({
    card: options?.card,
    addresses,
    tokens,
  });
}

/**
 * Computes consistent Share URL, social post text (including live primaryToken price on Market Folios),
 * and X intent link across both public /folio/[slug] and /folio/[slug]/edit Studio.
 */
export function buildFolioShareMeta(params: {
  slug: string;
  masthead: ResolvedPageMasthead;
  titleOverride?: string;
  origin?: string;
  lensQuery?: string;
}): {
  shareUrl: string;
  shareText: string;
  sharePost: string;
} {
  const { slug, masthead, origin = '', lensQuery = '' } = params;
  const title = params.titleOverride ?? masthead.title;
  const shareUrl = `${origin}/folio/${slug}${lensQuery}`;

  const shareText =
    masthead.displayMode === 'compare' && masthead.compare
      ? `${masthead.compare.first.displayLabel} vs ${masthead.compare.second.displayLabel} on Open Portfolio`
      : masthead.displayMode === 'market'
        ? masthead.primaryToken?.priceUsd != null
          ? `${title} · ${formatPrice(masthead.primaryToken.priceUsd)} on Open Portfolio`
          : `${title} on Open Portfolio`
        : masthead.displayMode === 'template-prompt'
          ? `${title} on Open Portfolio`
          : `${title} · ${formatMoney(masthead.totalUsd)} on Open Portfolio`;

  const sharePost = `https://x.com/intent/post?${new URLSearchParams({
    text: shareText,
    url: shareUrl,
  })}`;

  return { shareUrl, shareText, sharePost };
}
