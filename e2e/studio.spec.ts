import { expect, test, type Locator, type Page } from '@playwright/test';
import { PAGE_TREASURY_WALLET, PAGE_VAULT_WALLET, WALLET } from './fixture';

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

function sseStream(chunks: Array<Record<string, unknown>>): string {
  return `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`;
}

async function expectNoHorizontalOverflow(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(client + 1);
}

async function expectSingleRowFooter(card: Locator) {
  const footer = card.getByTestId('folio-card-footer');
  await expect(footer).toBeVisible();
  const footerBox = (await footer.boundingBox())!;
  const isWideCollapsed =
    (await card.getAttribute('data-collapsed')) === 'true' && footerBox.width >= 440;

  if (isWideCollapsed) {
    // Wide collapsed Folio card is ONE sleek single horizontal strip (~48px tall)
    expect(footerBox.height).toBeLessThanOrEqual(58);
    const headBox = (await footer.locator('.pb-draft-strip-head').boundingBox())!;
    const actionsBox = (await footer.locator('.pb-draft-actions').boundingBox())!;
    expect(Math.abs(headBox.y + headBox.height / 2 - (actionsBox.y + actionsBox.height / 2))).toBeLessThanOrEqual(4);
    expect(headBox.x + headBox.width).toBeLessThanOrEqual(actionsBox.x + 1);
    return;
  }

  const row = (await card.getAttribute('data-collapsed')) === 'true'
    ? footer.locator('.pb-draft-strip-foot')
    : footer;
  const rowBox = (await row.boundingBox())!;
  expect(rowBox.height).toBeLessThanOrEqual(46);

  const leftBox = (await row.locator('.pb-draft-footer-left').boundingBox())!;
  const rightBox = (await row.locator('.pb-draft-actions').boundingBox())!;
  const leftMidY = leftBox.y + leftBox.height / 2;
  const rightMidY = rightBox.y + rightBox.height / 2;
  expect(Math.abs(leftMidY - rightMidY)).toBeLessThanOrEqual(4);
  expect(leftBox.x + leftBox.width).toBeLessThanOrEqual(rightBox.x + 1);
}

async function expectFlushInlinePreview(card: Locator) {
  const viewportBox = (await card.getByTestId('folio-scaled-viewport').boundingBox())!;
  const heroBox = (await card.locator('.pb-inline-preview-surface .stage .lead').boundingBox())!;
  const layersBox = (await card.locator('.pb-inline-preview-surface .stage .layers').boundingBox())!;
  const layersRight = layersBox.x + layersBox.width;
  const heroRight = heroBox.x + heroBox.width;
  const viewportRight = viewportBox.x + viewportBox.width;
  expect(Math.abs(layersRight - heroRight)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(layersBox.x - heroBox.x)).toBeLessThanOrEqual(1.5);
  expect(layersRight).toBeLessThanOrEqual(viewportRight + 1);
}

async function mockBasicAgentMeta(page: Page) {
  await page.route('**/api/agent/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        actor: { kind: 'anonymous', authenticated: false },
        persistenceEnabled: true,
        authEnabled: false,
        providers: { google: false, twitter: false },
      }),
    });
  });

  await page.route('**/api/agent/sessions?*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ sessions: [] }),
    });
  });
}

