import { expect, test } from '@playwright/test';
import { WALLET } from './fixture';

test.describe('custom portfolio pages foundation', () => {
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

    // PATCH bumps revision and updates theme palette
    const patchRes = await request.patch(`/api/pages/${created.page.id}`, {
      headers: { 'content-type': 'application/json' },
      data: {
        ops: [{ op: 'set_meta', title: 'E2E Brief v2', theme: { palette: 'mono' } }],
      },
    });
    expect(patchRes.status()).toBe(200);
    const patched = (await patchRes.json()) as {
      page: { title: string; revision: number; spec: { theme: { palette: string } } };
    };
    expect(patched.page.revision).toBe(2);
    expect(patched.page.title).toBe('E2E Brief v2');
    expect(patched.page.spec.theme.palette).toBe('mono');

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
});
