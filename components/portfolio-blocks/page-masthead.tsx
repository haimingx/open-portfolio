'use client';

import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { ChainLogo, ChainPile } from '@/components/logo';
import { Money } from '@/components/money';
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
import type { ResolvedPageMasthead, ResolvedWalletSummary } from '@/lib/portfolio-pages/resolve';
import type { ChainTotal, HistoryPoint } from '@/lib/types';

function normalizeTitle(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

function isRedundantSingleTitle(title: string, wallets: readonly ResolvedWalletSummary[]): boolean {
  if (wallets.length !== 1) return false;
  const norm = normalizeTitle(title);
  const w = wallets[0];
  return (
    norm === normalizeTitle(w.displayLabel) ||
    (w.ensName !== null && norm === normalizeTitle(w.ensName)) ||
    norm === normalizeTitle(shortAddress(w.address)) ||
    norm === normalizeTitle(w.address)
  );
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
              <ChainLogo src={c.logoUrl} name={c.name} />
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
  const badgeName = wallet.label ?? wallet.ensName;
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
        <Link className="vs-address" href={`/${wallet.path}`} {...linkProps}>
          {shortAddress(wallet.address)}
        </Link>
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
}

/**
 * Structured Page Masthead inheriting the exact host `.lead` (single/multi-wallet) and
 * `.vs-lead` + `.vs-layers` (2-wallet comparison) visual grammar without duplicating text.
 */
export function PageMasthead({ masthead, mode = 'public' }: PageMastheadProps) {
  const linkProps =
    mode === 'studio' ? { target: '_blank', rel: 'noopener noreferrer' } : {};

  // 2-wallet comparison masthead reuses host .vs-lead + mirrored .vs-layers identically to /[address]/vs/[other].
  if (masthead.mode === 'compare' && masthead.compare) {
    const { first, second, verdict, firstCurve, secondCurve, firstLayers, firstOthers, secondLayers, secondOthers } =
      masthead.compare;
    const showCustomTitle = !isRedundantCompareTitle(masthead.title, first, second);
    const hasStrata =
      firstLayers.length > 0 || firstOthers !== null || secondLayers.length > 0 || secondOthers !== null;

    return (
      <>
        <h1 className="sr-status">{masthead.title}</h1>
        <section className="vs-lead" aria-label={masthead.title}>
          <p className="vs-stamp" suppressHydrationWarning>
            As of{' '}
            <time dateTime={new Date(masthead.generatedAt).toISOString()}>
              {formatStamp(masthead.generatedAt)}
            </time>
            {masthead.failedChains.length > 0
              ? '. Part of this comparison could not be read, so neither side is marked ahead.'
              : ''}
          </p>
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

  const singleWallet = masthead.wallets.length === 1 ? masthead.wallets[0] : null;
  const showDistinctTitle = !isRedundantSingleTitle(masthead.title, masthead.wallets);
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
      <div className="lead-top">
        {singleWallet ? (
          <div className="identity">
            {(singleWallet.label ?? singleWallet.ensName) && (
              <Link
                href={`/${singleWallet.path}`}
                className="ens-name pb-ens-link"
                title={singleWallet.label ?? singleWallet.ensName ?? undefined}
                {...linkProps}
              >
                {singleWallet.label ?? singleWallet.ensName}
              </Link>
            )}
            <Link href={`/${singleWallet.path}`} className="addr pb-addr-link" {...linkProps}>
              {shortAddress(singleWallet.address)}
            </Link>
          </div>
        ) : (
          <div className="pb-wallets" aria-label="Included wallets">
            {masthead.wallets.map((w, idx) => (
              <Link
                key={w.id}
                href={`/${w.path}`}
                className={`ens-name pb-ens-link${idx > 0 ? ' pb-ens-secondary' : ''}`}
                title={`${w.displayLabel} (${w.address})`}
                {...linkProps}
              >
                {w.displayLabel}
              </Link>
            ))}
          </div>
        )}
      </div>

      {showDistinctTitle && masthead.mode !== 'minimal' && (
        <div className="pb-masthead-heading">
          <p className="pb-masthead-title">{masthead.title}</p>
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
