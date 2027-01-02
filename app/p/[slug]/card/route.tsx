import { CustomPageCard } from '@/components/custom-page-card';
import { CARD_SIZE, FallbackCard } from '@/components/share-card';
import { cardImage } from '@/lib/card-image';
import { cardLogos } from '@/lib/card-logos';
import { CARD_CURVE, CARD_CURVE_BUDGET_MS, curveImage } from '@/lib/curve';
import { loadPublicPageBySlug } from '@/lib/portfolio-pages/public-loader';
import { resolvePortfolioPageData } from '@/lib/portfolio-pages/resolve';
import { isPagePalette } from '@/lib/portfolio-pages/theme';
import { cardBrand } from '@/lib/site';

// The trend may arrive late; the image is generated once and cached, so the wait is paid once per card.
export const maxDuration = 60;

interface CardRouteContext {
  params: Promise<{ slug: string }>;
}

export async function GET(request: Request, context: CardRouteContext): Promise<Response> {
  const { slug } = await context.params;
  const page = await loadPublicPageBySlug(slug);
  if (!page) {
    return new Response('Not found', { status: 404 });
  }

  const search = new URL(request.url).searchParams;
  const requestedCard = search.get('card');
  const palette = isPagePalette(requestedCard) ? requestedCard : page.spec.theme.palette;
  const brand = cardBrand();

  let element = <FallbackCard brand={brand} />;
  let maxAge = 10;

  try {
    const data = await resolvePortfolioPageData(page.spec, {
      historyBudgetMs: CARD_CURVE_BUDGET_MS,
    });
    const curvePoints = data.masthead.showCurve ? data.masthead.curvePoints : [];
    const curve =
      curvePoints.length >= 2
        ? curveImage(curvePoints, { width: CARD_SIZE.width, height: 300, ...CARD_CURVE })
        : null;

    const logoItems =
      data.masthead.mode === 'story' && data.masthead.story
        ? data.masthead.story.eras.flatMap((era) => era.chains)
        : [
            ...data.masthead.heroLayers,
            ...(data.masthead.heroOthers?.chains.slice(0, 12) ?? []),
          ];
    const logos = await cardLogos(logoItems);

    element = (
      <CustomPageCard
        data={data}
        palette={palette}
        logos={logos}
        brand={brand}
        curve={curve}
      />
    );
    maxAge = 60;
  } catch (error) {
    console.error(`open-portfolio: custom page card for /p/${page.slug} fell back`, error);
  }

  return cardImage(element, search, maxAge);
}
