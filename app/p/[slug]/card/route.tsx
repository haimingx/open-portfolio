import { COMPARE_PILE, CompareCard, TREND_GAP, type CompareSide } from '@/components/compare-card';
import { CARD_SIZE, FallbackCard, ShareCard } from '@/components/share-card';
import { cardImage } from '@/lib/card-image';
import { cardLogos } from '@/lib/card-logos';
import { compareWallets } from '@/lib/compare';
import { CARD_CURVE, CARD_CURVE_BUDGET_MS, curveImage } from '@/lib/curve';
import { getPortfolio } from '@/lib/fetch-portfolio';
import { getHistory } from '@/lib/history';
import { cardData } from '@/lib/portfolio';
import { sanitizeSymbol, sanitizeUntrustedLabel } from '@/lib/portfolio-agent/tools/server/shared';
import { combineHistorySeries, combinePortfolioData } from '@/lib/portfolio-pages/aggregate';
import { loadPublicPageBySlug } from '@/lib/portfolio-pages/public-loader';
import type { PageSpecV1, PageWallet } from '@/lib/portfolio-pages/spec';
import { isPagePalette } from '@/lib/portfolio-pages/theme';
import { cardBrand } from '@/lib/site';
import { storyData } from '@/lib/story';
import type { ChainMeta, HistoryPoint, Portfolio } from '@/lib/types';

// The trend may arrive late; the image is generated once and cached, so the wait is paid once per card.
export const maxDuration = 60;

interface CardRouteContext {
  params: Promise<{ slug: string }>;
}

function sanitizeCardPortfolio(portfolio: Portfolio, wallet: PageWallet): Portfolio {
  const safeName =
    sanitizeUntrustedLabel(wallet.label ?? wallet.ensName ?? portfolio.name, 80) || null;
  return {
    ...portfolio,
    name: safeName,
    chains: portfolio.chains.map((c) => ({
      ...c,
      name: sanitizeUntrustedLabel(c.name, 40) || c.id,
    })),
    tokens: portfolio.tokens.map((t) => ({
      ...t,
      symbol: sanitizeSymbol(t.symbol),
    })),
    positions: portfolio.positions.map((p) => ({
      ...p,
      protocol: sanitizeUntrustedLabel(p.protocol, 48) || 'Protocol',
      kind: sanitizeUntrustedLabel(p.kind, 48) || 'Position',
    })),
    failedChains: portfolio.failedChains.map((f) => ({
      ...f,
      name: sanitizeUntrustedLabel(f.name, 40) || f.id,
    })),
  };
}

async function historyWithinBudget(portfolio: Portfolio): Promise<HistoryPoint[] | null> {
  if (portfolio.chains.length === 0) return null;
  const chains: ChainMeta[] = portfolio.chains.map((c) => ({
    id: c.id,
    name: c.name,
    chainId: 0,
    logoUrl: c.logoUrl,
    nativeSymbol: '',
    firstSeen: c.firstSeen,
  }));

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), CARD_CURVE_BUDGET_MS);
  });
  try {
    const points = await Promise.race([
      getHistory(portfolio.address, chains).catch(() => null),
      timeout,
    ]);
    return points && points.length >= 2 ? points : null;
  } finally {
    clearTimeout(timer);
  }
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
  const walletLabel = sanitizeUntrustedLabel(wallet.label ?? wallet.ensName ?? primary.name, 80);
  if (!title) return walletLabel || null;
  return title;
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
    const uniqueAddresses = [...new Set(page.spec.wallets.map((w) => w.address.toLowerCase()))];
    const rawEntries = await Promise.all(
      uniqueAddresses.map(async (addr) => [addr, await getPortfolio(addr)] as const),
    );
    const rawByAddr = new Map<string, Portfolio>(rawEntries);
    const portfolios = page.spec.wallets.map((w) =>
      sanitizeCardPortfolio(rawByAddr.get(w.address.toLowerCase())!, w),
    );

    // 2-wallet comparison pages reuse the exact host <CompareCard /> (mirrored halves, converging curves, zero cramming).
    if (page.spec.hero.mode === 'compare' && portfolios.length >= 2) {
      const [pA, pB] = portfolios;
      const dataA = cardData(pA, null);
      const dataB = cardData(pB, null);
      const [logosA, logosB, pointsA, pointsB] = await Promise.all([
        cardLogos([...dataA.layers, ...dataA.pile.slice(0, COMPARE_PILE)]),
        cardLogos([...dataB.layers, ...dataB.pile.slice(0, COMPARE_PILE)]),
        page.spec.hero.showCurve ? historyWithinBudget(pA) : Promise.resolve(null),
        page.spec.hero.showCurve ? historyWithinBudget(pB) : Promise.resolve(null),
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
      // Single-wallet and combined multi-wallet pages reuse the exact host <ShareCard /> directly.
      const usePrimary = page.spec.hero.scope === 'primary' || portfolios.length === 1;
      const targetPortfolios = usePrimary ? [portfolios[0]] : portfolios;
      const merged = combinePortfolioData(targetPortfolios);
      const cardPortfolio: Portfolio = {
        ...merged,
        name: pickSingleCardLabel(page.spec, portfolios[0]),
      };
      const story = page.spec.hero.mode === 'story' ? storyData(cardPortfolio) : null;
      const data = cardData(cardPortfolio, null);

      const [logos, seriesList] = await Promise.all([
        cardLogos(
          story
            ? story.eras.flatMap((era) => era.chains)
            : [...data.layers, ...data.pile, ...(data.scope ? [data.scope] : [])],
        ),
        page.spec.hero.showCurve
          ? Promise.all(targetPortfolios.map((p) => historyWithinBudget(p)))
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
  } catch (error) {
    console.error(`open-portfolio: custom page card for /p/${page.slug} fell back`, error);
  }

  return cardImage(element, search, maxAge);
}
