import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { createAnonToken, DEFAULT_ANON_COOKIE_NAME } from '@/lib/agent-core';
import { resetAgentRateLimitForTesting } from '@/lib/agent-rate-limit';
import { PageSpecV1Schema } from '@/lib/portfolio-pages/spec';
import {
  InMemoryPortfolioPageStore,
  setPortfolioPageStoreForTesting,
} from '@/lib/portfolio-pages/store';
import { POST as cloneFolioPost } from './route';

const TEST_SECRET = 'clone-route-unit-test-secret-32-bytes';
const ADDR_A = '0x00000000000000000000000000000000000000aa';
const ADDR_B = '0x00000000000000000000000000000000000000bb';

function makeSpec(title = 'Treasury Live Folio') {
  return PageSpecV1Schema.parse({
    schemaVersion: 1,
    title,
    theme: { palette: 'blend', colorMode: 'auto' },
    wallets: [{ id: 'w1', address: ADDR_A, label: 'Treasury' }],
    hero: { mode: 'value', scope: 'primary', showCurve: true },
    blocks: [
      { id: 'chains', type: 'chain-strata', title: 'Chain Allocation', walletId: 'all', variant: 'layers' },
      { id: 'kpis', type: 'kpi-strip', title: 'Key Metrics', walletId: 'all', metrics: ['total_net_worth', 'total_debt'] },
    ],
  });
}

function makeCloneRequest(body: unknown, opts?: { anonId?: string; origin?: string }) {
  const headers = new Headers({
    'content-type': 'application/json',
    origin: opts?.origin ?? 'http://localhost:3000',
  });
  if (opts?.anonId) {
    const token = createAnonToken(opts.anonId, TEST_SECRET);
    headers.set('cookie', `${DEFAULT_ANON_COOKIE_NAME}=${token}`);
  }
  return new Request('http://localhost:3000/api/pages/clone', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

describe('POST /api/pages/clone (Remix public Folio)', () => {
  let store: InMemoryPortfolioPageStore;
  const origSecret = process.env.AGENT_ANON_SECRET;

  beforeEach(() => {
    process.env.AGENT_ANON_SECRET = TEST_SECRET;
    resetAgentRateLimitForTesting();
    store = new InMemoryPortfolioPageStore({ maxActivePages: 4 });
    setPortfolioPageStoreForTesting(store);
  });

  afterEach(() => {
    setPortfolioPageStoreForTesting(null);
    if (origSecret === undefined) delete process.env.AGENT_ANON_SECRET;
    else process.env.AGENT_ANON_SECRET = origSecret;
  });

  it('clones a live published Folio into a new Draft owned by a cookieless visitor and issues an anon cookie', async () => {
    const source = await store.createPage({ ownerAnonId: 'owner-1', spec: makeSpec('Public Blend Folio') });
    await store.setPageVisibility(source.id, 'owner-1', 'unlisted');

    const res = await cloneFolioPost(makeCloneRequest({ slug: source.slug }));
    expect(res.status).toBe(201);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${DEFAULT_ANON_COOKIE_NAME}=`);

    const json = (await res.json()) as {
      page: { id: string; slug: string; visibility: string; spec: { title: string; theme: { palette: string } } };
    };
    expect(json.page.id).not.toBe(source.id);
    expect(json.page.slug).not.toBe(source.slug);
    expect(json.page.visibility).toBe('draft');
    expect(json.page.spec.title).toBe('Public Blend Folio');
    expect(json.page.spec.theme.palette).toBe('blend');
  });

  it('rejects draft, soft-deleted, unknown slugs with 404 and cross-origin requests with 403', async () => {
    const draft = await store.createPage({ ownerAnonId: 'owner-1', spec: makeSpec('Unpublished Draft') });

    const crossOrigin = await cloneFolioPost(
      makeCloneRequest({ slug: draft.slug }, { origin: 'https://evil.example' }),
    );
    expect(crossOrigin.status).toBe(403);

    const draftRes = await cloneFolioPost(makeCloneRequest({ slug: draft.slug }, { anonId: 'visitor-1' }));
    expect(draftRes.status).toBe(404);

    // Publish then soft-delete -> cloning must return 404
    await store.setPageVisibility(draft.id, 'owner-1', 'unlisted');
    await store.deletePage(draft.id, 'owner-1');
    const deletedRes = await cloneFolioPost(makeCloneRequest({ slug: draft.slug }, { anonId: 'visitor-1' }));
    expect(deletedRes.status).toBe(404);

    const missingRes = await cloneFolioPost(makeCloneRequest({ slug: 'missing12345' }, { anonId: 'visitor-1' }));
    expect(missingRes.status).toBe(404);
  });

  it('carries active ?address= / ?token= lens overrides into the cloned Draft spec', async () => {
    const templateSpec = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'Reusable Template',
      theme: { palette: 'fade', colorMode: 'auto' },
      wallets: [],
      blocks: [
        { id: 'kpis', type: 'kpi-strip', walletId: 'all', metrics: ['total_net_worth', 'total_debt'] },
        { id: 'tok', type: 'token-chart', symbol: 'ETH' },
      ],
    });
    const source = await store.createPage({ ownerAnonId: 'owner-1', spec: templateSpec });
    await store.setPageVisibility(source.id, 'owner-1', 'unlisted');

    const res = await cloneFolioPost(
      makeCloneRequest({
        slug: source.slug,
        lens: { addresses: [ADDR_B], tokens: ['SOL'] },
      }),
    );
    expect(res.status).toBe(201);
    const json = (await res.json()) as {
      page: {
        walletAddresses: string[];
        spec: { wallets: Array<{ address: string }>; blocks: Array<{ type: string; symbol?: string }> };
      };
    };
    expect(json.page.walletAddresses).toEqual([ADDR_B]);
    expect(json.page.spec.wallets[0].address).toBe(ADDR_B);
    expect(json.page.spec.blocks[1].symbol).toBe('SOL');
  });
});
