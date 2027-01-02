'use client';

import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { CopyAddressButton } from '@/components/copy-address';
import { ChainLogo, ChainPile, TokenLogo } from '@/components/logo';
import { Money } from '@/components/money';
import { Price } from '@/components/price';
import { ValueCurve } from '@/components/value-curve';
import { bandStep } from '@/lib/card';
import type { Verdict } from '@/lib/compare';
import {
  countChains,
  formatCompactMoney,
  formatDay,
  formatMoney,
  formatStamp,
  shortAddress,
} from '@/lib/format';
import type { Others } from '@/lib/portfolio';
import type {
  ResolvedPageMasthead,
  ResolvedWalletSummary,
} from '@/lib/portfolio-pages/resolved-types';
import {
  distinctWalletBadgeName,
  stripLeadingWalletPrefix,
} from '@/lib/portfolio-pages/wallet-identity';
import type { ChainTotal, HistoryPoint } from '@/lib/types';
import { AddressLensForm, TokenLensForm } from './lens-forms';
import { formatSignedPct } from './primitives';
import { resolveDeltaTone } from './trend';

function normalizeTitle(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

function isRedundantCompareTitle(
  title: string,
  first: ResolvedWalletSummary,
  second: ResolvedWalletSummary,
): boolean {
  const norm = normalizeTitle(title);
  const candidates = [
    `${first.displayLabel} vs ${second.displayLabel}`,
    `${first.ensName ?? first.displayLabel} vs ${second.ensName ?? second.displayLabel}`,
    `${first.label ?? first.displayLabel} vs ${second.label ?? second.displayLabel}`,
  ];
  return candidates.some((c) => norm === normalizeTitle(c));
}

function Measure({
  verdict,
  position,
  children,
}: {
  verdict: Verdict;
  position: Verdict;
  children: ReactNode;
}) {
  return <span className={verdict === -position ? 'behind' : 'ahead'}>{children}</span>;
}

function CompareStrataColumn({
  layers,
  others,
  mirror,
}: {
  layers: ChainTotal[];
  others: Others | null;
  mirror: boolean;
}) {
  return (
    <div className={`vs-strata${mirror ? ' mirror' : ''}`}>
      {layers.map((c, i) => {
        const step = bandStep(i, layers.length);
        return (
          <div
            key={c.id}
            className="vs-layer"
            style={
              {
                '--share': c.share.toFixed(2),
                '--band': `var(--l${step})`,
                '--text': `var(--f${step})`,
              } as CSSProperties
            }
          >
            <span className="vs-chain">
              <ChainLogo src={c.logoUrl} name={c.name} chainId={c.id} />
              <span className="vs-chain-name">{c.name}</span>
            </span>
            <span className="num">{c.share.toFixed(1)}%</span>
          </div>
        );
      })}
      {others && (
        <div
          className="vs-layer vs-rest"
          style={{ '--band': 'var(--l7)', '--text': 'var(--f7)' } as CSSProperties}
        >
          <span className="vs-chain">
            <ChainPile chains={others.chains} />
            <span className="vs-chain-name">Other {others.chains.length} chains</span>
          </span>
          <span className="num">{others.share.toFixed(1)}%</span>
        </div>
      )}
    </div>
  );
}

function CompareMastheadSide({
  wallet,
  position,
  valueVerdict,
  ageVerdict,
  chainsVerdict,
  curvePoints,
  showCurve,
  mode,
}: {
  wallet: ResolvedWalletSummary;
  position: Verdict;
  valueVerdict: Verdict;
  ageVerdict: Verdict;
  chainsVerdict: Verdict;
  curvePoints: readonly HistoryPoint[];
  showCurve: boolean;
  mode: 'public' | 'studio';
}) {
  const mirror = position < 0;
  const linkProps =
    mode === 'studio' ? { target: '_blank', rel: 'noopener noreferrer' } : {};
  const badgeName = distinctWalletBadgeName(wallet.address, wallet.label, wallet.ensName);
  const validCurve =
    showCurve &&
    curvePoints.filter((p) => p.value !== null && Number.isFinite(p.value)).length >= 2;

  return (
    <div className={`vs-side${mirror ? ' mirror' : ''}`}>
      {validCurve && (
        <div className="vs-curve">
          <ValueCurve
            name={wallet.displayLabel}
            mirror={mirror}
            initialPoints={curvePoints}
          />
        </div>
      )}
      <div className="vs-identity">
        <div className="vs-name-slot">
          {badgeName && (
            <Link
              className={`ens-name${valueVerdict === -position ? ' behind' : ''}`}
              href={`/${wallet.path}`}
              title={badgeName}
              {...linkProps}
            >
              {badgeName}
            </Link>
          )}
        </div>
        <CopyAddressButton address={wallet.address} className="vs-address" />
      </div>
      <div className="vs-figure num">
        <Measure verdict={valueVerdict} position={position}>
          {formatCompactMoney(wallet.totalUsd)}
        </Measure>
      </div>
      <p className="vs-facts">
        {wallet.age && (
          <>
            <Measure verdict={ageVerdict} position={position}>
              {wallet.age}
            </Measure>
            <span aria-hidden="true">·</span>
          </>
        )}
        <Measure verdict={chainsVerdict} position={position}>
          {countChains(wallet.chainCount)}
        </Measure>
      </p>
    </div>
  );
}

export interface PageMastheadProps {
  masthead: ResolvedPageMasthead;
  mode?: 'public' | 'studio';
  slug?: string;
}

/**
 * Structured Page Masthead supporting all three Folio entity modes:
 * - Mode A (market): Pure Token / Market Folio with live spot hero + permanent ?token= switcher (zero $0)
 * - Mode B (wallet / compare): Resolved wallet(s) + permanent quiet 2px ?address= / ?vs= Lens bar
 * - Mode C (template-prompt): Privacy-first reusable template with prominent 2px hero input (zero $0)
 */
export function PageMasthead({ masthead, mode = 'public', slug }: PageMastheadProps) {
  const linkProps =
    mode === 'studio' ? { target: '_blank', rel: 'noopener noreferrer' } : {};
  const showPublicLens = mode === 'public' && Boolean(slug);
  const preserveTokens = masthead.isTokenOverridden ? masthead.activeTokens : [];

  // MODE A: Pure Market / Token Folio (wallets: [] and no wallet-dependent blocks)
  if (masthead.displayMode === 'market') {
    const primary = masthead.primaryToken;
    const primaryName =
      primary && primary.name && primary.name.trim().toLowerCase() !== primary.symbol.toLowerCase()
        ? primary.name.trim()
        : null;
    const primaryDeltaTone = primary
      ? resolveDeltaTone(primary.change24hPct ?? primary.change24hUsd)
      : 'flat';

    return (
      <section
        className="lead pb-lead-market"
        aria-label={masthead.title}
        data-testid="folio-market-masthead"
      >
        <div className="lead-top pb-lead-eyebrow-row">
          <div className="pb-eyebrow-left">
            {primary ? (
              <span className="pb-market-eyebrow-pill" data-testid="folio-market-eyebrow">
                <TokenLogo src={primary.logoUrl} symbol={primary.symbol} size={18} />
                <span className="pb-market-eyebrow-sym">{primary.symbol}</span>
                {primaryName && <span className="pb-market-eyebrow-name">· {primaryName}</span>}
              </span>
            ) : (
              <span className="pb-market-eyebrow-pill" data-testid="folio-market-eyebrow">
                <span className="pb-market-eyebrow-sym">Market</span>
                {masthead.marketSymbols.length > 0 && (
                  <span className="pb-market-eyebrow-name">
                    · {masthead.marketSymbols.slice(0, 4).join(' · ')}
                  </span>
                )}
              </span>
            )}
            {showPublicLens && masthead.isTokenOverridden && slug && (
              <Link
                href={`/folio/${encodeURIComponent(slug)}`}
                prefetch={false}
                className="pb-lens-reset-link"
                data-testid="folio-lens-reset"
              >
                Reset
              </Link>
            )}
          </div>
          {showPublicLens && slug && masthead.hasTokenBlocks && (
            <TokenLensForm slug={slug} initialError={masthead.lensError} />
          )}
        </div>

        <div className="pb-masthead-heading">
          <h1 className={primary?.priceUsd != null ? 'pb-masthead-title' : 'pb-minimal-title'}>
            {masthead.title}
          </h1>
          {masthead.subtitle && <p className="pb-masthead-sub">{masthead.subtitle}</p>}
        </div>

        <div className="lead-body pb-market-lead-body">
          {primary && primary.priceUsd !== null && (
            <div className="pb-market-hero-price num">
              <span className="pb-market-hero-val" data-testid="folio-market-hero-price">
                <Price value={primary.priceUsd} />
              </span>
              {primary.change24hPct !== null && (
                <span
                  className="pb-market-hero-delta"
                  data-trend={primaryDeltaTone}
                  data-testid="folio-market-hero-delta"
                >
                  {formatSignedPct(primary.change24hPct)}
                  <span className="pb-market-hero-win">24h</span>
                </span>
              )}
            </div>
          )}
          <p className="note" suppressHydrationWarning>
            {primary
              ? `Live ${primary.symbol} spot market feed.`
              : `Live market quotes across ${masthead.marketSymbols.length} ${masthead.marketSymbols.length === 1 ? 'asset' : 'assets'}.`}{' '}
            <span className="stamp">
              As of{' '}
              <time dateTime={new Date(masthead.generatedAt).toISOString()}>
                {formatStamp(masthead.generatedAt)}
              </time>
              .
            </span>
          </p>
        </div>
      </section>
    );
  }

  // MODE C: Privacy-First Reusable Template (wallets: [] with wallet-dependent blocks)
  if (masthead.displayMode === 'template-prompt') {
    return (
      <section
        className="lead pb-lead-template"
        aria-label={masthead.title}
        data-testid="folio-template-masthead"
      >
        <div className="lead-top pb-lead-eyebrow-row">
          <div className="pb-eyebrow-left">
            <span className="pb-template-badge">Template</span>
            {masthead.scopedProtocols.length > 0 && (
              <span className="pb-template-scope-meta">
                {masthead.scopedProtocols.slice(0, 4).join(' · ')}
              </span>
            )}
          </div>
        </div>

        <div className="pb-masthead-minimal-body pb-template-hero-body">
          <h1 className="pb-minimal-title">{masthead.title}</h1>
          {masthead.subtitle && <p className="pb-masthead-sub">{masthead.subtitle}</p>}
          {showPublicLens && slug ? (
            <AddressLensForm
              slug={slug}
              requiresCompare={masthead.requiresComparePair}
              prominent
              preserveTokens={preserveTokens}
              initialError={masthead.lensError}
            />
          ) : (
            <p className="note">
              Privacy-first template — visitors enter any public address or ENS name at view time.
            </p>
          )}
        </div>
      </section>
    );
  }

  // MODE B (Compare): 2-wallet comparison masthead reusing host .vs-lead + mirrored .vs-layers
  if (masthead.displayMode === 'compare' && masthead.compare) {
    const {
      first,
      second,
      verdict,
      firstCurve,
      secondCurve,
      firstLayers,
      firstOthers,
      secondLayers,
      secondOthers,
    } = masthead.compare;
    const showCustomTitle = !isRedundantCompareTitle(masthead.title, first, second);
    const hasStrata =
      firstLayers.length > 0 ||
      firstOthers !== null ||
      secondLayers.length > 0 ||
      secondOthers !== null;

    return (
      <>
        <h1 className="sr-status">{masthead.title}</h1>
        <section className="vs-lead" aria-label={masthead.title}>
          <div className="pb-vs-top-row">
            <p className="vs-stamp" suppressHydrationWarning>
              As of{' '}
              <time dateTime={new Date(masthead.generatedAt).toISOString()}>
                {formatStamp(masthead.generatedAt)}
              </time>
              {masthead.failedChains.length > 0
                ? '. Part of this comparison could not be read, so neither side is marked ahead.'
                : ''}
            </p>
            {showPublicLens && slug && (
              <div className="pb-vs-lens-controls">
                {masthead.isAddressOverridden && (
                  <Link
                    href={`/folio/${encodeURIComponent(slug)}`}
                    prefetch={false}
                    className="pb-lens-reset-link"
                    data-testid="folio-lens-reset"
                  >
                    Reset
                  </Link>
                )}
                <AddressLensForm
                  slug={slug}
                  requiresCompare
                  preserveTokens={preserveTokens}
                  initialError={masthead.lensError}
                />
              </div>
            )}
          </div>
          <CompareMastheadSide
            wallet={first}
            position={1}
            valueVerdict={verdict.value}
            ageVerdict={verdict.age}
            chainsVerdict={verdict.chains}
            curvePoints={firstCurve}
            showCurve={masthead.showCurve}
            mode={mode}
          />
          <CompareMastheadSide
            wallet={second}
            position={-1}
            valueVerdict={verdict.value}
            ageVerdict={verdict.age}
            chainsVerdict={verdict.chains}
            curvePoints={secondCurve}
            showCurve={masthead.showCurve}
            mode={mode}
          />
          {(showCustomTitle || masthead.subtitle) && (
            <div className="pb-vs-caption">
              {showCustomTitle && <span className="pb-vs-caption-title">{masthead.title}</span>}
              {masthead.subtitle && <span className="pb-vs-caption-sub">{masthead.subtitle}</span>}
            </div>
          )}
        </section>
        {hasStrata && (
          <div className="vs-layers">
            <CompareStrataColumn layers={firstLayers} others={firstOthers} mirror={false} />
            <CompareStrataColumn layers={secondLayers} others={secondOthers} mirror />
          </div>
        )}
      </>
    );
  }

  // MODE B (Wallet / Multi-Wallet): Resolved wallet masthead + permanent quiet 2px address lens
  const singleWallet = masthead.wallets.length === 1 ? masthead.wallets[0] : null;
  const singleBadgeName = singleWallet
    ? distinctWalletBadgeName(singleWallet.address, singleWallet.label, singleWallet.ensName)
    : null;
  const heroDisplayTitle = singleWallet
    ? stripLeadingWalletPrefix(masthead.title, [
        singleWallet.label,
        singleWallet.ensName,
        shortAddress(singleWallet.address),
        singleWallet.address,
      ])
    : masthead.title.trim() || null;
  const showHeroHeading = Boolean(heroDisplayTitle || masthead.subtitle);
  const validCurve =
    masthead.showCurve &&
    masthead.curvePoints.filter((p) => p.value !== null && Number.isFinite(p.value)).length >= 2;

  const holdingsNote = `Tokens and positions${
    masthead.debtUsd > 0 ? `, net of ${formatMoney(masthead.debtUsd)} debt,` : ''
  } across ${countChains(masthead.chainCount)}.`;

  return (
    <section
      className={`lead${masthead.mode === 'minimal' ? ' pb-lead-minimal' : ''}`}
      aria-label={masthead.title}
    >
      <div className="lead-top pb-lead-eyebrow-row">
        <div className="pb-eyebrow-left">
          {singleWallet ? (
            <div className="identity">
              {singleBadgeName && (
                <Link
                  href={`/${singleWallet.path}`}
                  className="ens-name pb-ens-link"
                  title={singleBadgeName}
                  {...linkProps}
                >
                  {singleBadgeName}
                </Link>
              )}
              <CopyAddressButton address={singleWallet.address} />
            </div>
          ) : (
            <div className="pb-wallets" aria-label="Included wallets">
              {masthead.wallets.map((w, idx) => {
                const badgeName = distinctWalletBadgeName(w.address, w.label, w.ensName);
                return (
                  <div key={w.id} className="identity pb-wallet-item">
                    {badgeName && (
                      <Link
                        href={`/${w.path}`}
                        className={`ens-name pb-ens-link${idx > 0 ? ' pb-ens-secondary' : ''}`}
                        title={badgeName}
                        {...linkProps}
                      >
                        {badgeName}
                      </Link>
                    )}
                    <CopyAddressButton address={w.address} />
                  </div>
                );
              })}
            </div>
          )}
          {showPublicLens && masthead.isAddressOverridden && slug && (
            <Link
              href={`/folio/${encodeURIComponent(slug)}`}
              prefetch={false}
              className="pb-lens-reset-link"
              data-testid="folio-lens-reset"
            >
              Reset
            </Link>
          )}
        </div>

        {showPublicLens && slug && (
          <AddressLensForm
            slug={slug}
            requiresCompare={masthead.requiresComparePair}
            preserveTokens={preserveTokens}
            initialError={masthead.lensError}
          />
        )}
      </div>

      {showHeroHeading && masthead.mode !== 'minimal' && (
        <div className="pb-masthead-heading">
          {heroDisplayTitle && <p className="pb-masthead-title">{heroDisplayTitle}</p>}
          {masthead.subtitle && <p className="pb-masthead-sub">{masthead.subtitle}</p>}
        </div>
      )}

      {masthead.mode === 'minimal' ? (
        <div className="pb-masthead-minimal-body">
          <h1 className="pb-minimal-title">{masthead.title}</h1>
          {masthead.subtitle && <p className="pb-masthead-sub">{masthead.subtitle}</p>}
          <p className="note num" suppressHydrationWarning>
            Net worth {formatMoney(masthead.totalUsd)}
            {masthead.debtUsd > 0 ? ` · Debt ${formatMoney(masthead.debtUsd)}` : ''} ·{' '}
            {countChains(masthead.chainCount)}.{' '}
            <span className="stamp">
              As of{' '}
              <time dateTime={new Date(masthead.generatedAt).toISOString()}>
                {formatStamp(masthead.generatedAt)}
              </time>
              .
            </span>
          </p>
        </div>
      ) : (
        <div className="lead-body">
          {validCurve && (
            <ValueCurve
              name={masthead.title}
              initialPoints={masthead.curvePoints}
              dockReadout
            />
          )}
          <h1 className="num">
            {masthead.mode === 'story' && masthead.story ? (
              masthead.story.age
            ) : (
              <Money value={masthead.totalUsd} />
            )}
          </h1>
          <p className="note" suppressHydrationWarning>
            {masthead.mode === 'story' && masthead.story
              ? `On-chain since ${formatDay(masthead.story.since)} across ${countChains(masthead.story.chains)}.`
              : holdingsNote}{' '}
            <span className="stamp">
              As of{' '}
              <time dateTime={new Date(masthead.generatedAt).toISOString()}>
                {formatStamp(masthead.generatedAt)}
              </time>
              .
            </span>
          </p>
          {masthead.failedChains.length > 0 && (
            <p className="note">
              {masthead.failedChains.join(', ')} could not be read, so this total leaves it out. Try
              again in a minute.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
