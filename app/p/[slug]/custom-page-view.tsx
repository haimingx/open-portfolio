'use client';

import Link from 'next/link';
import { useCallback, useRef, useState, type CSSProperties } from 'react';
import {
  EditorialSparkline,
  formatSparkDateTimeUtc,
  formatSparkDayUtc,
  type SparklineScrubState,
} from '@/components/agent/cards/sparkline';
import { SafeMarkdown } from '@/components/agent/markdown';
import { Amount } from '@/components/amount';
import { Brand } from '@/components/brand';
import { Credits } from '@/components/credit-links';
import { ChainLogo, ChainPile, Logo } from '@/components/logo';
import { Money } from '@/components/money';
import { Price } from '@/components/price';
import { ShareFrame } from '@/components/share-dialog';
import { ThemeToggle } from '@/components/theme-toggle';
import { bandStep, ERA_BANDS } from '@/lib/card';
import {
  countChains,
  formatDay,
  formatMoney,
  formatRankMoney,
  formatStamp,
  shortAddress,
} from '@/lib/format';
import type {
  ResolvedChainStrataBlock,
  ResolvedDefiRiskBlock,
  ResolvedHoldingsTableBlock,
  ResolvedKpiStripBlock,
  ResolvedNarrativeBlock,
  ResolvedPageBlock,
  ResolvedPortfolioPageData,
  ResolvedTrendChartBlock,
  ResolvedWalletCompareBlock,
} from '@/lib/portfolio-pages/resolve';
import type { PagePalette, PageSpecV1 } from '@/lib/portfolio-pages/spec';
import {
  pageEraSideVars,
  pageLayerSideVars,
  pageRamp,
  scopedPageStyleCss,
} from '@/lib/portfolio-pages/theme';
import { eraBand, eraLabel } from '@/lib/story';
import { CARD_STYLES, DEFAULT_CARD, type CardStyle } from '@/lib/view-state';

const PREVIEW_ROWS = 8;

function isStandardCardStyle(palette: PagePalette): palette is CardStyle {
  return (CARD_STYLES as readonly string[]).includes(palette);
}

function KpiStripSection({ block }: { block: ResolvedKpiStripBlock }) {
  return (
    <section className="cp-section" aria-label={block.title ?? 'Key metrics'}>
      {block.title && (
        <div className="cp-section-head">
          <h2 className="cp-section-title">{block.title}</h2>
        </div>
      )}
      <div className="cp-kpi-grid">
        {block.items.map((item) => (
          <div key={item.metric} className="cp-kpi-cell">
            <span className="cp-kpi-label">{item.label}</span>
            <span
              className={`cp-kpi-value num${item.tone && item.tone !== 'default' ? ` tone-${item.tone}` : ''}`}
            >
              {item.formatted}
            </span>
            {item.sublabel && <span className="cp-kpi-sub">{item.sublabel}</span>}
          </div>
        ))}
      </div>
    </section>
  );
}

