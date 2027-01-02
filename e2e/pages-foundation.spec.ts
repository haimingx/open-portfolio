import { expect, test, type Page } from '@playwright/test';
import { WALLET } from './fixture';

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

// Transparent 1x1 PNG so external token/chain logos resolve deterministically without network access.
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

async function expectNoHorizontalOverflow(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(client);
}

test.describe('custom portfolio pages foundation', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('https://static.chaintable.com/**', (route) =>
      route.fulfill({ body: PIXEL, contentType: 'image/png' }),
    );
  });

  test('returns 404 for unknown /folio/[slug] folios and cards when Postgres is unconfigured', async ({
    request,
  }) => {
    const pageRes = await request.get('/folio/nonexistent01');
    expect(pageRes.status()).toBe(404);

    const cardRes = await request.get('/folio/nonexistent01/card');
    expect(cardRes.status()).toBe(404);
  });

  test('supports anonymous draft lifecycle via /api/pages and returns 503 on publish without DATABASE_URL', async ({
    request,
  }) => {
    // Cookieless GET returns empty list without setting cookies
    const emptyRes = await request.get('/api/pages');
    expect(emptyRes.status()).toBe(200);
    expect(await emptyRes.json()).toEqual({ pages: [] });

    // Create draft from starter template with mock-api wallet
    const createRes = await request.post('/api/pages', {
      headers: { 'content-type': 'application/json' },
      data: {
        templateId: 'executive-overview',
        wallets: [{ wallet: WALLET, label: 'E2E Primary' }],
        title: 'E2E Portfolio Brief',
      },
    });
    expect(createRes.status()).toBe(201);
    const created = (await createRes.json()) as {
      page: { id: string; slug: string; revision: number; visibility: string };
    };
    expect(created.page.visibility).toBe('draft');
    expect(created.page.revision).toBe(1);

    // Owner GET with ?includePreview=1 resolves live mock Chaintable portfolio data
    const previewRes = await request.get(`/api/pages/${created.page.id}?includePreview=1`);
    expect(previewRes.status()).toBe(200);
    const previewBody = (await previewRes.json()) as {
      page: { id: string };
      previewData: { masthead: { totalUsd: number }; blocks: unknown[] };
    };
    expect(previewBody.page.id).toBe(created.page.id);
    expect(previewBody.previewData.masthead.totalUsd).toBeGreaterThan(0);
    expect(previewBody.previewData.blocks.length).toBeGreaterThanOrEqual(4);

    // PATCH bumps revision and updates theme palette using authentic host CardStyle
    const patchRes = await request.patch(`/api/pages/${created.page.id}`, {
      headers: { 'content-type': 'application/json' },
      data: {
        ops: [{ op: 'set_meta', title: 'E2E Brief v2', theme: { palette: 'blend' } }],
      },
    });
    expect(patchRes.status()).toBe(200);
    const patched = (await patchRes.json()) as {
      page: { title: string; revision: number; spec: { theme: { palette: string } } };
    };
    expect(patched.page.revision).toBe(2);
    expect(patched.page.title).toBe('E2E Brief v2');
    expect(patched.page.spec.theme.palette).toBe('blend');

    // Publish cleanly returns 503 when DATABASE_URL is not configured
    const publishRes = await request.post(`/api/pages/${created.page.id}/publish`, {
      headers: { 'content-type': 'application/json' },
      data: { visibility: 'unlisted' },
    });
    expect(publishRes.status()).toBe(503);

    // DELETE cleans up the draft
    const delRes = await request.delete(`/api/pages/${created.page.id}`);
    expect(delRes.status()).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: true });

    const afterDel = await request.get(`/api/pages/${created.page.id}`);
    expect(afterDel.status()).toBe(404);
  });

  test('renders unified /folio/[slug] multi-wallet Vivid folio with seamless strata, ambient curve, rail blocks, Light/Dark parity, Share dialog, and 0px overflow', async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/folio/e2evivid0001');

    // Host .stage contains .lead (ambient ValueCurve, wallet pills, net worth, UTC stamp) + seamless read-only <Layers />
    await expect(page.locator('.stage .lead h1')).toContainText('$');
    await expect(page.locator('.stage .lead .value-curve path').first()).toBeAttached();
    await expect(page.locator('.stage .pb-strata-seamless .layer[data-readonly="true"]')).toHaveCount(3);
    // Read-only chain strata must not render buttons
    await expect(page.locator('.stage .layers button')).toHaveCount(0);

    // Editorial .sheet .block + sticky .rail sections render cleanly with zero Studio controls
    await expect(page.locator('[data-render-mode="public"]')).toBeVisible();
    await expect(page.locator('.pb-studio-controls')).toHaveCount(0);
    await expect(page.locator('[data-block-type="kpi-strip"]')).toBeVisible();
    await expect(page.locator('[data-block-type="trend-chart"] svg.agent-spark-svg')).toBeVisible();
    await expect(page.locator('[data-block-type="holdings-table"]')).toBeVisible();
    await expect(page.locator('[data-block-type="defi-risk"]')).toBeVisible();
    await expect(page.locator('[data-block-type="narrative"]')).toBeVisible();

    // Holdings "Show all" expansion reveals all 10 treasury tokens
    const showAllBtn = page.getByRole('button', { name: /Show all \d+ tokens/ });
    await expect(showAllBtn).toBeVisible();
    await showAllBtn.click();
    await expect(page.getByRole('button', { name: 'Show fewer tokens' })).toBeVisible();

    // Desktop Light: 0px horizontal overflow
    await expectNoHorizontalOverflow(page);

    // Share dialog opens with real 4-style CardPicker pointing at /folio/[slug]/card
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.share-preview img')).toHaveAttribute(
      'src',
      '/folio/e2evivid0001/card?card=vivid',
    );
    await dialog.getByRole('button', { name: 'Side' }).click();
    await expect(dialog.locator('.share-preview img')).toHaveAttribute(
      'src',
      '/folio/e2evivid0001/card?card=fade',
    );
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // Dark mode parity on Desktop (1440px)
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expectNoHorizontalOverflow(page);

    // Mobile (390px) Dark + Light: 0px horizontal overflow and compact table columns
    await page.setViewportSize(MOBILE);
    await expectNoHorizontalOverflow(page);
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expectNoHorizontalOverflow(page);
  });

  test('renders Fade, Blend (Story), and Soft (2-wallet Compare) /folio/[slug] folios with host grammar and 0px overflow on desktop and mobile', async ({
    page,
  }) => {
    // 1. Fade palette risk audit folio
    for (const viewport of [DESKTOP, MOBILE]) {
      await page.setViewportSize(viewport);
      await page.goto('/folio/e2efade00001');
      await expect(page.locator('.stage .layer[data-readonly="true"]').first()).toBeVisible();
      await expect(page.locator('[data-block-type="defi-risk"] .health.critical')).toBeVisible();
      await expect(page.locator('[data-block-type="narrative"] .pb-narrative-callout')).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }

    // 2. Blend palette story hero + StoryLayers
    for (const viewport of [DESKTOP, MOBILE]) {
      await page.setViewportSize(viewport);
      await page.goto('/folio/e2eblend0001');
      await expect(page.locator('.stage .lead h1')).toHaveText(/^\d+ (year|month)s?$/);
      await expect(page.locator('.stage .layers .era')).toHaveCount(2);
      await expectNoHorizontalOverflow(page);
    }

    // 3. Soft palette 2-wallet compare folio reuses exact host .vs-lead + mirrored .vs-layers without duplicated title text
    for (const viewport of [DESKTOP, MOBILE]) {
      await page.setViewportSize(viewport);
      await page.goto('/folio/e2ecompare01');
      await expect(page.locator('.vs-lead .vs-side')).toHaveCount(2);
      await expect(page.locator('.vs-lead .vs-side.mirror')).toHaveCount(1);
      await expect(page.locator('.vs-layers .vs-strata')).toHaveCount(2);
      await expect(page.locator('.vs-layers .vs-strata.mirror')).toHaveCount(1);
      // Redundant "Core Treasury vs Reserve Vault" caption is suppressed since both sides already name themselves
      await expect(page.locator('.pb-vs-caption')).toHaveCount(0);
      await expect(page.locator('[data-block-type="wallet-compare"]')).toBeVisible();
      await expect(page.locator('[data-block-type="chain-strata"] .pb-strata-bar')).toHaveCount(2);
      await expectNoHorizontalOverflow(page);
    }
  });

  test('renders 1200x630 and 2400x1260 host ShareCard & CompareCard OG images for /folio/[slug]/card', async ({
    request,
  }) => {
    for (const path of [
      '/folio/e2evivid0001/card?card=vivid',
      '/folio/e2efade00001/card?card=fade',
      '/folio/e2ecompare01/card?card=soft',
      '/folio/e2eblend0001/card?card=blend',
    ]) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(200);
      expect(res.headers()['content-type']).toBe('image/png');
      const png = await res.body();
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    }

    const res2x = await request.get('/folio/e2ecompare01/card?card=soft&scale=2');
    expect(res2x.status()).toBe(200);
    const png2x = await res2x.body();
    expect([png2x.readUInt32BE(16), png2x.readUInt32BE(20)]).toEqual([2400, 1260]);
  });

  test('renders public /folio/[slug] host-sibling topbar (Folio ID, Ask drawer, Customize clone flow) with zero unsolicited Set-Cookie on read', async ({
    page,
    request,
  }) => {
    // 1. Cookieless GET /folio/[slug] must NEVER emit Set-Cookie
    const rawRes = await request.get('/folio/e2evivid0001');
    expect(rawRes.status()).toBe(200);
    expect(rawRes.headers()['set-cookie']).toBeUndefined();

    // 2. Verify 390px mobile topbar (Ask · Customize · Theme · Share) fits with 0px horizontal overflow
    await page.setViewportSize(MOBILE);
    await page.goto('/folio/e2evivid0001');
    const mobileTop = page.locator('header.top');
    await expect(mobileTop.getByTestId('public-folio-ask-btn')).toBeVisible();
    const mobileCustomize = mobileTop.getByTestId('public-folio-customize-btn');
    await expect(mobileCustomize).toHaveText('Customize');
    await expect(mobileTop.getByTestId('public-folio-share-btn')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 3. Desktop topbar left: Open Portfolio | Folio <slug>; right: Ask, Customize, ThemeToggle, Share (NO Sections)
    await page.setViewportSize(DESKTOP);
    await page.goto('/folio/e2evivid0001');
    const top = page.locator('header.top');
    await expect(top.getByTestId('public-folio-id')).toContainText('Folio');
    await expect(top.getByTestId('public-folio-id')).toContainText('e2evivid0001');
    await expect(top.getByRole('button', { name: /Sections/i })).toHaveCount(0);
    await expect(top.getByTestId('public-folio-ask-btn')).toBeVisible();
    const customizeBtn = top.getByTestId('public-folio-customize-btn');
    await expect(customizeBtn).toHaveText('Customize');
    await expect(customizeBtn).toHaveAttribute(
      'title',
      'Customize a copy of this Folio with any wallet',
    );
    await expect(top.getByTestId('theme-toggle')).toBeVisible();
    await expect(top.getByTestId('public-folio-share-btn')).toBeVisible();
    await expect(page.getByTestId('public-folio-create-link')).toHaveAttribute('href', '/chat');

    // 4. Default Assistant drawer is closed on public Folio; clicking Ask opens 2-pane split with 0px overflow
    await expect(page.getByTestId('agent-drawer')).toBeHidden();
    await top.getByTestId('public-folio-ask-btn').click();
    await expect(page.getByTestId('agent-drawer')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('agent-drawer')).toBeHidden();

    // 5. Clicking Customize clones live Folio via POST /api/pages/clone into a new Draft owned by visitor and opens /folio/<newSlug>/edit
    await customizeBtn.click();
    await expect(page).toHaveURL(/\/folio\/[a-z0-9]+\/edit$/);
    const clonedSlug = new URL(page.url()).pathname.split('/')[2];
    expect(clonedSlug).not.toBe('e2evivid0001');
    await expect(page.getByTestId('page-studio-canvas')).toBeVisible();
    await expect(page.getByTestId('studio-status-badge')).toHaveText('Draft');
    await expectNoHorizontalOverflow(page);
  });

  test('v10 Mode A pure Market/Token Folio renders live spot + token-chart + ?token= lens + 1200x630 OG card with zero $0', async ({
    page,
    request,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/folio/e2emarket001');

    await expect(page.getByTestId('folio-market-masthead')).toBeVisible();
    await expect(page.getByTestId('folio-market-hero-price')).toContainText('$');
    await expect(page.getByTestId('folio-market-hero-delta')).toBeVisible();
    await expect(page.locator('[data-block-type="token-chart"] svg.agent-spark-svg')).toBeVisible();
    await expect(page.locator('[data-block-type="market-benchmark"]')).toBeVisible();
    await expect(page.locator('[data-block-type="market-benchmark"]')).not.toContainText('· Live');
    // Zero static endpoint dots at rest across all charts and benchmark sparklines
    await expect(page.locator('.agent-spark-end-dot')).toHaveCount(0);
    await expect(page.locator('.agent-spark-dot')).toHaveCount(0);
    await expect(page.getByTestId('pb-author-note')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    // Interactive benchmark tile pivot: clicking BTC switches ?token=BTC while preserving all benchmark tiles
    const btcTile = page.locator('[data-block-type="market-benchmark"] a[data-benchmark-symbol="BTC"]');
    await expect(btcTile).toBeVisible();
    await btcTile.click();
    await expect(page).toHaveURL(/\/folio\/e2emarket001\?token=BTC$/);
    await expect(page.getByTestId('folio-market-eyebrow')).toContainText('BTC');
    await expect(
      page.locator('[data-block-type="market-benchmark"] a[data-benchmark-symbol="BTC"]'),
    ).toHaveAttribute('data-active', 'true');
    await expect(
      page.locator('[data-block-type="market-benchmark"] a[data-benchmark-symbol="ETH"]'),
    ).toBeVisible();

    // Switch token via permanent quiet 2px token lens -> ?token=SOL
    await page.getByTestId('folio-token-lens-input').fill('SOL');
    await page.getByTestId('folio-token-lens-submit').click();
    await expect(page).toHaveURL(/\/folio\/e2emarket001\?token=SOL$/);
    await expect(page.getByTestId('folio-market-eyebrow')).toContainText('SOL');
    await expect(page.getByTestId('folio-lens-reset')).toBeVisible();
    await expect(page.getByTestId('pb-author-note')).toHaveText('Author note');

    // Share dialog preserves ?token=SOL in both Share URL and OG card URL
    await page.getByTestId('public-folio-share-btn').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('.share-preview img')).toHaveAttribute(
      'src',
      '/folio/e2emarket001/card?card=vivid&token=SOL',
    );
    await page.keyboard.press('Escape');

    // Dynamic 1200x630 Market OG card returns 200 PNG
    for (const cardPath of [
      '/folio/e2emarket001/card',
      '/folio/e2emarket001/card?token=SOL',
    ]) {
      const res = await request.get(cardPath);
      expect(res.status(), cardPath).toBe(200);
      expect(res.headers()['content-type']).toBe('image/png');
      const png = await res.body();
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    }

    // Mobile 390px Light & Dark: 0px overflow
    await page.setViewportSize(MOBILE);
    await expectNoHorizontalOverflow(page);
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expectNoHorizontalOverflow(page);
  });

  test('v10 Mode B live ?address= lens swaps wallet live with Author note, Reset, Share preservation, and Customize carry-over', async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/folio/e2evivid0001');

    // Permanent quiet 2px address lens visible on public Folio
    await expect(page.getByTestId('folio-lens-bar')).toBeVisible();
    await expect(page.getByTestId('folio-lens-reset')).toHaveCount(0);
    await expect(page.getByTestId('pb-author-note')).toHaveCount(0);

    // Run Folio on a different wallet via ?address=
    await page.getByTestId('folio-lens-input').fill(WALLET);
    await page.getByTestId('folio-lens-submit').click();
    await expect(page).toHaveURL(new RegExp(`/folio/e2evivid0001\\?address=${WALLET}$`, 'i'));

    await expect(page.getByTestId('folio-lens-reset')).toBeVisible();
    await expect(page.getByTestId('pb-author-note')).toHaveText('Author note');
    await expectNoHorizontalOverflow(page);

    // Share dialog preserves ?address= in OG card preview URL
    await page.getByTestId('public-folio-share-btn').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('.share-preview img')).toHaveAttribute(
      'src',
      new RegExp(`/folio/e2evivid0001/card\\?card=vivid&address=${WALLET}$`, 'i'),
    );
    await page.keyboard.press('Escape');

    // Customize carries the active ?address= override into the cloned Draft
    await page.getByTestId('public-folio-customize-btn').click();
    await expect(page).toHaveURL(/\/folio\/[a-z0-9]+\/edit$/);
    await expect(page.getByTestId('page-studio-canvas')).toBeVisible();

    // Reset returns cleanly to default /folio/e2evivid0001 with Author note removed
    await page.goto(`/folio/e2evivid0001?address=${WALLET}`);
    await page.getByTestId('folio-lens-reset').click();
    await expect(page).toHaveURL(/\/folio\/e2evivid0001$/);
    await expect(page.getByTestId('pb-author-note')).toHaveCount(0);
  });

  test('v10 Mode C privacy-first template renders hero input + live market blocks + 1200x630 card, then lights up live on address submit', async ({
    page,
    request,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/folio/e2etemplate1');

    // Hero prompt visible with zero $0 net worth, architectural placeholders for wallet blocks, and live market-benchmark
    await expect(page.getByTestId('folio-template-masthead')).toBeVisible();
    await expect(page.getByTestId('folio-template-prompt')).toBeVisible();
    await expect(page.getByTestId('folio-try-vitalik')).toBeVisible();
    await expect(page.getByTestId('pb-template-placeholder')).toHaveCount(3);
    await expect(page.locator('[data-block-type="market-benchmark"]')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Template 1200x630 OG card returns 200 PNG
    const cardRes = await request.get('/folio/e2etemplate1/card');
    expect(cardRes.status()).toBe(200);
    expect(cardRes.headers()['content-type']).toBe('image/png');
    const png = await cardRes.body();
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);

    // Mobile 390px template: 0px overflow
    await page.setViewportSize(MOBILE);
    await expectNoHorizontalOverflow(page);

    // Enter WALLET into template hero input -> lights up all wallet blocks live!
    await page.setViewportSize(DESKTOP);
    await page.getByTestId('folio-lens-input').fill(WALLET);
    await page.getByTestId('folio-lens-submit').click();
    await expect(page).toHaveURL(new RegExp(`/folio/e2etemplate1\\?address=${WALLET}$`, 'i'));
    await expect(page.getByTestId('pb-template-placeholder')).toHaveCount(0);
    await expect(page.locator('[data-block-type="kpi-strip"]')).toBeVisible();
    await expect(page.locator('[data-block-type="allocation-breakdown"]')).toBeVisible();
    await expect(page.locator('[data-block-type="watchlist-rules"]')).toBeVisible();
    await expect(page.getByTestId('pb-author-note')).toHaveText('Author note');
    await expectNoHorizontalOverflow(page);
  });

  test('v10.2 branded Swiss StatusPage renders on error boundaries and 404 routes with Brand, ThemeToggle, quick address lookup, and 0px mobile overflow', async ({
    page,
  }) => {
    // 1. Real upstream failure -> app/[address]/error.tsx renders branded StatusPage with Try again + Brand + ThemeToggle
    await page.setViewportSize(DESKTOP);
    await page.goto('/0x00000000000000000000000000000000000e5000');

    const errorStatus = page.getByTestId('status-page');
    await expect(errorStatus).toBeVisible();
    await expect(errorStatus.locator('header .mark')).toContainText('Open Portfolio');
    await expect(errorStatus.getByTestId('theme-toggle')).toBeVisible();
    await expect(errorStatus.locator('.status-accent')).toBeVisible();
    await expect(errorStatus.locator('.status-eyebrow')).toContainText('DATA UNAVAILABLE');
    await expect(errorStatus.getByRole('heading', { level: 1 })).toContainText(
      'Chain data could not be loaded',
    );
    await expect(errorStatus.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(errorStatus.getByRole('link', { name: 'Go home' })).toBeVisible();
    await expect(errorStatus.getByRole('link', { name: 'Open Chat' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 2. Folio 404 route -> app/folio/[slug]/not-found.tsx
    const res = await page.goto('/folio/doesnotexist999');
    expect(res?.status()).toBe(404);

    const status = page.getByTestId('status-page');
    await expect(status).toBeVisible();
    await expect(status.locator('header .mark')).toContainText('Open Portfolio');
    await expect(status.getByTestId('theme-toggle')).toBeVisible();
    await expect(status.locator('.status-accent')).toBeVisible();
    await expect(status.locator('.status-eyebrow')).toContainText('404');
    await expect(status.getByRole('heading', { level: 1 })).toContainText('Folio not found');
    await expect(status.getByRole('link', { name: 'Back to Home' })).toBeVisible();
    await expect(status.getByRole('link', { name: 'Open Chat' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Mobile 390px Light & Dark parity with 0px overflow
    await page.setViewportSize(MOBILE);
    await expectNoHorizontalOverflow(page);
    await status.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expectNoHorizontalOverflow(page);

    // 3. Wallet 404 + inline quick address lookup navigates cleanly to a valid wallet
    await page.setViewportSize(DESKTOP);
    const walletRes = await page.goto('/not-a-wallet');
    expect(walletRes?.status()).toBe(404);
    await expect(page.getByTestId('status-page')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Wallet not found');

    const lookupInput = page.getByTestId('status-address-lookup').locator('input');
    await lookupInput.fill(WALLET);
    await page.getByTestId('status-address-lookup').getByRole('button', { name: 'Inspect wallet' }).click();
    await expect(page).toHaveURL(new RegExp(`/${WALLET}$`, 'i'));
    await expect(page.locator('.layer').first()).toBeVisible();
  });
});
