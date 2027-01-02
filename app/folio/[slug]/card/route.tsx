import { COMPARE_PILE, CompareCard, TREND_GAP, type CompareSide } from '@/components/compare-card';
import { CARD_SIZE, FallbackCard, ShareCard } from '@/components/share-card';
import { CARD_DESIGNS, cardRamp } from '@/lib/card';
import { cardImage } from '@/lib/card-image';
import { cardLogos } from '@/lib/card-logos';
import { compareWallets } from '@/lib/compare';
import { CARD_CURVE, CARD_CURVE_BUDGET_MS, curveImage } from '@/lib/curve';
import { getPortfolio } from '@/lib/fetch-portfolio';
import { formatPrice, formatStamp } from '@/lib/format';
import { getHistory } from '@/lib/history';
import { cardData } from '@/lib/portfolio';
import { combineHistorySeries, combinePortfolioData } from '@/lib/portfolio-pages/aggregate';
import { loadPublicPageBySlug } from '@/lib/portfolio-pages/public-loader';
import { resolveLensForSpec, resolvePortfolioPageData } from '@/lib/portfolio-pages/resolve';
import {
  fetchHistoryWithBudget,
  fetchSanitizedPortfolios,
} from '@/lib/portfolio-pages/resolve-wallets';
import type {
  ResolvedMarketBenchmarkItem,
  ResolvedPortfolioPageData,
} from '@/lib/portfolio-pages/resolved-types';
import type { PageSpecV1 } from '@/lib/portfolio-pages/spec';
import { isPagePalette } from '@/lib/portfolio-pages/theme';
import { distinctWalletBadgeName } from '@/lib/portfolio-pages/wallet-identity';
import { sanitizeUntrustedLabel } from '@/lib/sanitize';
import { cardBrand } from '@/lib/site';
import { storyData } from '@/lib/story';
import type { HistoryPoint, Portfolio } from '@/lib/types';
import type { CardStyle } from '@/lib/view-state';

// The trend may arrive late; the image is generated once and cached, so the wait is paid once per card.
export const maxDuration = 60;

const DECOR_STRATA = [6, 10, 16, 26, 42];

interface CardRouteContext {
  params: Promise<{ slug: string }>;
}

async function cardHistoryWithinBudget(portfolio: Portfolio): Promise<HistoryPoint[] | null> {
  const points = await fetchHistoryWithBudget(
    portfolio.address,
    portfolio,
    getHistory,
    CARD_CURVE_BUDGET_MS,
  );
  return points.length >= 2 ? points : null;
}

function compareTrend(points: HistoryPoint[] | null, mirror: boolean): string | null {
  return points
    ? curveImage(points, {
        width: CARD_SIZE.width / 2 - TREND_GAP,
        height: 246,
        mirror,
        fade: mirror ? 'left' : 'right',
        ...CARD_CURVE,
      })
    : null;
}

function pickSingleCardLabel(spec: PageSpecV1, primary: Portfolio): string | null {
  const title = sanitizeUntrustedLabel(spec.title, 80);
  if (spec.wallets.length > 1) {
    return title || `${spec.wallets.length} Wallets`;
  }
  const wallet = spec.wallets[0];
  return distinctWalletBadgeName(
    primary.address,
    title,
    sanitizeUntrustedLabel(wallet.label, 80),
    sanitizeUntrustedLabel(wallet.ensName ?? primary.name, 80),
  );
}

