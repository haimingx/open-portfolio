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

  test('returns 404 for unknown /p/[slug] pages and cards when Postgres is unconfigured', async ({
    request,
  }) => {
    const pageRes = await request.get('/p/nonexistent01');
    expect(pageRes.status()).toBe(404);

    const cardRes = await request.get('/p/nonexistent01/card');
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

  test('renders unified /p/[slug] multi-wallet Vivid page with seamless strata, ambient curve, rail blocks, Light/Dark parity, Share dialog, and 0px overflow', async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/p/e2evivid0001');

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

    // Share dialog opens with real 4-style CardPicker pointing at /p/[slug]/card
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.share-preview img')).toHaveAttribute(
      'src',
      '/p/e2evivid0001/card?card=vivid',
    );
    await dialog.getByRole('button', { name: 'Side' }).click();
    await expect(dialog.locator('.share-preview img')).toHaveAttribute(
      'src',
      '/p/e2evivid0001/card?card=fade',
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

  test('renders Fade, Blend (Story), and Soft (2-wallet Compare) /p/[slug] pages with host grammar and 0px overflow on desktop and mobile', async ({
    page,
  }) => {
    // 1. Fade palette risk audit page
    for (const viewport of [DESKTOP, MOBILE]) {
      await page.setViewportSize(viewport);
      await page.goto('/p/e2efade00001');
      await expect(page.locator('.stage .layer[data-readonly="true"]').first()).toBeVisible();
      await expect(page.locator('[data-block-type="defi-risk"] .health.critical')).toBeVisible();
      await expect(page.locator('[data-block-type="narrative"] .pb-narrative-callout')).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }

    // 2. Blend palette story hero + StoryLayers
    for (const viewport of [DESKTOP, MOBILE]) {
      await page.setViewportSize(viewport);
      await page.goto('/p/e2eblend0001');
      await expect(page.locator('.stage .lead h1')).toHaveText(/^\d+ (year|month)s?$/);
      await expect(page.locator('.stage .layers .era')).toHaveCount(2);
      await expectNoHorizontalOverflow(page);
    }

    // 3. Soft palette 2-wallet compare page reuses exact host .vs-lead + mirrored .vs-layers without duplicated title text
    for (const viewport of [DESKTOP, MOBILE]) {
      await page.setViewportSize(viewport);
      await page.goto('/p/e2ecompare01');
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

  test('renders 1200x630 and 2400x1260 host ShareCard & CompareCard OG images for /p/[slug]/card', async ({
    request,
  }) => {
    for (const path of [
      '/p/e2evivid0001/card?card=vivid',
      '/p/e2efade00001/card?card=fade',
      '/p/e2ecompare01/card?card=soft',
      '/p/e2eblend0001/card?card=blend',
    ]) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(200);
      expect(res.headers()['content-type']).toBe('image/png');
      const png = await res.body();
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    }

    const res2x = await request.get('/p/e2ecompare01/card?card=soft&scale=2');
    expect(res2x.status()).toBe(200);
    const png2x = await res2x.body();
    expect([png2x.readUInt32BE(16), png2x.readUInt32BE(20)]).toEqual([2400, 1260]);
  });
});