function ChainStrataSection({
  block,
  palette,
}: {
  block: ResolvedChainStrataBlock;
  palette: PagePalette;
}) {
  const { layers, others, story, variant } = block;

  if (variant === 'story' && story) {
    return (
      <section className="cp-section" aria-label={block.title ?? 'Wallet history by year'}>
        {block.title && (
          <div className="cp-section-head">
            <h2 className="cp-section-title">{block.title}</h2>
            <span className="cp-section-meta">On-chain since {formatDay(story.since)}</span>
          </div>
        )}
        <div className="cp-strata-full">
          <div className="layers">
            {story.eras.map((era, i) => {
              const band = eraBand(i, story.eras.length);
              const style = {
                '--i': story.eras.length - 1 - i,
                '--grow': era.grow.toFixed(4),
                '--band': `var(--l${band + 1})`,
                '--text': `var(--f${band + 1})`,
                ...pageEraSideVars(palette, band),
              } as CSSProperties;
              return (
                <div
                  key={era.year}
                  className={`layer era${band === ERA_BANDS - 1 ? ' deepest' : ''}`}
                  style={style}
                >
                  <span className="grid-row num">
                    <span className="name">
                      <ChainPile chains={era.chains} />
                      {eraLabel(era.chains)}
                    </span>
                    <span className="detail" />
                    <span className="value" />
                    <span className="share">{era.year}</span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    );
  }

  if (layers.length === 0 && !others) {
    return (
      <section className="cp-section" aria-label={block.title ?? 'Chain allocation'}>
        {block.title && (
          <div className="cp-section-head">
            <h2 className="cp-section-title">{block.title}</h2>
          </div>
        )}
        <p className="cp-empty">No positive chain balances found.</p>
      </section>
    );
  }

  if (variant === 'bar') {
    const ordered = [...layers].reverse();
    const ramp = pageRamp(palette, ordered.length);
    return (
      <section className="cp-section" aria-label={block.title ?? 'Chain allocation'}>
        <div className="cp-section-head">
          <h2 className="cp-section-title">{block.title ?? 'Chain Allocation'}</h2>
          <span className="cp-section-meta num">
            {formatMoney(block.totalUsd)} · {countChains(block.chains.length)}
          </span>
        </div>
        <div className="cp-strata-bar-wrap">
          <div className="cp-strata-bar" role="img" aria-label="Chain allocation bar">
            {ordered.map((c, idx) => (
              <div
                key={c.id}
                className="cp-strata-bar-seg"
                title={`${c.name}: ${c.share.toFixed(1)}%`}
                style={{
                  flex: `${Math.max(c.share, 0.5)} 1 0`,
                  background: ramp[ordered.length - 1 - idx]?.color ?? 'var(--l6)',
                }}
              />
            ))}
            {others && (
              <div
                className="cp-strata-bar-seg"
                title={`Other ${others.chains.length} chains: ${others.share.toFixed(1)}%`}
                style={{
                  flex: `${Math.max(others.share, 0.5)} 1 0`,
                  background: 'var(--l7)',
                }}
              />
            )}
          </div>
          <div className="cp-strata-legend">
            {ordered.map((c, idx) => (
              <div key={c.id} className="cp-strata-legend-row num">
                <span className="cp-strata-legend-left">
                  <span
                    className="cp-swatch-dot"
                    style={{ background: ramp[ordered.length - 1 - idx]?.color ?? 'var(--l6)' }}
                  />
                  <ChainLogo src={c.logoUrl} name={c.name} />
                  <span className="name-label">{c.name}</span>
                </span>
                <span>
                  {formatMoney(c.value)}{' '}
                  <span className="cp-section-meta">{c.share.toFixed(1)}%</span>
                </span>
              </div>
            ))}
            {others && (
              <div className="cp-strata-legend-row num">
                <span className="cp-strata-legend-left">
                  <span className="cp-swatch-dot" style={{ background: 'var(--l7)' }} />
                  <ChainPile chains={others.chains} />
                  <span className="name-label">Other {others.chains.length} chains</span>
                </span>
                <span>
                  {formatMoney(others.value)}{' '}
                  <span className="cp-section-meta">{others.share.toFixed(1)}%</span>
                </span>
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="cp-section" aria-label={block.title ?? 'Portfolio by chain'}>
      {block.title && (
        <div className="cp-section-head">
          <h2 className="cp-section-title">{block.title}</h2>
          <span className="cp-section-meta">{countChains(block.chains.length)}</span>
        </div>
      )}
      <div className="cp-strata-full">
        <div className="layers">
          {layers.map((c, index) => {
            const step = bandStep(index, layers.length);
            const style = {
              '--i': layers.length - 1 - index,
              '--share': (c.share / 100).toFixed(4),
              '--band': `var(--l${step})`,
              '--text': `var(--f${step})`,
              ...pageLayerSideVars(palette, index, layers.length),
            } as CSSProperties;
            return (
              <div key={c.id} className="layer" style={style}>
                <span className="grid-row num">
                  <span className="name">
                    <ChainLogo src={c.logoUrl} name={c.name} />
                    {c.name}
                  </span>
                  <span className="detail" />
                  <span className="value">
                    <Money value={c.value} />
                  </span>
                  <span className="share">{c.share.toFixed(1)}%</span>
                </span>
              </div>
            );
          })}
        </div>
        {others && (
          <div className="others">
            <span className="grid-row num">
              <span className="name">
                <ChainPile chains={others.chains} />
                <span className="name-label">Other {others.chains.length} chains</span>
              </span>
              <span className="detail" />
              <span className="value">
                <Money value={others.value} />
              </span>
              <span className="share">{others.share.toFixed(1)}%</span>
            </span>
          </div>
        )}
      </div>
    </section>
  );
}

function TrendChartSection({ block }: { block: ResolvedTrendChartBlock }) {
  const [scrub, setScrub] = useState<SparklineScrubState | null>(null);
  const validPoints = block.points.filter(
    (p): p is { time: string; value: number } => p.value !== null && Number.isFinite(p.value),
  );
  const { summary } = block;

  return (
    <section className="cp-section" aria-label={block.title ?? '7-Day Value Trend'}>
      <div className="cp-section-head">
        <h2 className="cp-section-title">{block.title ?? '7-Day Value Trend'}</h2>
        <span className="cp-section-meta num">
          {scrub
            ? `${formatMoney(scrub.value)}${scrub.label ? ` · ${scrub.label}` : ''}`
            : summary && summary.deltaPct !== null
              ? `${summary.deltaPct >= 0 ? '+' : ''}${summary.deltaPct.toFixed(1)}% (${summary.deltaUsd >= 0 ? '+' : ''}${formatMoney(summary.deltaUsd)})`
              : 'Last 7 days'}
        </span>
      </div>
      {validPoints.length < 2 || !summary ? (
        <p className="cp-empty">7-day valuation history is currently unavailable.</p>
      ) : (
        <div className="cp-trend-card">
          <EditorialSparkline
            points={validPoints}
            highValue={summary.high.valueUsd}
            lowValue={summary.low.valueUsd}
            formatAxisValue={(v) => formatRankMoney(v)}
            formatAxisLabel={formatSparkDayUtc}
            formatScrubLabel={formatSparkDateTimeUtc}
            onScrubChange={setScrub}
          />
          <div className="cp-trend-stats num">
            <div className="cp-stat-item">
              <span className="cp-stat-label">7d Change</span>
              <span className="cp-stat-value">
                {summary.deltaPct !== null
                  ? `${summary.deltaPct >= 0 ? '+' : ''}${summary.deltaPct.toFixed(1)}%`
                  : '—'}
              </span>
            </div>
            <div className="cp-stat-item">
              <span className="cp-stat-label">7d High</span>
              <span className="cp-stat-value">{formatMoney(summary.high.valueUsd)}</span>
            </div>
            <div className="cp-stat-item">
              <span className="cp-stat-label">7d Low</span>
              <span className="cp-stat-value">{formatMoney(summary.low.valueUsd)}</span>
            </div>
            <div className="cp-stat-item">
              <span className="cp-stat-label">Max Drawdown</span>
              <span className="cp-stat-value">-{summary.maxDrawdownPct.toFixed(1)}%</span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function HoldingsTableSection({ block }: { block: ResolvedHoldingsTableBlock }) {
  const [showAllTokens, setShowAllTokens] = useState(false);
  const [showAllPositions, setShowAllPositions] = useState(false);

  const visibleTokens =
    showAllTokens || block.tokens.length <= PREVIEW_ROWS + 1
      ? block.tokens
      : block.tokens.slice(0, PREVIEW_ROWS);
  const visiblePositions =
    showAllPositions || block.positions.length <= PREVIEW_ROWS + 1
      ? block.positions
      : block.positions.slice(0, PREVIEW_ROWS);

  const hasTokens = visibleTokens.length > 0;
  const hasPositions = visiblePositions.length > 0;

  return (
    <section className="cp-section" aria-label={block.title ?? 'Holdings'}>
      <div className="cp-section-head">
        <h2 className="cp-section-title">{block.title ?? 'Holdings'}</h2>
        <span className="cp-section-meta">
          {block.chainDisplayName ? `Filtered to ${block.chainDisplayName} · ` : ''}
          {block.totalMatchedCount} matched
        </span>
      </div>

      {!hasTokens && !hasPositions && (
        <p className="cp-empty">No matching tokens or DeFi positions for this filter.</p>
      )}

      {hasTokens && (
        <div>
          {hasPositions && <h3 className="cp-subhead">Tokens</h3>}
          <div className="cp-table-wrap">
            <table className="cp-table num">
              <thead>
                <tr>
                  <th>Token</th>
                  <th className="cp-hide-compact">Amount</th>
                  <th className="cp-hide-compact">Price</th>
                  <th>Value</th>
                  <th>Share</th>
                </tr>
              </thead>
              <tbody>
                {visibleTokens.map((t) => (
                  <tr key={t.key}>
                    <td>
                      <span className="asset">
                        <Logo src={t.logoUrl} label={t.symbol} />
                        <span className="text">
                          <span className="strong">{t.symbol}</span>
                          <span className="sub">
                            {t.chains.length === 1
                              ? (block.chainNames[t.chains[0]] ?? t.chains[0])
                              : `${t.chains.length} chains`}
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className="cp-hide-compact">
                      <Amount value={t.amount} />
                    </td>
                    <td className="cp-hide-compact">
                      <Price value={t.priceUsd} />
                    </td>
                    <td>
                      <Money value={t.valueUsd} />
                    </td>
                    <td className="quiet">{t.sharePct.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {block.tokens.length > PREVIEW_ROWS + 1 && (
            <button
              type="button"
              className="quiet-btn"
              onClick={() => setShowAllTokens((v) => !v)}
            >
              {showAllTokens ? 'Show fewer tokens' : `Show all ${block.tokens.length} tokens`}
            </button>
          )}
        </div>
      )}

      {hasPositions && (
        <div>
          {hasTokens && <h3 className="cp-subhead">DeFi Positions</h3>}
          <div className="cp-table-wrap">
            <table className="cp-table num">
              <thead>
                <tr>
                  <th>Protocol</th>
                  <th className="cp-hide-compact">Assets</th>
                  <th className="cp-hide-compact">Debt</th>
                  <th>Net Value</th>
                  <th>Share</th>
                </tr>
              </thead>
              <tbody>
                {visiblePositions.map((p) => (
                  <tr key={p.key}>
                    <td>
                      <span className="asset">
                        <Logo src={p.protocolLogoUrl} label={p.protocol} />
                        <span className="text">
                          <span className="strong">{p.protocol}</span>
                          <span className="sub">
                            {p.kind} · {block.chainNames[p.chain] ?? p.chain}
                            {p.health !== null && (
                              <span
                                className={`health${p.health < 1.1 ? ' critical' : p.health < 1.5 ? ' low' : ''}`}
                              >
                                {' '}
                                · HF {p.health.toFixed(2)}
                              </span>
                            )}
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className="cp-hide-compact quiet">{p.assets.join(', ') || '—'}</td>
                    <td className="cp-hide-compact">
                      {p.debtUsd > 0 ? <Money value={p.debtUsd} /> : '—'}
                    </td>
                    <td>
                      <Money value={p.netUsd} />
                    </td>
                    <td className="quiet">{p.sharePct.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {block.positions.length > PREVIEW_ROWS + 1 && (
            <button
              type="button"
              className="quiet-btn"
              onClick={() => setShowAllPositions((v) => !v)}
            >
              {showAllPositions
                ? 'Show fewer positions'
                : `Show all ${block.positions.length} positions`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function DefiRiskSection({ block }: { block: ResolvedDefiRiskBlock }) {
  return (
    <section className="cp-section" aria-label={block.title ?? 'DeFi & Concentration Risk'}>
      <div className="cp-section-head">
        <h2 className="cp-section-title">{block.title ?? 'DeFi & Concentration Risk'}</h2>
        <span className="cp-section-meta num">
          Debt {formatMoney(block.totalDebtUsd)}
          {block.criticalCount > 0 ? ` · ${block.criticalCount} critical` : ''}
          {block.lowHealthCount > 0 ? ` · ${block.lowHealthCount} low HF` : ''}
        </span>
      </div>

      <div className="cp-kpi-grid">
        <div className="cp-kpi-cell">
          <span className="cp-kpi-label">Total Debt</span>
          <span className="cp-kpi-value num">{formatMoney(block.totalDebtUsd)}</span>
        </div>
        <div className="cp-kpi-cell">
          <span className="cp-kpi-label">Top Holding</span>
          <span className="cp-kpi-value num">
            {block.largestHolding ? `${block.largestHolding.sharePct.toFixed(1)}%` : '—'}
          </span>
          {block.largestHolding && (
            <span className="cp-kpi-sub">{block.largestHolding.name}</span>
          )}
        </div>
        <div className="cp-kpi-cell">
          <span className="cp-kpi-label">Top Chain</span>
          <span className="cp-kpi-value num">
            {block.largestChain ? `${block.largestChain.sharePct.toFixed(1)}%` : '—'}
          </span>
          {block.largestChain && <span className="cp-kpi-sub">{block.largestChain.name}</span>}
        </div>
      </div>

      {block.debtPositions.length > 0 ? (
        <div className="cp-risk-list num">
          {block.debtPositions.map((pos) => (
            <div key={pos.key} className="cp-risk-row">
              <div>
                <div className="strong">
                  {pos.protocol} · {pos.kind}
                </div>
                <div className="sub">
                  {pos.chainName}
                  {pos.borrowed.length > 0
                    ? ` · Borrowed ${pos.borrowed.map((b) => b.symbol).join(', ')}`
                    : ''}
                </div>
              </div>
              <div>
                <div className="cp-stat-label">Debt</div>
                <div className="strong">{formatMoney(pos.debtUsd)}</div>
              </div>
              <div className="cp-hide-compact">
                <div className="cp-stat-label">Buffer</div>
                <div>
                  {pos.liquidationBufferPct !== null
                    ? `${pos.liquidationBufferPct.toFixed(1)}%`
                    : '—'}
                </div>
              </div>
              <div>
                <div className="cp-stat-label">Health</div>
                <div className={`strong health${pos.severity ? ` ${pos.severity}` : ''}`}>
                  {pos.health !== null ? pos.health.toFixed(2) : '—'}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        block.showHealthySummary && (
          <div className="cp-risk-healthy">
            No active borrowed DeFi positions detected in this scope.
          </div>
        )
      )}
    </section>
  );
}

function WalletCompareSection({ block }: { block: ResolvedWalletCompareBlock }) {
  const { first, second, verdict } = block;
  const sideClass = (v: -1 | 0 | 1, side: 1 | -1) =>
    v === -side ? 'behind' : v === side ? 'ahead' : '';

  return (
    <section className="cp-section" aria-label={block.title ?? 'Wallet comparison'}>
      <div className="cp-section-head">
        <h2 className="cp-section-title">
          {block.title ?? `${first.label} vs ${second.label}`}
        </h2>
        <span className="cp-section-meta">
          {block.sharedChains.length} shared chains · {block.sharedTokens.length} shared tokens
        </span>
      </div>

      <div className="cp-compare-grid num">
        {[
          { data: first, pos: 1 as const },
          { data: second, pos: -1 as const },
        ].map(({ data: side, pos }) => (
          <div key={side.id} className="cp-compare-card">
            <Link href={`/${side.path}`} className="cp-compare-name">
              {side.label}
            </Link>
            <div className={`cp-compare-val ${sideClass(verdict.value, pos)}`}>
              {formatMoney(side.totalUsd)}
            </div>
            <div className="cp-compare-meta">
              <span className={sideClass(verdict.chains, pos)}>
                {countChains(side.chainCount)}
              </span>
              {side.age && <span className={sideClass(verdict.age, pos)}>{side.age}</span>}
              <span>Debt {formatMoney(side.debtUsd)}</span>
            </div>
            {side.topTokens.length > 0 && (
              <div className="cp-chips">
                {side.topTokens.slice(0, 4).map((t) => (
                  <span key={t.symbol} className="cp-chip">
                    {t.symbol} · {formatMoney(t.valueUsd)}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {block.sharedTokens.length > 0 && (
        <div className="cp-table-wrap">
          <table className="cp-table num">
            <thead>
              <tr>
                <th>Shared Asset</th>
                <th>{first.label}</th>
                <th>{second.label}</th>
              </tr>
            </thead>
            <tbody>
              {block.sharedTokens.map((row) => (
                <tr key={row.symbol}>
                  <td className="strong">{row.symbol}</td>
                  <td>{formatMoney(row.firstValueUsd)}</td>
                  <td>{formatMoney(row.secondValueUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function NarrativeSection({ block }: { block: ResolvedNarrativeBlock }) {
  return (
    <section className="cp-section" aria-label={block.title ?? 'Notes'}>
      {block.title && (
        <div className="cp-section-head">
          <h2 className="cp-section-title">{block.title}</h2>
        </div>
      )}
      <div className={block.tone === 'callout' ? 'cp-narrative-callout' : 'cp-narrative'}>
        <SafeMarkdown content={block.markdown} />
      </div>
    </section>
  );
}

function BlockRenderer({
  block,
  palette,
}: {
  block: ResolvedPageBlock;
  palette: PagePalette;
}) {
  switch (block.type) {
    case 'kpi-strip':
      return <KpiStripSection block={block} />;
    case 'chain-strata':
      return <ChainStrataSection block={block} palette={palette} />;
    case 'trend-chart':
      return <TrendChartSection block={block} />;
    case 'holdings-table':
      return <HoldingsTableSection block={block} />;
    case 'defi-risk':
      return <DefiRiskSection block={block} />;
    case 'wallet-compare':
      return <WalletCompareSection block={block} />;
    case 'narrative':
      return <NarrativeSection block={block} />;
  }
}

export function CustomPageView({
  slug,
  spec,
  data,
}: {
  slug: string;
  spec: PageSpecV1;
  data: ResolvedPortfolioPageData;
}) {
  const { masthead } = data;
  const palette = spec.theme.palette;
  const isMono = palette === 'mono';
  const [shareOpen, setShareOpen] = useState(false);
  const [shareCard, setShareCard] = useState<CardStyle>(
    isStandardCardStyle(palette) ? palette : DEFAULT_CARD,
  );
  const shareButtonRef = useRef<HTMLButtonElement>(null);

  const closeShare = useCallback(() => {
    setShareOpen(false);
    shareButtonRef.current?.focus();
  }, []);

  const validHeroCurve = masthead.curvePoints.filter(
    (p): p is { time: string; value: number } => p.value !== null && Number.isFinite(p.value),
  );

  const shareOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const shareUrl = `${shareOrigin}/p/${slug}`;
  const sharePost = `https://x.com/intent/post?${new URLSearchParams({
    text: `${masthead.title} · ${formatMoney(masthead.totalUsd)} on Open Portfolio`,
    url: shareUrl,
  })}`;
  const imageFor = (style: CardStyle) => `/p/${slug}/card?card=${isMono ? 'mono' : style}`;

  return (
    <div className="cp-page">
      <style>{scopedPageStyleCss(palette, spec.theme.colorMode, ':root')}</style>

      <header className="top">
        <Brand compact />
        <span className="cp-top-stamp" suppressHydrationWarning>
          As of{' '}
          <time dateTime={new Date(masthead.generatedAt).toISOString()}>
            {formatStamp(masthead.generatedAt)}
          </time>
        </span>
        <div className="tools">
          <ThemeToggle />
          <button
            ref={shareButtonRef}
            type="button"
            className="primary"
            aria-haspopup="dialog"
            onClick={() => setShareOpen(true)}
          >
            Share
          </button>
        </div>
      </header>

      <div className="stage">
        <section
          className={`cp-lead${masthead.mode === 'minimal' ? ' cp-lead-minimal' : ''}`}
        >
          <div className="cp-wallets" aria-label="Included wallets">
            {masthead.wallets.map((w, idx) => (
              <Link
                key={w.id}
                href={`/${w.path}`}
                className={`cp-wallet-pill${idx === 0 ? ' cp-wallet-pill-primary' : ''}`}
              >
                <span>{w.displayLabel}</span>
                {w.displayLabel !== shortAddress(w.address) && (
                  <span className="cp-wallet-pill-addr">{shortAddress(w.address)}</span>
                )}
              </Link>
            ))}
          </div>

          <h1 className="cp-title">{masthead.title}</h1>
          {masthead.subtitle && <p className="cp-subtitle">{masthead.subtitle}</p>}

          {masthead.mode === 'value' && (
            <>
              <div className="cp-hero-figure num">
                <Money value={masthead.totalUsd} />
              </div>
              <p className="cp-hero-note" suppressHydrationWarning>
                Tokens and positions
                {masthead.debtUsd > 0 ? `, net of ${formatMoney(masthead.debtUsd)} debt,` : ''}{' '}
                across {countChains(masthead.chainCount)}. As of{' '}
                <time dateTime={new Date(masthead.generatedAt).toISOString()}>
                  {formatStamp(masthead.generatedAt)}
                </time>
                .
              </p>
              {masthead.showCurve && validHeroCurve.length >= 2 && (
                <div className="cp-hero-curve">
                  <EditorialSparkline
                    points={validHeroCurve}
                    formatAxisValue={(v) => formatRankMoney(v)}
                    formatAxisLabel={formatSparkDayUtc}
                    formatScrubLabel={formatSparkDateTimeUtc}
                  />
                </div>
              )}
            </>
          )}

          {masthead.mode === 'story' && (
            <>
              <div className="cp-hero-figure num">
                {masthead.story ? masthead.story.age : <Money value={masthead.totalUsd} />}
              </div>
              <p className="cp-hero-note" suppressHydrationWarning>
                {masthead.story
                  ? `On-chain since ${formatDay(masthead.story.since)} across ${countChains(masthead.story.chains)}.`
                  : `Across ${countChains(masthead.chainCount)}.`}{' '}
                As of{' '}
                <time dateTime={new Date(masthead.generatedAt).toISOString()}>
                  {formatStamp(masthead.generatedAt)}
                </time>
                .
              </p>
            </>
          )}

          {masthead.mode === 'compare' && masthead.compare && (
            <div className="cp-hero-compare num">
              {[
                { side: masthead.compare.first, pos: 1 as const },
                { side: masthead.compare.second, pos: -1 as const },
              ].map(({ side, pos }) => {
                const verdict = masthead.compare!.verdict;
                const valClass =
                  verdict.value === -pos ? 'behind' : verdict.value === pos ? 'ahead' : '';
                return (
                  <div key={side.id} className="cp-hero-compare-side">
                    <span className="cp-hero-compare-label">{side.displayLabel}</span>
                    <span className={`cp-hero-compare-value ${valClass}`}>
                      <Money value={side.totalUsd} />
                    </span>
                    <span className="cp-hero-compare-meta">
                      {countChains(side.chainCount)}
                      {side.age ? ` · ${side.age}` : ''}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {masthead.mode === 'minimal' && (
            <p className="cp-hero-note num" suppressHydrationWarning>
              Net worth {formatMoney(masthead.totalUsd)}
              {masthead.debtUsd > 0 ? ` · Debt ${formatMoney(masthead.debtUsd)}` : ''} ·{' '}
              {countChains(masthead.chainCount)} · As of{' '}
              <time dateTime={new Date(masthead.generatedAt).toISOString()}>
                {formatStamp(masthead.generatedAt)}
              </time>
              .
            </p>
          )}

          {masthead.failedChains.length > 0 && (
            <p className="cp-warning">
              {masthead.failedChains.join(', ')} could not be read, so totals leave those chains
              out. Try again in a minute.
            </p>
          )}
        </section>
      </div>

      <main className="cp-body">
        {data.blocks.map((block) => (
          <BlockRenderer key={block.id} block={block} palette={palette} />
        ))}
      </main>

      <footer className="cp-footer">
        <p>
          Values are estimates from public on-chain data, not financial advice.{' '}
          <Link href="/" className="cp-footer-cta">
            Explore any wallet on Open Portfolio →
          </Link>
        </p>
        <p>
          <Credits />
        </p>
      </footer>

      {shareOpen && (
        <ShareFrame
          title="Share this portfolio brief"
          card={shareCard}
          onCardChange={setShareCard}
          imageFor={imageFor}
          preloadKey={slug}
          url={shareUrl}
          post={sharePost}
          fileName={`open-portfolio-${slug}.png`}
          alt={`${masthead.title} on Open Portfolio`}
          onClose={closeShare}
          hidePicker={isMono}
        />
      )}
    </div>
  );
}