function MarketOrTemplateCard({
  spec,
  data,
  style,
  brand,
}: {
  spec: PageSpecV1;
  data: ResolvedPortfolioPageData;
  style: CardStyle;
  brand: string;
}) {
  const d = CARD_DESIGNS[style];
  const ramp = cardRamp(style, DECOR_STRATA.length);
  const { masthead } = data;
  const isMarket = masthead.displayMode === 'market';
  const primary = masthead.primaryToken;

  const benchItems: ResolvedMarketBenchmarkItem[] = [];
  for (const b of data.blocks) {
    if (b.type === 'market-benchmark') {
      for (const item of b.items) {
        if (benchItems.length < 4) benchItems.push(item);
      }
    }
  }

  const badgeLabel = isMarket ? 'Market Folio' : 'Reusable Template';
  const deltaPct = primary?.change24hPct ?? null;
  const deltaColor =
    deltaPct === null
      ? d.muted
      : deltaPct > 0
        ? '#0B7D49'
        : deltaPct < 0
          ? '#C53030'
          : d.muted;
  const deltaStr =
    deltaPct !== null
      ? `${deltaPct >= 0 ? '+' : '−'}${Math.abs(deltaPct).toFixed(2)}% 24h`
      : null;

  return (
    <div
      style={{
        ...CARD_SIZE,
        display: 'flex',
        flexDirection: 'row',
        background: d.bg,
        color: d.ink,
        fontFamily: 'Libre Franklin',
      }}
    >
      <div
        style={{
          width: 820,
          flex: 'none',
          padding: '48px 54px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          background: d.head ?? d.side ?? d.bg,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: '5px 14px',
              borderRadius: 4,
              background: d.restBg,
              color: d.restInk,
              fontSize: 22,
              fontWeight: 500,
            }}
          >
            {badgeLabel}
          </div>
          <div style={{ fontSize: 24, color: d.muted }}>{brand}</div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div
            style={{
              fontSize: 52,
              lineHeight: 1.08,
              fontWeight: 500,
              letterSpacing: -1.6,
              color: d.ink,
            }}
          >
            {spec.title}
          </div>

          {isMarket && primary && primary.priceUsd !== null ? (
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 18 }}>
              <div
                style={{
                  fontSize: 64,
                  lineHeight: 1,
                  fontWeight: 500,
                  letterSpacing: -2.2,
                  color: d.ink,
                }}
              >
                {formatPrice(primary.priceUsd)}
              </div>
              {deltaStr && (
                <div style={{ fontSize: 28, fontWeight: 500, color: deltaColor }}>{deltaStr}</div>
              )}
            </div>
          ) : isMarket && benchItems.length > 0 ? (
            <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap' }}>
              {benchItems.map((item) => (
                <div key={item.symbol} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ fontSize: 20, color: d.muted }}>{item.symbol}</div>
                  <div style={{ fontSize: 30, fontWeight: 500, color: d.ink }}>
                    {item.priceUsd !== null ? formatPrice(item.priceUsd) : '—'}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: 26, lineHeight: 1.4, color: d.muted }}>
              {spec.subtitle ||
                `${spec.blocks.length} live blocks ready — enter any public address or ENS name.`}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <div style={{ fontSize: 22, color: d.muted }}>
            {isMarket
              ? `Live quotes · ${masthead.marketSymbols.slice(0, 4).join(' · ') || 'Market'}`
              : `${spec.blocks.length} live blocks · Enter any 0x or ENS`}
          </div>
          <div style={{ fontSize: 22, color: d.muted }}>{formatStamp(masthead.generatedAt)}</div>
        </div>
      </div>

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
        {DECOR_STRATA.map((share, idx) => (
          <div key={share} style={{ flex: `${share} 1 0`, background: ramp[idx] }} />
        ))}
      </div>
    </div>
  );
}

