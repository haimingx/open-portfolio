'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import { pageStyleCss } from '@/lib/page-style';
import type { PortfolioPageContext, WalletRef } from '@/lib/portfolio-agent/context';
import { DEFAULT_CARD, parseView, type CardStyle } from '@/lib/view-state';
import { PageControllerProvider } from './agent/page-controller';
import { AskAiMenu } from './ask-ai-menu';
import { Brand } from './brand';
import { ShareFrame } from './share-dialog';
import { ThemeToggle } from './theme-toggle';

// The comparison page's frame: the same top bar and Share dialog as a wallet, around content rendered on the server.
export function CompareShell({
  title,
  firstPath,
  secondPath,
  firstWallet,
  secondWallet,
  agentEnabled = true,
  children,
}: {
  title: string;
  firstPath: string;
  secondPath: string;
  firstWallet?: WalletRef;
  secondWallet?: WalletRef;
  agentEnabled?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const card = parseView(new URLSearchParams(params.toString()), []).card;
  const [sharing, setSharing] = useState(false);
  const query = (style: CardStyle) => (style === DEFAULT_CARD ? '' : `?card=${style}`);
  const url = () => `${window.location.origin}${pathname}${query(card)}`;

  const pageContext = useMemo<PortfolioPageContext>(() => {
    const first = firstWallet ?? { address: firstPath, label: firstPath };
    const second = secondWallet ?? { address: secondPath, label: secondPath };
    return {
      pageType: 'compare',
      wallet: first,
      walletLabel: (first.label ?? first.ensName ?? firstPath).slice(0, 64),
      compareWallet: second,
      compareWalletLabel: (second.label ?? second.ensName ?? secondPath).slice(0, 64),
    };
  }, [firstPath, firstWallet, secondPath, secondWallet]);

  return (
    <PageControllerProvider
      pageContext={pageContext}
      onOpenShare={() => setSharing(true)}
      agentEnabled={agentEnabled}
    >
      <div className="compare-page">
        <style>{pageStyleCss(card)}</style>
        <header className="top">
          <Brand compact />
          <div className="tools">
            <AskAiMenu />
            <ThemeToggle />
            <button className="primary" aria-haspopup="dialog" onClick={() => setSharing(true)}>Share</button>
          </div>
        </header>
        {children}
        {sharing && (
          <ShareFrame title="Share this comparison" card={card} onCardChange={(style) => window.history.replaceState(null, '', `${pathname}${query(style)}`)}
            imageFor={(style) => `/${firstPath}/vs/${secondPath}/card?card=${style}`} preloadKey="compare" url={url()}
            post={`https://x.com/intent/post?${new URLSearchParams({ text: title, url: url() })}`} alt={`${title} on Open Portfolio`}
            fileName={`open-portfolio-${title.replaceAll(' ', '-').replaceAll('…', '-')}.png`} onClose={() => setSharing(false)} />
        )}
      </div>
    </PageControllerProvider>
  );
}