test.describe('First-Class Chat (/chat, /chat/[id]) & Dedicated Folio Editor (/folio/[slug]/edit)', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    // Isolate each parallel test into its own RFC 5737 TEST-NET-3 IP so concurrent suites do not share one 60/min bucket.
    let hash = 0;
    for (let i = 0; i < testInfo.title.length; i += 1) {
      hash = (hash * 31 + testInfo.title.charCodeAt(i)) >>> 0;
    }
    const clientIp = `203.0.113.${10 + (hash % 230)}`;
    await page.setExtraHTTPHeaders({ 'x-forwarded-for': clientIp });
    await page.route('https://static.chaintable.com/**', (route) =>
      route.fulfill({ body: PIXEL, contentType: 'image/png' }),
    );
  });

  test('renders first-class /chat & /chat/[id] with real persistence, strict 404 non-owner isolation, Chats switching, and docked drawer Expand promotion', async ({
    page,
    browser,
  }) => {
    await page.setViewportSize(DESKTOP);

    // 1. Standalone /chat: 2-pane workspace, brand-first sidebar, zero context pill, wallet-agnostic starters
    await page.goto('/chat');
    const workspace = page.getByTestId('chat-workspace');
    await expect(workspace).toBeVisible();
    await expect(workspace).not.toContainText('Inspected wallet');
    await expect(workspace.locator('[data-testid="chat-context-pill"]')).toHaveCount(0);
    await expect(workspace.getByTestId('agent-suggested-prompts').locator('button')).toHaveCount(4);
    await expectNoHorizontalOverflow(page);

    const sidebar = workspace.getByTestId('workspace-sidebar');
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByTestId('workspace-tab-chats')).toContainText('Chats');
    await expect(sidebar.getByTestId('workspace-tab-folios')).toContainText('Folios');

    // Default sidebar width is 280px, drag-resizable within [220px, 420px], persisted across reload, double-click resets
    const initialSidebarBox = (await sidebar.boundingBox())!;
    expect(Math.abs(initialSidebarBox.width - 280)).toBeLessThanOrEqual(2);
    const resizeHandle = sidebar.getByTestId('workspace-sidebar-resize-handle');
    const handleBox = (await resizeHandle.boundingBox())!;
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(340, handleBox.y + handleBox.height / 2, { steps: 6 });
    await page.mouse.up();
    const resizedBox = (await sidebar.boundingBox())!;
    expect(Math.abs(resizedBox.width - 340)).toBeLessThanOrEqual(4);
    await page.reload();
    const persistedBox = (await page.getByTestId('chat-workspace').getByTestId('workspace-sidebar').boundingBox())!;
    expect(Math.abs(persistedBox.width - 340)).toBeLessThanOrEqual(4);
    await page.getByTestId('workspace-sidebar-resize-handle').dblclick();
    const resetBox = (await page.getByTestId('chat-workspace').getByTestId('workspace-sidebar').boundingBox())!;
    expect(Math.abs(resetBox.width - 280)).toBeLessThanOrEqual(2);

    // Brand-first top-left anchoring (open and collapsed)
    const openBrandBox = (await sidebar.locator('.mark').boundingBox())!;
    const collapseToggleBox = (await sidebar.getByTestId('workspace-sidebar-collapse').boundingBox())!;
    expect(openBrandBox.x).toBeLessThan(collapseToggleBox.x);
    await sidebar.getByTestId('workspace-sidebar-collapse').click();
    const collapsedBrandBox = (await workspace.locator('.agent-header-brand .mark').boundingBox())!;
    const expandToggleBox = (await workspace.getByTestId('workspace-sidebar-expand').boundingBox())!;
    expect(Math.abs(collapsedBrandBox.x - openBrandBox.x)).toBeLessThanOrEqual(2);
    expect(collapsedBrandBox.x).toBeLessThan(expandToggleBox.x);
    await workspace.getByTestId('workspace-sidebar-expand').click();

    // 2. Send REAL message #1 -> URL stabilizes cleanly to /chat/<sessionId>, survives reload via SSR!
    const textarea = workspace.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('First standalone chat prompt');
    await textarea.press('Enter');

    await expect(workspace.getByText('Persisted reply for: First standalone chat prompt')).toBeVisible();
    await expect(page).toHaveURL(/\/chat\/[^/?#]+$/);
    const firstChatPath = new URL(page.url()).pathname;

    await page.reload();
    await expect(page).toHaveURL(new RegExp(`${firstChatPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
    await expect(
      page.getByTestId('chat-workspace').getByText('Persisted reply for: First standalone chat prompt'),
    ).toBeVisible();

    // 3. Strict non-owner privacy isolation: cookieless AND different-actor contexts both receive HTTP 404!
    const strangerContext = await browser.newContext();
    try {
      const strangerPage = await strangerContext.newPage();
      const cookielessRes = await strangerPage.goto(firstChatPath);
      expect(cookielessRes?.status()).toBe(404);
      await expect(strangerPage.locator('body')).not.toContainText('First standalone chat prompt');

      // Mint a different anonymous cookie via /api/pages and confirm STILL 404
      const otherCookieRes = await strangerPage.request.post('/api/pages', {
        headers: { 'content-type': 'application/json' },
        data: {
          templateId: 'executive-overview',
          wallets: [{ wallet: PAGE_TREASURY_WALLET }],
          title: 'Stranger Folio',
        },
      });
      expect(otherCookieRes.status()).toBe(201);
      const otherJson = (await otherCookieRes.json()) as { page: { id: string } };
      const wrongOwnerRes = await strangerPage.goto(firstChatPath);
      expect(wrongOwnerRes?.status()).toBe(404);
      await expect(strangerPage.locator('body')).not.toContainText('First standalone chat prompt');
      await strangerPage.request.delete(`/api/pages/${otherJson.page.id}`);
    } finally {
      await strangerContext.close();
    }

    // 4. + New chat returns URL to /chat, message #2 creates session #2, clicking session #1 switches URL back!
    const reloadedWorkspace = page.getByTestId('chat-workspace');
    await reloadedWorkspace.getByTestId('workspace-new-chat').click();
    await expect(page).toHaveURL(/\/chat$/);

    const textarea2 = reloadedWorkspace.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea2.fill('Second standalone chat prompt');
    await textarea2.press('Enter');
    await expect(
      reloadedWorkspace.getByText('Persisted reply for: Second standalone chat prompt'),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/chat\/[^/?#]+$/);
    const secondChatPath = new URL(page.url()).pathname;
    expect(secondChatPath).not.toBe(firstChatPath);

    const chatsList = reloadedWorkspace.getByTestId('workspace-chats-list');
    await expect(chatsList).toContainText('First standalone chat prompt');
    await chatsList.locator('.agent-history-select', { hasText: 'First standalone chat prompt' }).click();
    await expect(page).toHaveURL(new RegExp(`${firstChatPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
    await expect(
      reloadedWorkspace.getByText('Persisted reply for: First standalone chat prompt'),
    ).toBeVisible();

    // 5. Docked drawer on /[address]: Expand promotes empty drawer -> /chat, active session -> /chat/[id]
    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();
    const drawer = page.getByTestId('agent-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute('data-open', 'true');
    await expect(drawer.locator('.agent-header rect')).toHaveCount(0);

    // Empty drawer Expand -> /chat
    await drawer.getByTestId('agent-expand-btn').click();
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.getByTestId('chat-workspace')).toBeVisible();

    // Active docked wallet chat Expand -> /chat/[id] with conversation preserved & zero ?chat= on wallet URL
    await page.goto(`/${WALLET}`);
    const walletDrawer = page.getByTestId('agent-drawer');
    const walletInput = walletDrawer.getByRole('textbox', { name: 'Ask Assistant' });
    await walletInput.fill('Promoted wallet question');
    await walletInput.press('Enter');
    await expect(walletDrawer.getByText('Persisted reply for: Promoted wallet question')).toBeVisible();
    await expect(page).not.toHaveURL(/[?&]chat=/);

    await walletDrawer.getByTestId('agent-expand-btn').click();
    await expect(page).toHaveURL(/\/chat\/[^/?#]+$/);
    await expect(
      page.getByTestId('chat-workspace').getByText('Persisted reply for: Promoted wallet question'),
    ).toBeVisible();
  });

  test('renders scaled inline Folio preview with zero upward scroll-yank, single-row footer, and full soft-delete / Undo / Removed / Restore / Archived continuity on /chat', async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await mockBasicAgentMeta(page);

    let createdPageId = '';
    let createdSlug = '';
    let createdBlocks: Array<{ id: string; type: string; title?: string }> = [];

    // Seed 1 single-wallet folio, 1 multi-wallet folio, and 1 draft for soft-delete lifecycle
    await page.goto('/chat');
    const singleRes = await page.request.post('/api/pages', {
      headers: { 'content-type': 'application/json' },
      data: {
        templateId: 'executive-overview',
        wallets: [{ wallet: PAGE_TREASURY_WALLET, label: 'Core' }],
        title: 'Single Wallet Folio',
      },
    });
    expect(singleRes.status()).toBe(201);
    const single = (await singleRes.json()) as { page: { id: string; slug: string } };

    const multiRes = await page.request.post('/api/pages', {
      headers: { 'content-type': 'application/json' },
      data: {
        templateId: 'multi-wallet-treasury',
        wallets: [
          { wallet: PAGE_TREASURY_WALLET, label: 'Core' },
          { wallet: PAGE_VAULT_WALLET, label: 'Vault' },
        ],
        title: 'Dual Treasury Folio',
      },
    });
    expect(multiRes.status()).toBe(201);
    const multi = (await multiRes.json()) as { page: { id: string } };

    // Augment GET /api/pages?limit=... with a simulated Live folio for inline confirmation check
    let liveRemoved = false;
    await page.route('**/api/pages?limit=*', async (route) => {
      const upstream = await route.fetch();
      const body = (await upstream.json()) as { pages: Array<Record<string, unknown>> };
      const augmented = liveRemoved || !body.pages.length
        ? body.pages
        : [
            {
              ...body.pages[0],
              id: 'live-confirm-folio',
              slug: 'e2evivid0001',
              title: 'Published Live Folio',
              visibility: 'unlisted',
              publishedAt: '2026-01-02T00:00:00.000Z',
            },
            ...body.pages,
          ];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ pages: augmented }),
      });
    });

    await page.route('**/api/pages/live-confirm-folio', async (route) => {
      if (route.request().method() === 'DELETE') {
        liveRemoved = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ deleted: true }),
        });
        return;
      }
      await route.continue();
    });

    await page.route('**/api/pages/live-confirm-folio/restore', async (route) => {
      liveRemoved = false;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          page: {
            id: 'live-confirm-folio',
            slug: 'e2evivid0001',
            sourceSessionId: null,
            title: 'Published Live Folio',
            visibility: 'unlisted',
            primaryAddress: PAGE_TREASURY_WALLET,
            walletAddresses: [PAGE_TREASURY_WALLET],
            specVersion: 1,
            spec: {
              schemaVersion: 1,
              title: 'Published Live Folio',
              theme: { palette: 'vivid', colorMode: 'auto' },
              wallets: [{ id: 'w1', address: PAGE_TREASURY_WALLET }],
              hero: { mode: 'value', scope: 'primary', showCurve: true },
              blocks: createdBlocks.length
                ? createdBlocks
                : [{ id: 'chains', type: 'chain-strata', title: 'Chain Allocation', walletId: 'w1', variant: 'layers' }],
            },
            revision: 2,
            isTemplate: false,
            publishedAt: '2026-01-02T00:00:00.000Z',
            expiresAt: null,
            deletedAt: null,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-02T00:00:00.000Z',
          },
        }),
      });
    });

    await page.route('**/api/agent/chat', async (route) => {
      const reqBody = route.request().postDataJSON() as { message?: { text?: string } };
      const isBlend = /blend/i.test(reqBody?.message?.text ?? '');
      const palette = isBlend ? 'blend' : 'vivid';
      const title = isBlend ? 'Blend Treasury Folio' : 'Inline Preview Treasury Folio';
      const createRes = await page.request.post('/api/pages', {
        headers: { 'content-type': 'application/json' },
        data: {
          templateId: 'executive-overview',
          wallets: [{ wallet: PAGE_TREASURY_WALLET, label: 'Core Treasury' }],
          title,
          theme: { palette, colorMode: 'auto' },
        },
      });
      expect(createRes.status()).toBe(201);
      const created = (await createRes.json()) as {
        page: {
          id: string;
          slug: string;
          spec: { blocks: Array<{ id: string; type: string; title?: string }> };
        };
      };
      if (!isBlend) {
        createdPageId = created.page.id;
        createdSlug = created.page.slug;
      }
      createdBlocks = created.page.spec.blocks;

      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'x-vercel-ai-ui-message-stream': 'v1',
          'X-Agent-Session-Id': 'sess-folio-lifecycle',
        },
        body: sseStream([
          { type: 'start', messageId: isBlend ? 'asst-folio-blend' : 'asst-folio-1' },
          { type: 'start-step' },
          {
            type: 'tool-input-available',
            toolCallId: isBlend ? 'tc-folio-b' : 'tc-folio-1',
            toolName: 'create_or_replace_portfolio_page',
            input: { templateId: 'executive-overview', title, theme: { palette } },
          },
          {
            type: 'data-ui-action',
            id: isBlend ? 'act-folio-b' : 'act-folio-1',
            data: {
              actionId: isBlend ? 'act-folio-b' : 'act-folio-1',
              name: 'ui_open_page_studio',
              args: { pageId: created.page.id, action: 'open', slug: created.page.slug, revision: 1 },
            },
          },
          // Emit redundant intermediate portfolio-data cards on the same Folio turn to verify suppression!
          {
            type: 'data-ui-card',
            id: isBlend ? 'card-suppressed-sum-b' : 'card-suppressed-sum',
            data: {
              cardId: isBlend ? 'card-suppressed-sum-b' : 'card-suppressed-sum',
              cardType: 'wallet-summary',
              title: 'Suppressed Summary',
              payload: { address: PAGE_TREASURY_WALLET, totalUsd: 404615, chainCount: 3 },
            },
          },
          {
            type: 'data-ui-card',
            id: isBlend ? 'card-suppressed-hold-b' : 'card-suppressed-hold',
            data: {
              cardId: isBlend ? 'card-suppressed-hold-b' : 'card-suppressed-hold',
              cardType: 'holdings-list',
              title: 'Suppressed Holdings',
              payload: { tokens: [], positions: [] },
            },
          },
          {
            type: 'data-ui-card',
            id: isBlend ? 'card-folio-blend' : 'card-folio-draft',
            data: {
              cardId: isBlend ? 'card-folio-blend' : 'card-folio-draft',
              cardType: 'page-draft',
              title,
              payload: {
                pageId: created.page.id,
                slug: created.page.slug,
                revision: 1,
                visibility: 'draft',
                title,
                palette,
                walletCount: 1,
                blocks: createdBlocks,
              },
            },
          },
          ...(isBlend
            ? []
            : [
                {
                  type: 'data-ui-card',
                  id: 'card-purged-1',
                  data: {
                    cardId: 'card-purged-1',
                    cardType: 'page-draft',
                    title: 'Expired Historical Folio',
                    payload: {
                      pageId: 'nonexistent-purged-folio-id',
                      slug: 'purged000001',
                      revision: 1,
                      visibility: 'draft',
                      title: 'Expired Historical Folio',
                      palette: 'soft',
                      walletCount: 1,
                      blocks: [{ id: 'b1', type: 'chain-strata', title: 'Chain Allocation' }],
                    },
                  },
                },
              ]),
          {
            type: 'tool-output-available',
            toolCallId: isBlend ? 'tc-folio-b' : 'tc-folio-1',
            output: { pageId: created.page.id, slug: created.page.slug, revision: 1 },
          },
          { type: 'text-start', id: isBlend ? 'txt-fb' : 'txt-f1' },
          {
            type: 'text-delta',
            id: isBlend ? 'txt-fb' : 'txt-f1',
            delta: isBlend
              ? 'Built your Blend Folio — preview inline or click Open Folio to edit and share.'
              : 'Your portfolio folio is ready to preview inline or click Open Folio to edit and share.\n\n' +
                'Additional context line one for scroll depth verification.\n\n' +
                'Additional context line two for scroll depth verification.\n\n' +
                'Additional context line three for scroll depth verification.',
          },
          { type: 'text-end', id: isBlend ? 'txt-fb' : 'txt-f1' },
          { type: 'finish-step' },
          { type: 'finish', finishReason: 'stop' },
        ]),
      });
    });

    await page.reload();
    const workspace = page.getByTestId('chat-workspace');
    const sidebar = workspace.getByTestId('workspace-sidebar');
    await sidebar.getByTestId('workspace-tab-folios').click();
    const foliosList = sidebar.getByTestId('workspace-folios-list');

    // Single-line Folio rows (height <= 42px) with Live inline beside title, wallet count in tooltip, and hover Open-in-new-tab link
    const singleRow = foliosList.locator('.agent-brief-item', { hasText: 'Single Wallet Folio' });
    const multiRow = foliosList.locator('.agent-brief-item', { hasText: 'Dual Treasury Folio' });
    const liveRow = foliosList.locator('.agent-brief-item', { hasText: 'Published Live Folio' });
    const singleOpenLink = singleRow.getByTestId('folio-row-open-new-tab');
    await expect(singleOpenLink).toHaveAttribute('href', `/folio/${single.page.slug}/edit`);
    await expect(singleOpenLink).toHaveAttribute('target', '_blank');
    await expect(multiRow.locator('button.agent-page-select')).toHaveAttribute('title', /2 wallets/);
    const liveRowBox = (await liveRow.boundingBox())!;
    expect(liveRowBox.height).toBeLessThanOrEqual(42);
    await expect(liveRow).toContainText('Live');
    const draftDotBox = (await singleRow.locator('.folio-status-dot[data-status="draft"]').boundingBox())!;
    const liveDotBox = (await liveRow.locator('.folio-status-dot[data-status="live"]').boundingBox())!;
    expect(draftDotBox.width).toBe(6);
    expect(liveDotBox.width).toBe(6);
    expect(Math.abs(draftDotBox.x - liveDotBox.x)).toBeLessThanOrEqual(1);

    // Trigger AI Folio build -> updates URL to /chat/sess-folio-lifecycle & auto-expands scaled preview
    const textarea = workspace.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Build an executive treasury folio');
    await textarea.press('Enter');
    await expect(page).toHaveURL(/\/chat\/sess-folio-lifecycle$/);

    // Intermediate portfolio-data cards (wallet-summary / holdings-list) are suppressed on Folio build turns!
    await expect(workspace.locator('[data-card-type="wallet-summary"]')).toHaveCount(0);
    await expect(workspace.locator('[data-card-type="holdings-list"]')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(/Folio Studio|Page Studio/);

    const draftCard = workspace.locator('[data-card-type="page-draft"]', {
      hasText: 'Inline Preview Treasury Folio',
    });
    const purgedCard = workspace.locator('[data-card-type="page-draft"]', {
      hasText: 'Expired Historical Folio',
    });
    await expect(draftCard).toBeVisible();
    await expect(draftCard.locator('.folio-status-dot[data-status="draft"]').first()).toBeVisible();
    await expect(draftCard.locator('.pb-draft-chip')).toHaveCount(0);
    await expect(draftCard).not.toContainText('Rev 1');
    await expect(draftCard.getByRole('button', { name: 'Viewing' })).toHaveCount(0);

    const inlinePreview = draftCard.getByTestId('brief-inline-preview');
    await expect(inlinePreview).toBeVisible();
    const scaledViewport = inlinePreview.getByTestId('folio-scaled-viewport');
    await expect(scaledViewport).toBeVisible();
    const previewFade = inlinePreview.locator('.pb-inline-preview-fade');
    await expect(previewFade).toBeVisible();
    await expect(previewFade).not.toHaveClass(/pb-inline-preview-fade-hidden/);
    await expect(inlinePreview.locator('.pb-inline-preview-surface .stage .lead h1')).toContainText('$');
    await expectFlushInlinePreview(draftCard);
    await expectSingleRowFooter(draftCard);
    await expectNoHorizontalOverflow(page);

    // Inline preview scrolls smoothly via real mouse wheel across all Folio blocks with zero blank tail void
    await expect
      .poll(async () =>
        scaledViewport.evaluate((el) => {
          const scaled = el.querySelector<HTMLElement>('.pb-inline-preview-scaled');
          const contentHeight = scaled ? Math.max(scaled.offsetHeight, scaled.scrollHeight) : 0;
          const scale = el.clientWidth / 960;
          return {
            scrollTop: el.scrollTop,
            scrollHeight: el.scrollHeight,
            clientHeight: el.clientHeight,
            expectedMaxHeight: Math.ceil(contentHeight * scale) + 16,
          };
        }),
      )
      .toEqual(
        expect.objectContaining({
          scrollTop: 0,
        }),
      );

    const scrollMetricsBefore = await scaledViewport.evaluate((el) => {
      const scaled = el.querySelector<HTMLElement>('.pb-inline-preview-scaled');
      const contentHeight = scaled ? Math.max(scaled.offsetHeight, scaled.scrollHeight) : 0;
      const scale = el.clientWidth / 960;
      return {
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        expectedMaxHeight: Math.ceil(contentHeight * scale) + 16,
      };
    });
    expect(scrollMetricsBefore.scrollHeight).toBeGreaterThan(scrollMetricsBefore.clientHeight);
    expect(scrollMetricsBefore.scrollHeight).toBeLessThanOrEqual(scrollMetricsBefore.expectedMaxHeight);

    const vpBox = (await scaledViewport.boundingBox())!;
    await page.mouse.move(vpBox.x + vpBox.width / 2, vpBox.y + vpBox.height / 2);
    await page.mouse.wheel(0, 420);
    await expect
      .poll(() => scaledViewport.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(100);
    await expectNoHorizontalOverflow(page);

    // Scrolling all the way to the bottom hides the bottom fade cleanly
    await scaledViewport.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(previewFade).toHaveClass(/pb-inline-preview-fade-hidden/);

    const openFolioLink = draftCard.getByTestId('brief-card-open-studio');
    await expect(openFolioLink).toContainText('Open Folio');
    await expect(openFolioLink).toHaveAttribute('href', `/folio/${createdSlug}/edit`);
    await expect(openFolioLink).toHaveAttribute('target', '_blank');

    // Toggle Hide -> compact single-strip collapsed card (<= 58px tall), then Preview MUST start at scrollTop=0 and NOT yank card header upward
    const previewToggle = draftCard.getByTestId('brief-card-preview-toggle');
    await expect(previewToggle).toContainText('Hide');
    await previewToggle.click();
    await expect(inlinePreview).toHaveCount(0);
    await expect(previewToggle).toContainText('Preview');
    await expectSingleRowFooter(draftCard);

    const cardTopBefore = (await draftCard.boundingBox())!.y;
    await previewToggle.click();
    await expect(inlinePreview).toBeVisible();
    await page.waitForTimeout(150);
    const cardTopAfter = (await draftCard.boundingBox())!.y;
    expect(Math.abs(cardTopAfter - cardTopBefore)).toBeLessThanOrEqual(8);
    expect(await scaledViewport.evaluate((el) => el.scrollTop)).toBe(0);
    await expectFlushInlinePreview(draftCard);
    await expectSingleRowFooter(draftCard);

    // Also verify Blend palette scaled inline preview keeps .layers pixel-flush with .lead Hero!
    await textarea.fill('Build a Blend folio');
    await textarea.press('Enter');
    const blendCard = workspace.locator('[data-card-type="page-draft"]', {
      hasText: 'Blend Treasury Folio',
    });
    await expect(blendCard.locator('.pb-inline-preview-surface .stage .lead h1')).toContainText('$');
    await expectFlushInlinePreview(blendCard);

    // Live Folio delete shows inline confirmation strip (no window.confirm!), Cancel keeps it, Remove soft-deletes + Undo toast restores
    await foliosList.getByRole('button', { name: 'Delete Published Live Folio' }).click();
    const confirmStrip = foliosList.getByTestId('folio-live-delete-confirm');
    await expect(confirmStrip).toContainText('Remove live link?');
    await confirmStrip.getByTestId('folio-confirm-cancel-btn').click();
    await expect(confirmStrip).toHaveCount(0);
    await expect(foliosList).toContainText('Published Live Folio');

    await foliosList.getByRole('button', { name: 'Delete Published Live Folio' }).click();
    await foliosList.getByTestId('folio-confirm-remove-btn').click();
    await expect(foliosList).not.toContainText('Published Live Folio');
    const undoToast = page.getByTestId('folio-undo-toast');
    await expect(undoToast).toContainText('Published Live Folio');
    await undoToast.getByTestId('folio-undo-btn').click();
    await expect(foliosList).toContainText('Published Live Folio');

    // Draft Folio soft-deletes -> chat card shows Removed + working Preview (via includeDeleted=1!) + Restore (ZERO Page not found!)
    await foliosList.getByRole('button', { name: 'Delete Inline Preview Treasury Folio' }).click();
    await expect(foliosList).not.toContainText('Inline Preview Treasury Folio');
    await expect(page.getByTestId('folio-undo-toast')).toContainText('Inline Preview Treasury Folio');
    await expect(draftCard).toContainText('Removed');
    await expect(draftCard).not.toContainText('Page not found');
    await expect(draftCard.getByTestId('folio-scaled-viewport')).toBeVisible();

    await draftCard.getByTestId('folio-card-restore-btn').click();
    await expect(draftCard.getByTestId('brief-card-open-studio')).toContainText('Open Folio');
    await expect(foliosList).toContainText('Inline Preview Treasury Folio');

    // Physically purged 404 folio shows calm Archived notice, NEVER Page not found
    await purgedCard.getByTestId('brief-card-preview-toggle').click();
    await expect(purgedCard.getByTestId('folio-archived-notice')).toContainText('Archived · no longer stored');
    await expect(purgedCard).not.toContainText('Page not found');

    await page.request.delete(`/api/pages/${single.page.id}`);
    await page.request.delete(`/api/pages/${multi.page.id}`);
    if (createdPageId) await page.request.delete(`/api/pages/${createdPageId}`);
  });

  test('executes dedicated /folio/[slug]/edit 2-pane Folio Studio, centered Share this folio dialog, live AI patch, and strict 404 ownership', async ({
    page,
    browser,
  }) => {
    await page.setViewportSize(DESKTOP);
    await mockBasicAgentMeta(page);

    await page.goto(`/${PAGE_TREASURY_WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    const createRes = await page.request.post('/api/pages', {
      headers: { 'content-type': 'application/json' },
      data: {
        templateId: 'executive-overview',
        wallets: [{ wallet: PAGE_TREASURY_WALLET, label: 'Core Treasury' }],
        title: 'Core Treasury Folio',
        sourceSessionId: 'sess-studio-resume',
      },
    });
    expect(createRes.status()).toBe(201);
    const created = (await createRes.json()) as { page: { id: string; slug: string } };
    const pageId = created.page.id;
    const slug = created.page.slug;

    await page.route('**/api/agent/sessions/sess-studio-resume', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          session: {
            id: 'sess-studio-resume',
            title: 'Treasury Session',
            updatedAt: '2026-01-02T00:00:00.000Z',
          },
          messages: [
            {
              id: 'm-1',
              role: 'assistant',
              parts: [{ type: 'text', text: 'Resumed studio thread from originating chat.' }],
            },
          ],
        }),
      });
    });

    let releasePublish!: () => void;
    const publishReleased = new Promise<void>((resolve) => {
      releasePublish = resolve;
    });
    await page.route(`**/api/pages/${pageId}/publish`, async (route) => {
      const body = (route.request().postDataJSON() ?? {}) as { visibility?: string };
      const isDraft = body.visibility === 'draft';
      if (!isDraft) {
        await publishReleased;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          slug: 'e2evivid0001',
          url: '/folio/e2evivid0001',
          cardUrl: '/folio/e2evivid0001/card',
          visibility: isDraft ? 'draft' : 'unlisted',
          publishedAt: isDraft ? null : '2026-01-02T00:00:00.000Z',
          expiresAt: isDraft ? null : '2026-02-01T00:00:00.000Z',
          revision: isDraft ? 3 : 2,
        }),
      });
    });

    const capturedContexts: Array<Record<string, unknown>> = [];
    await page.route('**/api/agent/chat', async (route) => {
      const body = route.request().postDataJSON() as { pageContext?: Record<string, unknown> };
      if (body.pageContext) capturedContexts.push(body.pageContext);

      const patchRes = await page.request.patch(`/api/pages/${pageId}`, {
        headers: { 'content-type': 'application/json' },
        data: { ops: [{ op: 'set_meta', theme: { palette: 'fade' } }] },
      });
      expect(patchRes.status()).toBe(200);
      const patched = (await patchRes.json()) as {
        page: { revision: number; spec: { title: string; blocks: Array<{ id: string; type: string; title?: string }> } };
      };

      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'x-vercel-ai-ui-message-stream': 'v1',
          'X-Agent-Session-Id': 'sess-studio-resume',
        },
        body: sseStream([
          { type: 'start', messageId: 'asst-patch-studio' },
          { type: 'start-step' },
          {
            type: 'data-ui-action',
            id: 'act-patch-studio',
            data: {
              actionId: 'act-patch-studio',
              name: 'ui_open_page_studio',
              args: { pageId, action: 'open', slug, revision: patched.page.revision },
            },
          },
          {
            type: 'data-ui-card',
            id: 'card-patch-studio',
            data: {
              cardId: 'card-patch-studio',
              cardType: 'page-draft',
              title: patched.page.spec.title,
              payload: {
                pageId,
                slug,
                revision: patched.page.revision,
                visibility: 'draft',
                title: patched.page.spec.title,
                palette: 'fade',
                walletCount: 1,
                blocks: patched.page.spec.blocks,
              },
            },
          },
          { type: 'text-start', id: 'txt-p' },
          { type: 'text-delta', id: 'txt-p', delta: 'Switched the folio palette to Fade.' },
          { type: 'text-end', id: 'txt-p' },
          { type: 'finish-step' },
          { type: 'finish', finishReason: 'stop' },
        ]),
      });
    });

    await page.goto(`/folio/${slug}/edit`);

    const canvasShell = page.getByTestId('studio-canvas-shell');
    const studioCanvas = page.getByTestId('page-studio-canvas');
    const drawer = page.getByTestId('agent-drawer');
    await expect(studioCanvas).toBeVisible();
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText('Resumed studio thread from originating chat.')).toBeVisible();

    const canvasBox = (await canvasShell.boundingBox())!;
    const drawerBox = (await drawer.boundingBox())!;
    expect(canvasBox.x).toBeLessThan(drawerBox.x);
    expect(Math.abs(canvasBox.x + canvasBox.width - drawerBox.x)).toBeLessThanOrEqual(2);
    await expectNoHorizontalOverflow(page);

    // Compact palette dropdown + inline title edit
    const paletteTrigger = studioCanvas.getByTestId('studio-palette-trigger');
    await paletteTrigger.click();
    await studioCanvas.getByTestId('studio-palette-popover').locator('button[data-palette="soft"]').click();
    const surface = studioCanvas.getByTestId('studio-preview-surface');
    await expect(surface).toHaveAttribute('data-studio-palette', 'soft');

    const titleInput = studioCanvas.getByTestId('studio-title-input');
    await titleInput.fill('Q2 Treasury Desk');
    await titleInput.press('Enter');
    await expect(surface.locator('.pb-masthead-title')).toHaveText('Q2 Treasury Desk');
    await expect(studioCanvas.getByText('Saving…')).toHaveCount(0);

    // Live AI patch updates Left Canvas to Fade and shows Viewing when side-by-side docked
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Switch palette to Fade');
    await textarea.press('Enter');
    await expect(drawer.getByText('Switched the folio palette to Fade.')).toBeVisible();
    await expect(surface).toHaveAttribute('data-studio-palette', 'fade');

    const studioCard = drawer.locator('[data-card-type="page-draft"]');
    await expect(studioCard.getByRole('button', { name: 'Viewing' })).toBeDisabled();

    expect(capturedContexts.length).toBe(1);
    const syncedDraft = capturedContexts[0].activePageDraft as {
      pageId: string;
      title: string;
      theme: { palette: string };
    };
    expect(syncedDraft.pageId).toBe(pageId);
    expect(syncedDraft.title).toBe('Q2 Treasury Desk');
    expect(syncedDraft.theme.palette).toBe('soft');

    // Publish -> width-locked busy spinner (0px width shift & 0px topbar neighbor shift) -> minimal Live topbar -> Share -> Unpublish
    const publishBtn = studioCanvas.getByTestId('studio-publish-btn');
    const askBtn = studioCanvas.getByTestId('studio-ask-toggle');
    const idlePublishBox = (await publishBtn.boundingBox())!;
    const idleAskBox = (await askBtn.boundingBox())!;
    await publishBtn.click();
    await expect(publishBtn).toHaveAttribute('data-busy', 'true');
    await expect(publishBtn.locator('.folio-busy-spinner')).toBeVisible();
    const busyPublishBox = (await publishBtn.boundingBox())!;
    const busyAskBox = (await askBtn.boundingBox())!;
    expect(Math.abs(busyPublishBox.width - idlePublishBox.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(busyAskBox.x - idleAskBox.x)).toBeLessThanOrEqual(1);
    releasePublish();
    await expect(studioCanvas.getByTestId('studio-status-badge')).toHaveText('Live');
    await expect(studioCanvas.getByRole('button', { name: 'Update' })).toHaveCount(0);

    await studioCanvas.getByTestId('studio-share-btn').click();
    const scopedDialog = canvasShell.getByTestId('share-scoped-dialog');
    await expect(scopedDialog).toBeVisible();
    await expect(scopedDialog).toContainText('Share this folio');

    const shellBox = (await canvasShell.boundingBox())!;
    const dialogBox = (await scopedDialog.boundingBox())!;
    expect(Math.abs(dialogBox.x + dialogBox.width / 2 - (shellBox.x + shellBox.width / 2))).toBeLessThanOrEqual(4);
    await expect(scopedDialog.locator('.share-preview img')).toHaveAttribute(
      'src',
      '/folio/e2evivid0001/card?card=fade',
    );

    await scopedDialog.getByTestId('studio-unpublish-btn').click();
    await expect(scopedDialog).toHaveCount(0);
    await expect(studioCanvas.getByTestId('studio-status-badge')).toHaveText('Draft');

    // Strict ownership enforcement: fresh browser context without owner cookie gets 404 on /folio/[slug]/edit
    const otherContext = await browser.newContext();
    try {
      const unauthPage = await otherContext.newPage();
      const unauthRes = await unauthPage.goto(`/folio/${slug}/edit`);
      expect(unauthRes?.status()).toBe(404);
    } finally {
      await otherContext.close();
    }

    await page.request.delete(`/api/pages/${pageId}`);
  });

  test('supports Mobile 390px /chat, /chat/[id], single-row Folio card footer, scaled inline preview, and /folio/[slug]/edit with 0px overflow', async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE);

    // 1. Mobile /chat -> real persistence to /chat/[id] + reload with 0px horizontal overflow
    await page.goto('/chat');
    const mobileWorkspace = page.getByTestId('chat-workspace');
    await expect(mobileWorkspace).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const mobileChatInput = mobileWorkspace.getByRole('textbox', { name: 'Ask Assistant' });
    await mobileChatInput.fill('Mobile standalone prompt');
    await mobileChatInput.press('Enter');
    await expect(
      mobileWorkspace.getByText('Persisted reply for: Mobile standalone prompt'),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/chat\/[^/?#]+$/);
    await page.reload();
    await expect(
      page.getByTestId('chat-workspace').getByText('Persisted reply for: Mobile standalone prompt'),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 2. Mobile /chat inline scaled Folio preview & single-row footer
    let createdPageId = '';
    let createdSlug = '';
    await page.route('**/api/agent/chat', async (route) => {
      const createRes = await page.request.post('/api/pages', {
        headers: { 'content-type': 'application/json' },
        data: {
          templateId: 'executive-overview',
          wallets: [{ wallet: PAGE_TREASURY_WALLET, label: 'Core Treasury' }],
          title: 'Mobile Treasury Folio',
        },
      });
      expect(createRes.status()).toBe(201);
      const created = (await createRes.json()) as {
        page: {
          id: string;
          slug: string;
          spec: { blocks: Array<{ id: string; type: string; title?: string }> };
        };
      };
      createdPageId = created.page.id;
      createdSlug = created.page.slug;

      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'x-vercel-ai-ui-message-stream': 'v1',
          'X-Agent-Session-Id': 'sess-mob-v6',
        },
        body: sseStream([
          { type: 'start', messageId: 'asst-mob-v6' },
          { type: 'start-step' },
          {
            type: 'data-ui-action',
            id: 'act-mob-folio',
            data: {
              actionId: 'act-mob-folio',
              name: 'ui_open_page_studio',
              args: { pageId: createdPageId, action: 'open', slug: created.page.slug, revision: 1 },
            },
          },
          {
            type: 'data-ui-card',
            id: 'card-mob-draft',
            data: {
              cardId: 'card-mob-draft',
              cardType: 'page-draft',
              title: 'Mobile Treasury Folio',
              payload: {
                pageId: createdPageId,
                slug: created.page.slug,
                revision: 1,
                visibility: 'draft',
                title: 'Mobile Treasury Folio',
                palette: 'vivid',
                walletCount: 1,
                blocks: created.page.spec.blocks,
              },
            },
          },
          { type: 'text-start', id: 'txt-m1' },
          { type: 'text-delta', id: 'txt-m1', delta: 'Built your mobile treasury folio.' },
          { type: 'text-end', id: 'txt-m1' },
          { type: 'finish-step' },
          { type: 'finish', finishReason: 'stop' },
        ]),
      });
    });

    await page.goto('/chat');
    const ws = page.getByTestId('chat-workspace');
    const textarea = ws.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Create a treasury folio');
    await textarea.press('Enter');

    await expect(ws.getByText('Built your mobile treasury folio.')).toBeVisible();
    const mobCard = ws.locator('[data-card-type="page-draft"]');
    await expect(mobCard.getByTestId('folio-scaled-viewport')).toBeVisible();
    await expectSingleRowFooter(mobCard);
    await expectNoHorizontalOverflow(page);

    // Collapsed state on 390px mobile ALSO stays strictly single-row!
    await mobCard.getByTestId('brief-card-preview-toggle').click();
    await expectSingleRowFooter(mobCard);

    // 3. Dedicated /folio/[slug]/edit on Mobile 390px
    await page.goto(`/folio/${createdSlug}/edit`);
    const studioCanvas = page.getByTestId('page-studio-canvas');
    await expect(studioCanvas).toBeVisible();
    await expect(studioCanvas.getByTestId('studio-preview-surface').locator('.stage .lead h1')).toContainText('$');
    await expectNoHorizontalOverflow(page);

    await studioCanvas.getByTestId('studio-ask-toggle').click();
    const mobileDrawer = page.getByTestId('agent-drawer');
    await expect(mobileDrawer).toBeVisible();
    await expectNoHorizontalOverflow(page);

    if (createdPageId) {
      await page.request.delete(`/api/pages/${createdPageId}`);
    }
  });

  test('deduplicates raw 0x masthead address and provides host-identical click-to-copy feedback on named and raw wallets', async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await mockBasicAgentMeta(page);

    // Intercept clipboard writes deterministically to verify exact 42-char canonical 0x address is copied.
    await page.addInitScript(() => {
      const writes: string[] = [];
      (window as unknown as { __copiedTexts?: string[] }).__copiedTexts = writes;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            writes.push(text);
          },
        },
      });
    });

    // 1. Raw 0x wallet even when an address-like label is submitted renders short address ONCE with click-to-copy button
    const rawRes = await page.request.post('/api/pages', {
      headers: { 'content-type': 'application/json' },
      data: {
        templateId: 'executive-overview',
        wallets: [{ wallet: PAGE_TREASURY_WALLET, label: '0x0000...2e05' }],
        title: 'Raw Wallet Folio',
        theme: { palette: 'blend', colorMode: 'auto' },
      },
    });
    expect(rawRes.status()).toBe(201);
    const rawPage = ((await rawRes.json()) as { page: { id: string; slug: string } }).page;

    await page.goto(`/folio/${rawPage.slug}/edit`);
    const rawSurface = page.getByTestId('studio-preview-surface');
    await expect(rawSurface.locator('.lead-top')).toBeVisible();
    await expect(rawSurface.locator('.lead-top .ens-name')).toHaveCount(0);

    const rawCopyBtn = rawSurface.locator('.lead-top button.addr');
    await expect(rawCopyBtn).toHaveCount(1);
    await expect(rawCopyBtn).toHaveText('0x0000…2e05');
    await expect(rawCopyBtn.locator('.icon-copy')).toBeVisible();
    await rawCopyBtn.click();
    await expect(rawCopyBtn).toHaveClass(/\bcopied\b/);
    await expect(rawSurface.locator('.lead-top .sr-status')).toHaveText('Address copied');

    const copiedRaw = await page.evaluate(
      () => (window as unknown as { __copiedTexts?: string[] }).__copiedTexts ?? [],
    );
    expect(copiedRaw).toContain(PAGE_TREASURY_WALLET);

    // 2. Named wallet renders identity badge + click-to-copy short address matching host /[address]
    const namedRes = await page.request.post('/api/pages', {
      headers: { 'content-type': 'application/json' },
      data: {
        templateId: 'executive-overview',
        wallets: [{ wallet: PAGE_TREASURY_WALLET, label: 'Core Treasury' }],
        title: 'Named Treasury Folio',
        theme: { palette: 'vivid', colorMode: 'auto' },
      },
    });
    expect(namedRes.status()).toBe(201);
    const namedPage = ((await namedRes.json()) as { page: { id: string; slug: string } }).page;

    await page.goto(`/folio/${namedPage.slug}/edit`);
    const namedSurface = page.getByTestId('studio-preview-surface');
    await expect(namedSurface.locator('.lead-top .ens-name')).toHaveText('Core Treasury');
    const namedCopyBtn = namedSurface.locator('.lead-top button.addr');
    await expect(namedCopyBtn).toHaveCount(1);
    await expect(namedCopyBtn).toHaveText('0x0000…2e05');
    await expect(namedCopyBtn.locator('.icon-copy')).toBeVisible();
    await namedCopyBtn.click();
    await expect(namedCopyBtn).toHaveClass(/\bcopied\b/);

    await page.request.delete(`/api/pages/${rawPage.id}`);
    await page.request.delete(`/api/pages/${namedPage.id}`);
  });

  test('executes Scheme A Folios dual-entry navigation: cross-session locate, same-session locate without refetch, hover Open/Delete, and null-session fallback', async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await mockBasicAgentMeta(page);

    // Spy on window.open so null-session fallback can be asserted deterministically without popup flakiness.
    await page.addInitScript(() => {
      const opened: Array<{ url: string; target?: string; features?: string }> = [];
      (window as unknown as { __openedTabs?: typeof opened }).__openedTabs = opened;
      window.open = ((url?: string | URL, target?: string, features?: string) => {
        opened.push({ url: String(url ?? ''), target, features });
        return null;
      }) as typeof window.open;
    });

    await page.goto('/chat');

    // Seed 3 Folios: two bound to different sessions, plus one standalone/cloned Folio with sourceSessionId: null
    const alphaRes = await page.request.post('/api/pages', {
      headers: { 'content-type': 'application/json' },
      data: {
        templateId: 'executive-overview',
        wallets: [{ wallet: PAGE_TREASURY_WALLET, label: 'Core Treasury' }],
        title: 'Folio Alpha Locate',
        theme: { palette: 'vivid', colorMode: 'auto' },
        sourceSessionId: 'sess-alpha-locate',
      },
    });
    expect(alphaRes.status()).toBe(201);
    const alphaPage = ((await alphaRes.json()) as { page: { id: string; slug: string; spec: { blocks: unknown[] } } }).page;

    const betaRes = await page.request.post('/api/pages', {
      headers: { 'content-type': 'application/json' },
      data: {
        templateId: 'defi-risk-audit',
        wallets: [{ wallet: PAGE_TREASURY_WALLET, label: 'Core Treasury' }],
        title: 'Folio Beta Locate',
        theme: { palette: 'soft', colorMode: 'auto' },
        sourceSessionId: 'sess-beta-locate',
      },
    });
    expect(betaRes.status()).toBe(201);
    const betaPage = ((await betaRes.json()) as { page: { id: string; slug: string; spec: { blocks: unknown[] } } }).page;

    const orphanRes = await page.request.post('/api/pages', {
      headers: { 'content-type': 'application/json' },
      data: {
        templateId: 'executive-overview',
        wallets: [{ wallet: PAGE_TREASURY_WALLET, label: 'Core Treasury' }],
        title: 'Cloned Orphan Folio',
        theme: { palette: 'blend', colorMode: 'auto' },
      },
    });
    expect(orphanRes.status()).toBe(201);
    const orphanPage = ((await orphanRes.json()) as { page: { id: string; slug: string } }).page;

    let alphaSessionFetches = 0;
    const longFiller =
      'Detailed treasury monitoring commentary paragraph covering multi-chain liquidity deployment, stablecoin buffers, collateral utilization, and historical yield stability across Ethereum, Arbitrum, and Base. '.repeat(
        6,
      );

    await page.route('**/api/agent/sessions/sess-alpha-locate', async (route) => {
      alphaSessionFetches += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          session: {
            id: 'sess-alpha-locate',
            title: 'Alpha session',
            updatedAt: new Date().toISOString(),
          },
          messages: [
            {
              id: 'alpha-u1',
              role: 'user',
              parts: [{ type: 'text', text: 'Build Folio Alpha Locate' }],
            },
            {
              id: 'alpha-a1',
              role: 'assistant',
              parts: [
                {
                  type: 'data-ui-card',
                  id: 'alpha-card-1',
                  data: {
                    cardId: 'alpha-card-1',
                    cardType: 'page-draft',
                    title: 'Folio Alpha Locate',
                    payload: {
                      pageId: alphaPage.id,
                      slug: alphaPage.slug,
                      revision: 1,
                      visibility: 'draft',
                      title: 'Folio Alpha Locate',
                      palette: 'vivid',
                      walletCount: 1,
                      blocks: alphaPage.spec.blocks,
                    },
                  },
                },
                { type: 'text', text: 'Built Folio Alpha Locate for Core Treasury.' },
              ],
            },
            // Several long follow-up messages below the Folio card so stick-to-bottom would hide the card if not suppressed!
            { id: 'alpha-u2', role: 'user', parts: [{ type: 'text', text: 'Walk through Aave risk.' }] },
            { id: 'alpha-a2', role: 'assistant', parts: [{ type: 'text', text: longFiller }] },
            { id: 'alpha-u3', role: 'user', parts: [{ type: 'text', text: 'What about Base liquidity?' }] },
            { id: 'alpha-a3', role: 'assistant', parts: [{ type: 'text', text: longFiller }] },
            { id: 'alpha-u4', role: 'user', parts: [{ type: 'text', text: 'Summarize weekly rebalance.' }] },
            { id: 'alpha-a4', role: 'assistant', parts: [{ type: 'text', text: longFiller }] },
          ],
        }),
      });
    });

    await page.route('**/api/agent/sessions/sess-beta-locate', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          session: {
            id: 'sess-beta-locate',
            title: 'Beta session',
            updatedAt: new Date().toISOString(),
          },
          messages: [
            {
              id: 'beta-u1',
              role: 'user',
              parts: [{ type: 'text', text: 'Build Folio Beta Locate' }],
            },
            {
              id: 'beta-a1',
              role: 'assistant',
              parts: [
                {
                  type: 'data-ui-card',
                  id: 'beta-card-1',
                  data: {
                    cardId: 'beta-card-1',
                    cardType: 'page-draft',
                    title: 'Folio Beta Locate',
                    payload: {
                      pageId: betaPage.id,
                      slug: betaPage.slug,
                      revision: 1,
                      visibility: 'draft',
                      title: 'Folio Beta Locate',
                      palette: 'soft',
                      walletCount: 1,
                      blocks: betaPage.spec.blocks,
                    },
                  },
                },
                { type: 'text', text: 'Built Folio Beta Locate.' },
              ],
            },
          ],
        }),
      });
    });

    await page.reload();
    const workspace = page.getByTestId('chat-workspace');
    const sidebar = workspace.getByTestId('workspace-sidebar');
    const foliosTab = sidebar.getByTestId('workspace-tab-folios');
    await foliosTab.click();
    const foliosList = sidebar.getByTestId('workspace-folios-list');

    // 1. Cross-session Folio row click switches URL to /chat/sess-alpha-locate, keeps Folios tab active, locates & expands card, pulses highlight
    const alphaRow = foliosList.locator('.agent-brief-item', { hasText: 'Folio Alpha Locate' });
    await alphaRow.locator('button.agent-page-select').click();
    await expect(page).toHaveURL(/\/chat\/sess-alpha-locate$/);
    await expect(foliosTab).toHaveAttribute('aria-selected', 'true');
    await expect(alphaRow).toHaveAttribute('data-active', 'true');
    expect(alphaSessionFetches).toBe(1);

    const alphaCard = workspace.locator(`[data-folio-card-id="${alphaPage.id}"]`);
    await expect(alphaCard).toBeVisible();
    await expect(alphaCard).toHaveAttribute('data-highlighted', 'true');
    await expect(alphaCard.getByTestId('folio-scaled-viewport')).toBeVisible();
    // Confirm card sits cleanly in viewport (stick-to-bottom did NOT pull viewport past it to the bottom!)
    await expect
      .poll(async () => {
        const box = await alphaCard.boundingBox();
        const bodyBox = await workspace.locator('.agent-body').boundingBox();
        return Boolean(
          box && bodyBox && box.y < bodyBox.y + bodyBox.height && box.y + box.height > bodyBox.y,
        );
      })
      .toBe(true);

    // 2. Same-session Folio click locates, re-expands, and re-highlights WITHOUT refetching session history!
    await alphaCard.getByTestId('brief-card-preview-toggle').click();
    await expect(alphaCard.getByTestId('brief-inline-preview')).toHaveCount(0);
    await workspace.locator('.agent-body').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await alphaRow.locator('button.agent-page-select').click();
    expect(alphaSessionFetches).toBe(1);
    await expect(alphaCard.getByTestId('folio-scaled-viewport')).toBeVisible();
    await expect(alphaCard).toHaveAttribute('data-highlighted', 'true');

    // 3. Sequential Folio browsing (Alpha -> Beta) stays on Folios tab and locates Beta cleanly
    const betaRow = foliosList.locator('.agent-brief-item', { hasText: 'Folio Beta Locate' });
    await betaRow.locator('button.agent-page-select').click();
    await expect(page).toHaveURL(/\/chat\/sess-beta-locate$/);
    await expect(foliosTab).toHaveAttribute('aria-selected', 'true');
    await expect(betaRow).toHaveAttribute('data-active', 'true');
    const betaCard = workspace.locator(`[data-folio-card-id="${betaPage.id}"]`);
    await expect(betaCard.getByTestId('folio-scaled-viewport')).toBeVisible();
    await expect(betaCard).toHaveAttribute('data-highlighted', 'true');

    // 4. Hovering a Folio row reveals both Open-in-new-tab (href=/folio/<slug>/edit target=_blank) AND Delete icon
    await betaRow.hover();
    const betaOpen = betaRow.getByRole('link', { name: 'Open Folio in new tab' });
    await expect(betaOpen).toBeVisible();
    await expect(betaOpen).toHaveAttribute('href', `/folio/${betaPage.slug}/edit`);
    await expect(betaOpen).toHaveAttribute('target', '_blank');
    await expect(betaRow.getByRole('button', { name: 'Delete Folio Beta Locate' })).toBeVisible();

    // 5. Clicking a Folio with sourceSessionId: null cleanly falls back to opening /folio/<slug>/edit in a new tab
    const orphanRow = foliosList.locator('.agent-brief-item', { hasText: 'Cloned Orphan Folio' });
    await orphanRow.locator('button.agent-page-select').click();
    const openedTabs = await page.evaluate(
      () =>
        (window as unknown as { __openedTabs?: Array<{ url: string; target?: string }> })
          .__openedTabs ?? [],
    );
    expect(openedTabs).toContainEqual(
      expect.objectContaining({
        url: `/folio/${orphanPage.slug}/edit`,
        target: '_blank',
      }),
    );

    await page.request.delete(`/api/pages/${alphaPage.id}`);
    await page.request.delete(`/api/pages/${betaPage.id}`);
    await page.request.delete(`/api/pages/${orphanPage.id}`);
  });

  test('renders v8 composable Folio blocks, scoped KPIs, and span:"half" 2-column pairing on desktop and 1-column stack on 390px mobile', async ({
    page,
  }) => {
    const createRes = await page.request.post('/api/pages', {
      data: {
        spec: {
          schemaVersion: 1,
          title: 'Treasury Risk & Market Desk',
          subtitle: 'Live capital posture, threshold guardrails, recent flows, and core benchmarks.',
          theme: { palette: 'vivid', colorMode: 'auto' },
          wallets: [{ id: 'w1', address: PAGE_TREASURY_WALLET, label: 'Treasury Desk' }],
          hero: { mode: 'value', scope: 'primary', showCurve: true },
          blocks: [
            { id: 'strata', type: 'chain-strata', walletId: 'all', variant: 'layers' },
            {
              id: 'kpis',
              type: 'kpi-strip',
              title: 'Scoped Desk Metrics',
              walletId: 'all',
              metrics: [
                'total_net_worth',
                { metric: 'filtered_value', label: 'Aave Exposure', protocol: 'Aave' },
                { metric: 'filtered_share', label: 'ETH Family Share', category: 'eth' },
                { metric: 'lowest_health_factor', label: 'Lowest HF' },
              ],
            },
            {
              id: 'alloc_cat',
              type: 'allocation-breakdown',
              title: 'Asset Categories',
              walletId: 'all',
              groupBy: 'category',
              display: 'bars',
              topN: 6,
              span: 'half',
            },
            {
              id: 'rules',
              type: 'watchlist-rules',
              title: 'Policy Guardrails',
              span: 'half',
              rules: [
                {
                  id: 'hf_floor',
                  label: 'Minimum Aave health factor',
                  metric: 'lowest_health_factor',
                  protocol: 'Aave',
                  op: '>=',
                  target: 1.6,
                  severity: 'critical',
                },
                {
                  id: 'stable_reserve',
                  label: 'Stablecoin reserve share',
                  metric: 'stablecoin_share',
                  op: '>=',
                  target: 20,
                  severity: 'warn',
                },
                {
                  id: 'debt_ceiling',
                  label: 'Total DeFi debt ceiling',
                  metric: 'total_debt',
                  op: '<=',
                  target: 25_000,
                  severity: 'warn',
                },
              ],
            },
            {
              id: 'activity',
              type: 'activity-feed',
              title: 'Recent Treasury Flows',
              walletId: 'w1',
              limit: 6,
              span: 'half',
            },
            {
              id: 'bench',
              type: 'market-benchmark',
              title: 'Core Benchmarks',
              symbols: ['ETH', 'BTC', 'SOL', 'AAVE'],
              includeTrend: true,
              span: 'half',
            },
            {
              id: 'stables_ledger',
              type: 'holdings-table',
              title: 'Stablecoin Reserves',
              walletId: 'all',
              category: 'stablecoin',
              sortBy: 'usd',
              limit: 8,
            },
          ],
        },
      },
    });
    expect(createRes.status()).toBe(201);
    const created = (await createRes.json()) as { page: { id: string; slug: string } };

    try {
      // 1. Verify API preview resolution + live editor canvas on created custom draft
      const previewRes = await page.request.get(
        `/api/pages/${created.page.id}?includePreview=1`,
      );
      expect(previewRes.status()).toBe(200);
      const previewBody = (await previewRes.json()) as {
        previewData: { blocks: Array<{ type: string; id: string }> };
      };
      expect(previewBody.previewData.blocks.map((b) => b.type)).toEqual([
        'chain-strata',
        'kpi-strip',
        'allocation-breakdown',
        'watchlist-rules',
        'activity-feed',
        'market-benchmark',
        'holdings-table',
      ]);

      // 2. Desktop 1440px public /folio/e2ev8blocks1: verify all 4 new blocks + scoped KPIs + strict side-by-side 2-column pairing
      await page.setViewportSize(DESKTOP);
      await page.goto('/folio/e2ev8blocks1');

      await expect(page.getByText('Aave Exposure')).toBeVisible();
      await expect(page.getByText('ETH Family Share')).toBeVisible();
      await expect(page.getByTestId('allocation-bars-alloc_cat')).toBeVisible();
      await expect(page.getByTestId('watchlist-rules-rules')).toBeVisible();
      await expect(page.getByTestId('market-benchmark-bench')).toBeVisible();
      // Verify all 4 Core Benchmarks (ETH, BTC, SOL, AAVE) render real token logo <img> elements (no text monograms)
      await expect(
        page.getByTestId('market-benchmark-bench').locator('img.agent-card-logo'),
      ).toHaveCount(4);
      await expect(page.locator('[data-block-id="activity"] .pb-activity-row').first()).toBeVisible();
      await expect(
        page.locator('[data-block-id="activity"] .pb-tx-corner-chain').first(),
      ).toBeVisible();
      await expect(page.locator('[data-block-id="stables_ledger"]')).toContainText('USDC');
      await expect(page.locator('[data-block-id="stables_ledger"]')).not.toContainText('WBTC');

      const pairRows = page.getByTestId('pb-pair-row');
      await expect(pairRows).toHaveCount(2);

      for (let i = 0; i < 2; i += 1) {
        const pair = pairRows.nth(i);
        const children = pair.locator('> section.pb-block-compact');
        await expect(children).toHaveCount(2);
        const leftBox = (await children.nth(0).boundingBox())!;
        const rightBox = (await children.nth(1).boundingBox())!;
        expect(leftBox.x + leftBox.width).toBeLessThan(rightBox.x);
        expect(Math.abs(leftBox.y - rightBox.y)).toBeLessThanOrEqual(2);
      }
      await expectNoHorizontalOverflow(page);

      // 3. Mobile 390px: verify 2-column pair rows stack cleanly into 1 column with 0px horizontal overflow
      await page.setViewportSize(MOBILE);
      for (let i = 0; i < 2; i += 1) {
        const pair = pairRows.nth(i);
        const children = pair.locator('> section.pb-block-compact');
        const topBox = (await children.nth(0).boundingBox())!;
        const bottomBox = (await children.nth(1).boundingBox())!;
        expect(topBox.y + topBox.height).toBeLessThan(bottomBox.y);
      }
      await expectNoHorizontalOverflow(page);
    } finally {
      await page.request.delete(`/api/pages/${created.page.id}`);
    }
  });

  test('renders /chat optical-center empty landing, docks composer with identical width on send, and restores landing on + New chat', async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await mockBasicAgentMeta(page);
    await page.route('**/api/agent/sessions?*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ sessions: [] }),
      });
    });
    await page.route('**/api/agent/chat', async (route) => {
      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'x-vercel-ai-ui-message-stream': 'v1',
          'X-Agent-Session-Id': 'sess-v9-dock',
        },
        body: sseStream([
          { type: 'start', messageId: 'asst-v9-dock' },
          { type: 'start-step' },
          { type: 'text-start', id: 'txt-v9-dock' },
          { type: 'text-delta', id: 'txt-v9-dock', delta: 'Vitalik holds ETH and stablecoins across Ethereum and Base.' },
          { type: 'text-end', id: 'txt-v9-dock' },
          { type: 'finish-step' },
          { type: 'finish', finishReason: 'stop' },
        ]),
      });
    });

    await page.goto('/chat');
    const workspace = page.getByTestId('chat-workspace');
    const stage = workspace.locator('.agent-chat-stream-shell');
    const head = workspace.getByTestId('chat-landing-head');
    const composerBox = workspace.locator('.agent-composer-box');
    const starters = workspace.getByTestId('agent-suggested-prompts');

    const headline = workspace.getByTestId('agent-landing-headline');
    const initialHeadlineText = (await headline.textContent())?.trim() ?? '';
    expect(initialHeadlineText.length).toBeGreaterThan(0);
    await expect(starters.locator('button')).toHaveCount(4);

    // Sharp Swiss architectural geometry: crisp 2px corners, zero blurred drop shadow on composer & controls
    const composerStyle = await composerBox.evaluate((el) => {
      const s = getComputedStyle(el);
      return { radius: s.borderRadius, shadow: s.boxShadow };
    });
    expect(composerStyle.radius).toBe('2px');
    expect(composerStyle.shadow).toBe('none');
    const sendBtnRadius = await workspace.locator('.agent-send-btn').evaluate(
      (el) => getComputedStyle(el).borderRadius,
    );
    expect(sendBtnRadius).toBe('2px');
    const starterRadius = await starters.locator('button').first().evaluate(
      (el) => getComputedStyle(el).borderRadius,
    );
    expect(starterRadius).toBe('2px');

    const stageBox = (await stage.boundingBox())!;
    const headBox = (await head.boundingBox())!;
    const beforeBox = (await composerBox.boundingBox())!;
    const startersBox = (await starters.boundingBox())!;

    // Row 1 headline sits above Row 2 composer; Row 3 starters sit below Row 2 composer
    expect(headBox.y + headBox.height).toBeLessThanOrEqual(beforeBox.y + 1);
    expect(beforeBox.y + beforeBox.height).toBeLessThanOrEqual(startersBox.y + 1);

    // Composer sits calmly near optical center of stage (~38%-52% of stage height, never pinned at bottom)
    const composerCenterRatio = (beforeBox.y + beforeBox.height / 2 - stageBox.y) / stageBox.height;
    expect(composerCenterRatio).toBeGreaterThan(0.35);
    expect(composerCenterRatio).toBeLessThan(0.55);
    await expectNoHorizontalOverflow(page);

    // Submit message #1 -> composer docks to bottom with exact same horizontal width & x-alignment
    const textarea = workspace.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Analyze vitalik.eth');
    await textarea.press('Enter');

    await expect(workspace).toContainText('Vitalik holds ETH and stablecoins across Ethereum and Base.');
    await expect(head).toHaveCount(0);
    await expect(starters).toHaveCount(0);
    await expect(page).toHaveURL(/\/chat\/sess-v9-dock$/);

    // Wait for 260ms FLIP dock transform to settle before asserting final docked geometry
    await expect(async () => {
      const afterBox = (await composerBox.boundingBox())!;
      expect(afterBox.y).toBeGreaterThan(beforeBox.y + 180);
      expect(Math.abs(afterBox.width - beforeBox.width)).toBeLessThanOrEqual(1);
      expect(Math.abs(afterBox.x - beforeBox.x)).toBeLessThanOrEqual(1);
    }).toPass();

    // Clicking + New chat restores /chat, rotates the landing headline, and returns composer to optical center
    await workspace.getByRole('button', { name: 'New chat' }).click();
    await expect(page).toHaveURL(/\/chat$/);
    await expect(head).toBeVisible();
    const rotatedHeadlineText = (await headline.textContent())?.trim() ?? '';
    expect(rotatedHeadlineText.length).toBeGreaterThan(0);
    expect(rotatedHeadlineText).not.toBe(initialHeadlineText);
    await expect(starters.locator('button')).toHaveCount(4);
    const restoredBox = (await composerBox.boundingBox())!;
    expect(Math.abs(restoredBox.y - beforeBox.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(restoredBox.width - beforeBox.width)).toBeLessThanOrEqual(1);
  });

  test('enforces mutually exclusive 3-stage streaming indicators (Stage A dot -> Stage B working -> Stage C cursor -> idle)', async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.addInitScript(() => {
      const win = window as unknown as {
        __v9Queue?: string[];
        __v9Closed?: boolean;
        __v9Controller?: ReadableStreamDefaultController<Uint8Array> | null;
        __v9Push?: (chunks: Array<Record<string, unknown>>) => void;
        __v9Close?: () => void;
      };
      const encoder = new TextEncoder();
      win.__v9Queue = [];
      win.__v9Closed = false;
      win.__v9Controller = null;
      win.__v9Push = (chunks) => {
        const payload = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('');
        if (win.__v9Controller) {
          win.__v9Controller.enqueue(encoder.encode(payload));
        } else {
          win.__v9Queue!.push(payload);
        }
      };
      win.__v9Close = () => {
        const done = 'data: [DONE]\n\n';
        if (win.__v9Controller) {
          win.__v9Controller.enqueue(encoder.encode(done));
          win.__v9Controller.close();
          win.__v9Controller = null;
        } else {
          win.__v9Queue!.push(done);
          win.__v9Closed = true;
        }
      };
      const origFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.includes('/api/agent/chat')) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              win.__v9Controller = controller;
              while (win.__v9Queue && win.__v9Queue.length > 0) {
                controller.enqueue(encoder.encode(win.__v9Queue.shift()!));
              }
              if (win.__v9Closed) {
                controller.close();
                win.__v9Controller = null;
              }
            },
          });
          return new Response(stream, {
            status: 200,
            headers: {
              'Content-Type': 'text/event-stream',
              'x-vercel-ai-ui-message-stream': 'v1',
              'X-Agent-Session-Id': 'sess-v9-stream',
            },
          });
        }
        return origFetch(input, init);
      };
    });

    await mockBasicAgentMeta(page);
    await page.route('**/api/agent/sessions?*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ sessions: [] }),
      });
    });

    await page.goto('/chat');
    const workspace = page.getByTestId('chat-workspace');
    const headerSparkle = workspace.locator('.agent-header svg[data-assistant-icon="sparkles"]');
    await expect(headerSparkle).toBeVisible();
    await expect(headerSparkle).toHaveAttribute('data-active', 'false');
    await expect(headerSparkle).not.toHaveClass(/is-streaming/);
    await expect(headerSparkle.locator('linearGradient stop')).toHaveCount(3);

    const textarea = workspace.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Check ETH price and holdings');
    await textarea.press('Enter');

    // Stage A: 10px pulsing monochrome dot + breathing Strata AssistantSparkle immediately before first SSE chunk
    await expect(headerSparkle).toHaveAttribute('data-active', 'true');
    await expect(headerSparkle).toHaveClass(/is-streaming/);
    const waitDot = workspace.getByTestId('agent-stream-dot');
    await expect(waitDot).toBeVisible();
    await expect(workspace.locator('.agent-step-pulse-dot')).toHaveCount(0);
    await expect(workspace.locator('.agent-md[data-streaming="true"]')).toHaveCount(0);
    const stageADotMetrics = await waitDot.locator('.agent-stream-dot').evaluate((el) => {
      const s = getComputedStyle(el);
      return { w: s.width, h: s.height, radius: s.borderRadius };
    });
    expect(stageADotMetrics.w).toBe('10px');
    expect(stageADotMetrics.h).toBe('10px');
    expect(stageADotMetrics.radius).toBe('50%');

    // Stage B: active tool step shows unified 6px dot and clears Stage A dot
    await page.evaluate(() => {
      const win = window as unknown as { __v9Push: (c: Array<Record<string, unknown>>) => void };
      win.__v9Push([
        { type: 'start', messageId: 'asst-v9-stream' },
        { type: 'start-step' },
        {
          type: 'tool-input-available',
          toolCallId: 'tc-v9-price',
          toolName: 'get_token_price',
          input: { query: 'ETH' },
        },
      ]);
    });
    await expect(workspace.getByTestId('agent-tools-live')).toBeVisible();
    await expect(workspace.locator('.agent-step-pulse-dot')).toHaveCount(1);
    await expect(waitDot).toHaveCount(0);
    await expect(workspace.locator('.agent-md[data-streaming="true"]')).toHaveCount(0);

    // Post-tool before prose: Stage A dot returns while Stage B disappears
    await page.evaluate(() => {
      const win = window as unknown as { __v9Push: (c: Array<Record<string, unknown>>) => void };
      win.__v9Push([
        {
          type: 'tool-output-available',
          toolCallId: 'tc-v9-price',
          output: { symbol: 'ETH', priceUsd: 3120 },
        },
        { type: 'finish-step' },
      ]);
    });
    await expect(workspace.getByTestId('agent-activity-trace')).toBeVisible();
    await expect(waitDot).toBeVisible();
    await expect(workspace.locator('.agent-step-pulse-dot')).toHaveCount(0);

    // Stage C: streaming markdown prose activates pure CSS 7px trailing cursor and clears Stage A dot
    await page.evaluate(() => {
      const win = window as unknown as { __v9Push: (c: Array<Record<string, unknown>>) => void };
      win.__v9Push([
        { type: 'start-step' },
        { type: 'text-start', id: 'txt-v9-stream' },
        { type: 'text-delta', id: 'txt-v9-stream', delta: 'ETH trades at $3,120 with steady spot depth' },
      ]);
    });
    const streamingMd = workspace.locator('.agent-md[data-streaming="true"]');
    await expect(streamingMd).toBeVisible();
    await expect(waitDot).toHaveCount(0);
    await expect(workspace.locator('.agent-step-pulse-dot')).toHaveCount(0);
    const cursorStyle = await streamingMd.locator('> p:last-child').evaluate((el) => {
      const after = getComputedStyle(el, '::after');
      return { content: after.content, width: after.width, height: after.height, radius: after.borderRadius };
    });
    expect(cursorStyle.content).not.toBe('none');
    expect(cursorStyle.width).toBe('2px');
    expect(Number.parseFloat(cursorStyle.height)).toBeGreaterThanOrEqual(12);
    expect(cursorStyle.radius).toBe('1px');

    // Finish -> idle: all streaming dots and trailing cursor clear cleanly
    await page.evaluate(() => {
      const win = window as unknown as {
        __v9Push: (c: Array<Record<string, unknown>>) => void;
        __v9Close: () => void;
      };
      win.__v9Push([
        { type: 'text-end', id: 'txt-v9-stream' },
        { type: 'finish-step' },
        { type: 'finish', finishReason: 'stop' },
      ]);
      win.__v9Close();
    });
    await expect(workspace.locator('.agent-md[data-streaming="true"]')).toHaveCount(0);
    await expect(waitDot).toHaveCount(0);
    await expect(workspace.locator('.agent-step-pulse-dot')).toHaveCount(0);
    await expect(headerSparkle).toHaveAttribute('data-active', 'false');
    await expect(headerSparkle).not.toHaveClass(/is-streaming/);
    await expect(workspace.locator('.agent-md')).toContainText('ETH trades at $3,120 with steady spot depth');
  });

  test('keeps mobile 390px /chat composer thumb-reachable at bottom with calm empty landing and 0px overflow', async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE);
    await mockBasicAgentMeta(page);
    await page.route('**/api/agent/sessions?*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ sessions: [] }),
      });
    });
    await page.route('**/api/agent/chat', async (route) => {
      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'x-vercel-ai-ui-message-stream': 'v1',
          'X-Agent-Session-Id': 'sess-v9-mobile',
        },
        body: sseStream([
          { type: 'start', messageId: 'asst-v9-mob' },
          { type: 'start-step' },
          { type: 'text-start', id: 'txt-v9-mob' },
          { type: 'text-delta', id: 'txt-v9-mob', delta: 'ETH is trading cleanly at $3,120.' },
          { type: 'text-end', id: 'txt-v9-mob' },
          { type: 'finish-step' },
          { type: 'finish', finishReason: 'stop' },
        ]),
      });
    });

    await page.goto('/chat');
    const workspace = page.getByTestId('chat-workspace');
    const head = workspace.getByTestId('chat-landing-head');
    const starters = workspace.getByTestId('agent-suggested-prompts');
    const composer = workspace.getByTestId('agent-composer');

    await expect(head).toBeVisible();
    await expect(starters.locator('button')).toHaveCount(4);

    const headBox = (await head.boundingBox())!;
    const startersBox = (await starters.boundingBox())!;
    const composerBox = (await composer.boundingBox())!;

    // On mobile (< 720px), headline + starters sit calmly above the bottom-anchored composer
    expect(headBox.y + headBox.height).toBeLessThanOrEqual(startersBox.y + 1);
    expect(startersBox.y + startersBox.height).toBeLessThanOrEqual(composerBox.y + 1);
    expect(composerBox.y + composerBox.height).toBeGreaterThanOrEqual(MOBILE.height - 2);
    await expectNoHorizontalOverflow(page);

    // Tapping a starter submits and keeps 0px horizontal overflow
    await starters.locator('button').last().click();
    await expect(workspace).toContainText('ETH is trading cleanly at $3,120.');
    await expectNoHorizontalOverflow(page);
  });
});