export async function GET(request: Request, context: CardRouteContext): Promise<Response> {
  const { slug } = await context.params;
  const page = await loadPublicPageBySlug(slug);
  if (!page) {
    return new Response('Not found', { status: 404 });
  }

  const search = new URL(request.url).searchParams;
  const requestedCard = search.get('card');
  const style = isPagePalette(requestedCard) ? requestedCard : page.spec.theme.palette;
  const brand = cardBrand();

  let element = <FallbackCard brand={brand} />;
  let maxAge = 10;

  try {
    const lens = await resolveLensForSpec(page.spec, search);
    const effectiveSpec = lens.effectiveSpec;

    // Mode A (pure market) or Mode C (reusable template): zero wallet RPCs, tailored 1200x630 Strata OG card.
    if (effectiveSpec.wallets.length === 0) {
      const data = await resolvePortfolioPageData(page.spec, { lens });
      element = (
        <MarketOrTemplateCard
          spec={effectiveSpec}
          data={data}
          style={style}
          brand={brand}
        />
      );
      maxAge = 60;
    } else {
      const { portfolios } = await fetchSanitizedPortfolios(effectiveSpec.wallets, getPortfolio, {
        preferDistinctLabel: true,
      });

      // 2-wallet comparison folios reuse the exact host <CompareCard /> (mirrored halves, converging curves, zero cramming).
      if (effectiveSpec.hero.mode === 'compare' && portfolios.length >= 2) {
        const [pA, pB] = portfolios;
        const dataA = cardData(pA, null);
        const dataB = cardData(pB, null);
        const [logosA, logosB, pointsA, pointsB] = await Promise.all([
          cardLogos([...dataA.layers, ...dataA.pile.slice(0, COMPARE_PILE)]),
          cardLogos([...dataB.layers, ...dataB.pile.slice(0, COMPARE_PILE)]),
          effectiveSpec.hero.showCurve ? cardHistoryWithinBudget(pA) : Promise.resolve(null),
          effectiveSpec.hero.showCurve ? cardHistoryWithinBudget(pB) : Promise.resolve(null),
        ]);

        const sideA: CompareSide = {
          portfolio: pA,
          data: dataA,
          story: storyData(pA),
          logos: logosA,
        };
        const sideB: CompareSide = {
          portfolio: pB,
          data: dataB,
          story: storyData(pB),
          logos: logosB,
        };

        const curveA = compareTrend(pointsA, false);
        const curveB = compareTrend(pointsB, true);
        const curves: [string | null, string | null] =
          curveA && curveB ? [curveA, curveB] : [null, null];

        element = (
          <CompareCard
            first={sideA}
            second={sideB}
            comparison={compareWallets(pA, pB)}
            style={style}
            brand={brand}
            curves={curves}
          />
        );
        maxAge = 60;
      } else {
        // Single-wallet and combined multi-wallet folios reuse the exact host <ShareCard /> directly.
        const usePrimary = effectiveSpec.hero.scope === 'primary' || portfolios.length === 1;
        const targetPortfolios = usePrimary ? [portfolios[0]] : portfolios;
        const merged = combinePortfolioData(targetPortfolios);
        const cardPortfolio: Portfolio = {
          ...merged,
          name: pickSingleCardLabel(effectiveSpec, portfolios[0]),
        };
        const story = effectiveSpec.hero.mode === 'story' ? storyData(cardPortfolio) : null;
        const data = cardData(cardPortfolio, null);

        const [logos, seriesList] = await Promise.all([
          cardLogos(
            story
              ? story.eras.flatMap((era) => era.chains)
              : [...data.layers, ...data.pile, ...(data.scope ? [data.scope] : [])],
          ),
          effectiveSpec.hero.showCurve
            ? Promise.all(targetPortfolios.map((p) => cardHistoryWithinBudget(p)))
            : Promise.resolve([]),
        ]);

        const validSeries = seriesList.filter((s): s is HistoryPoint[] => s !== null);
        const curvePoints =
          validSeries.length === targetPortfolios.length && validSeries.length > 0
            ? combineHistorySeries(validSeries)
            : [];
        const curve =
          curvePoints.length >= 2
            ? curveImage(curvePoints, { width: CARD_SIZE.width, height: 300, ...CARD_CURVE })
            : null;

        const identityMeta =
          !usePrimary && portfolios.length > 1 ? `${portfolios.length} wallets` : undefined;

        element = (
          <ShareCard
            portfolio={cardPortfolio}
            data={data}
            story={story}
            style={style}
            logos={logos}
            brand={brand}
            curve={curve}
            identityMeta={identityMeta}
          />
        );
        maxAge = 60;
      }
    }
  } catch (error) {
    console.error(`open-portfolio: folio card for /folio/${page.slug} fell back`, error);
  }

  return cardImage(element, search, maxAge);
}
