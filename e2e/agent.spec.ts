import { expect, test, type Page } from '@playwright/test';
import { WALLET } from './fixture';

function sseStream(chunks: Array<Record<string, unknown>>): string {
  return `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`;
}

async function mockAgentEndpoints(
  page: Page,
  options?: {
    chatChunks?: Array<Record<string, unknown>>;
    historySession?: { id: string; title: string; messages: unknown[] };
    onChatRequest?: (body: Record<string, unknown>) => void;
  },
) {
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
    const list = options?.historySession
      ? [
          {
            id: options.historySession.id,
            ownerUserId: null,
            ownerAnonId: 'anon-e2e',
            scopeKey: `wallet:${WALLET}`,
            title: options.historySession.title,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ]
      : [];
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ sessions: list }),
    });
  });

  if (options?.historySession) {
    const hist = options.historySession;
    await page.route(`**/api/agent/sessions/${hist.id}`, async (route) => {
      if (route.request().method() === 'DELETE') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ deleted: true }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          session: {
            id: hist.id,
            ownerUserId: null,
            ownerAnonId: 'anon-e2e',
            scopeKey: `wallet:${WALLET}`,
            title: hist.title,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
          messages: hist.messages,
        }),
      });
    });
  }

  await page.route('**/api/agent/chat', async (route) => {
    const reqBody = route.request().postDataJSON() as Record<string, unknown>;
    options?.onChatRequest?.(reqBody);
    const chunks = options?.chatChunks ?? [
      { type: 'start', messageId: 'asst-1' },
      { type: 'start-step' },
      {
        type: 'data-ui-card',
        id: 'card-1',
        data: {
          cardId: 'card-1',
          cardType: 'risk-alert',
          title: 'DeFi & Concentration Risk',
          payload: {
            totalDebtUsd: 300,
            criticalCount: 1,
            lowHealthCount: 1,
            largestHolding: { name: 'USDC', valueUsd: 10000, sharePct: 94.3 },
            debtPositions: [
              {
                key: 'eth:0x0e2e000000000000000000000000000000000001',
                protocol: 'Aave V3',
                chain: 'eth',
                debtUsd: 100,
                health: 1.05,
                severity: 'critical',
              },
            ],
          },
        },
      },
      {
        type: 'data-ui-action',
        id: 'act-filter-base',
        data: {
          actionId: 'act-filter-base',
          name: 'ui_filter_chain',
          args: { chain: 'base' },
        },
      },
      { type: 'text-start', id: 'txt-1' },
      { type: 'text-delta', id: 'txt-1', delta: '**TL;DR**: Focused Base holdings and flagged Aave V3 HF 1.05.' },
      { type: 'text-end', id: 'txt-1' },
      { type: 'finish-step' },
      {
        type: 'data-followups',
        data: { suggestions: ['Inspect Aave V3 collateral', 'Check 7-day trend'] },
      },
      { type: 'finish', finishReason: 'stop' },
    ];

    await route.fulfill({
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'x-vercel-ai-ui-message-stream': 'v1',
        'X-Agent-Session-Id': 'sess-live-1',
      },
      body: sseStream(chunks),
    });
  });
}

async function ensureDrawerOpen(page: Page) {
  const drawer = page.getByTestId('agent-drawer');
  if (!(await drawer.isVisible())) {
    await page.getByTestId('ask-ai-trigger').click();
  }
  await expect(drawer).toBeVisible();
  return drawer;
}

async function installControlledSseChat(page: Page) {
  await page.addInitScript(() => {
    const win = window as unknown as {
      __sseQueue?: string[];
      __sseClosed?: boolean;
      __sseController?: ReadableStreamDefaultController<Uint8Array> | null;
      __pushSse?: (chunks: Array<Record<string, unknown>>) => void;
      __closeSse?: () => void;
    };
    const encoder = new TextEncoder();
    win.__sseQueue = [];
    win.__sseClosed = false;
    win.__sseController = null;

    win.__pushSse = (chunks) => {
      const payload = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('');
      if (win.__sseController) {
        win.__sseController.enqueue(encoder.encode(payload));
      } else {
        win.__sseQueue!.push(payload);
      }
    };

    win.__closeSse = () => {
      const done = 'data: [DONE]\n\n';
      if (win.__sseController) {
        win.__sseController.enqueue(encoder.encode(done));
        win.__sseController.close();
        win.__sseController = null;
      } else {
        win.__sseQueue!.push(done);
        win.__sseClosed = true;
      }
    };

    const origFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.includes('/api/agent/chat')) {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            win.__sseController = controller;
            while (win.__sseQueue && win.__sseQueue.length > 0) {
              const next = win.__sseQueue.shift()!;
              controller.enqueue(encoder.encode(next));
            }
            if (win.__sseClosed) {
              controller.close();
              win.__sseController = null;
            }
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream',
            'x-vercel-ai-ui-message-stream': 'v1',
            'X-Agent-Session-Id': 'sess-live-stream',
          },
        });
      }
      return origFetch(input, init);
    };
  });
}

async function pushSse(page: Page, chunks: Array<Record<string, unknown>>) {
  await page.evaluate((items) => {
    const win = window as unknown as { __pushSse: (c: Array<Record<string, unknown>>) => void };
    win.__pushSse(items);
  }, chunks);
}

async function closeSse(page: Page) {
  await page.evaluate(() => {
    const win = window as unknown as { __closeSse: () => void };
    win.__closeSse();
  });
}

test.describe('Built-in Page Agent', () => {
  test('opens desktop docked split-pane with zero TopBar or table occlusion, seamless 1px seam, scroll-locked 56px header, and live ui_filter_chain chip', async ({ page }) => {
    const viewport = { width: 1280, height: 800 };
    await page.setViewportSize(viewport);
    await mockAgentEndpoints(page);
    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    // Native typographic Ask trigger: reads "Ask" with transparent background & zero outer border box matching Sections
    const askTrigger = page.getByTestId('ask-ai-trigger');
    await expect(askTrigger).toHaveText('Ask');
    const triggerStyles = await askTrigger.evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, borderTop: s.borderTopWidth, borderLeft: s.borderLeftWidth };
    });
    expect(triggerStyles.bg).toBe('rgba(0, 0, 0, 0)');
    expect(triggerStyles.borderTop).toBe('0px');
    expect(triggerStyles.borderLeft).toBe('0px');

    // Desktop (>= 1280px) wallet page defaults to OPEN without stealing keyboard focus
    const drawer = page.getByTestId('agent-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('textbox', { name: 'Ask Assistant' })).not.toBeFocused();

    // Close via Ask toggle -> drawer stays mounted (keep-alive) but hidden -> measure full-width host sheet -> re-open via Ask toggle -> composer gets focus!
    await askTrigger.click();
    await expect(drawer).toBeHidden();
    const sheetBefore = (await page.locator('.sheet').boundingBox())!;

    await askTrigger.click();
    await expect(drawer).toBeVisible();

    // Explicit user open focuses the bottom composer textarea (NOT the + New chat button)
    await expect(drawer.getByRole('textbox', { name: 'Ask Assistant' })).toBeFocused();
    await expect(drawer.getByRole('button', { name: 'New chat' })).not.toBeFocused();

    // Docked split-pane (>= 768px): reserves right space (~358px at 1280px) with ZERO occlusion and crisp 1px seam (box-shadow: none)
    await expect(drawer).toHaveCSS('box-shadow', 'none');
    const drawerBox = (await drawer.boundingBox())!;
    expect(drawerBox.y).toBe(0);
    expect(Math.abs(drawerBox.height - viewport.height)).toBeLessThanOrEqual(1);
    expect(Math.abs((drawerBox.x + drawerBox.width) - viewport.width)).toBeLessThanOrEqual(1);

    // Wait for split-pane padding-right transition to settle and verify zero occlusion on TopBar + Tokens table
    await expect(async () => {
      const sheetAfter = (await page.locator('.sheet').boundingBox())!;
      expect(sheetAfter.width).toBeLessThan(sheetBefore.width - 200);
      const shareBox = (await page.getByRole('button', { name: 'Share', exact: true }).boundingBox())!;
      expect(shareBox.x + shareBox.width).toBeLessThanOrEqual(drawerBox.x + 0.5);
      const shareColBox = (await page.locator('section[aria-label="Tokens"] th').last().boundingBox())!;
      expect(shareColBox.x + shareColBox.width).toBeLessThanOrEqual(drawerBox.x + 0.5);
    }).toPass();

    // Zero horizontal scroll across the entire viewport
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    // Single-token (--topbar-h: 56px) scroll-locked alignment at scrollY = 0 AND scrollY = 600
    for (const scrollY of [0, 600]) {
      await page.evaluate((y) => window.scrollTo(0, y), scrollY);
      const topBarBox = (await page.locator('.top').boundingBox())!;
      const headerBox = (await drawer.locator('.agent-header').boundingBox())!;
      expect(Math.abs(topBarBox.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(headerBox.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(topBarBox.height - 56)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(topBarBox.height - headerBox.height)).toBeLessThanOrEqual(0.5);
      expect(Math.abs((topBarBox.y + topBarBox.height) - (headerBox.y + headerBox.height))).toBeLessThanOrEqual(0.5);
    }
    await page.evaluate(() => window.scrollTo(0, 0));

    // Unified 30x30 borderless header icon buttons (+, History, Close) with transparent rest state
    for (const label of ['New chat', 'History', 'Close Assistant']) {
      const btn = drawer.getByRole('button', { name: label });
      const box = (await btn.boundingBox())!;
      expect(box.width).toBe(30);
      expect(box.height).toBe(30);
      const styles = await btn.evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          bg: s.backgroundColor,
          borderTop: s.borderTopWidth,
          borderRight: s.borderRightWidth,
          borderBottom: s.borderBottomWidth,
          borderLeft: s.borderLeftWidth,
        };
      });
      expect(styles.bg).toBe('rgba(0, 0, 0, 0)');
      expect(styles.borderTop).toBe('0px');
      expect(styles.borderRight).toBe('0px');
      expect(styles.borderBottom).toBe('0px');
      expect(styles.borderLeft).toBe('0px');
    }

    // Header: ultra-clean symmetrical [SparklesIcon] Assistant (monochrome 2-path SVG, zero colored strata rects)
    const header = drawer.locator('.agent-header');
    const headerSparkles = header.locator('svg[data-assistant-icon="sparkles"]');
    await expect(headerSparkles).toBeVisible();
    await expect(headerSparkles.locator('path')).toHaveCount(2);
    await expect(header.locator('rect')).toHaveCount(0);
    await expect(header.locator('svg[data-brand-icon="open-portfolio"]')).toHaveCount(0);
    await expect(header.locator('.agent-brand-label')).toHaveText('Assistant');
    await expect(page.locator('.top .mark img[src="/icon.svg"]')).toBeVisible();
    await expect(header).not.toContainText('0x0000');
    await expect(header.getByTestId('agent-chain-filter-chip')).toHaveCount(0);
    await expect(header.getByRole('button', { name: 'Copy Markdown' })).toHaveCount(0);

    // Zero footer disclaimer or shortcut hint clutter
    await expect(drawer).not.toContainText('Data by Chaintable');
    await expect(drawer).not.toContainText('Not Financial Advice');
    await expect(drawer).not.toContainText('Enter to send');

    // Scheme A Surface-Contrast Composer Well synced with host footer (--footer-h: 64px) and 30x30px Send button
    const sendBtn = drawer.getByRole('button', { name: 'Send' });
    const sendBox = await sendBtn.boundingBox();
    expect(sendBox?.width).toBe(30);
    expect(sendBox?.height).toBe(30);

    const composer = drawer.getByTestId('agent-composer');
    const composerBoxEl = composer.locator('.agent-composer-box');
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });

    // Empty-state minimal dynamic placeholder
    await expect(textarea).toHaveAttribute('placeholder', 'Ask anything…');

    // Focused composer well: pure white paper surface with crisp 1px ink border
    await expect(composerBoxEl).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(composerBoxEl).toHaveCSS('border-top-width', '1px');
    await expect(composerBoxEl).toHaveCSS('border-top-color', 'rgb(11, 20, 16)');

    // Rest composer well (blurred): tinted wash surface with transparent border (zero competing double border)
    await textarea.blur();
    await expect(composerBoxEl).toHaveCSS('background-color', 'rgb(242, 245, 243)');
    await expect(composerBoxEl).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');

    // Scroll to bottom of host page: footer & bottom composer align on height (64px) and top hairline Y
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const footerBox = (await page.locator('footer').boundingBox())!;
    const composerRect = (await composer.boundingBox())!;
    expect(Math.abs(footerBox.height - 64)).toBeLessThanOrEqual(1);
    expect(Math.abs(composerRect.height - 64)).toBeLessThanOrEqual(1);
    expect(Math.abs(footerBox.height - composerRect.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(footerBox.y - composerRect.y)).toBeLessThanOrEqual(1.5);

    // Multi-line composer expands smoothly upward and snaps back to 64px when cleared
    await textarea.fill('Line one\nLine two\nLine three');
    const expandedRect = (await composer.boundingBox())!;
    expect(expandedRect.height).toBeGreaterThan(80);
    await textarea.fill('');
    const restoredRect = (await composer.boundingBox())!;
    expect(Math.abs(restoredRect.height - 64)).toBeLessThanOrEqual(1);
    await page.evaluate(() => window.scrollTo(0, 0));

    // Empty-state quick prompts: 5 ordered slots visible ONLY when conversation is empty
    const promptButtons = drawer.getByTestId('agent-suggested-prompts').locator('button');
    await expect(promptButtons).toHaveCount(5);

    // Click first suggested prompt -> triggers mocked SSE stream (which also emits data-followups)
    await promptButtons.first().click();

    await expect(drawer.getByText('Focused Base holdings and flagged Aave V3 HF 1.05.')).toBeVisible();
    await expect(drawer.locator('[data-card-type="risk-alert"]')).toBeVisible();

    // Active conversation placeholder switches cleanly to "Ask a follow-up…"
    await expect(textarea).toHaveAttribute('placeholder', 'Ask a follow-up…');

    // Zero follow-up or quick-prompt rows once messages exist (even when SSE emits data-followups)
    await expect(drawer.getByTestId('agent-suggested-prompts')).toHaveCount(0);
    await expect(drawer.locator('.agent-followups')).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: 'Inspect Aave V3 collateral' })).toHaveCount(0);

    // Live data-ui-action (ui_filter_chain -> base) updates URL + left TopBar filter, while right Assistant header stays clean
    await expect(page).toHaveURL(/\?chain=base$/);
    await expect(header.getByTestId('agent-chain-filter-chip')).toHaveCount(0);
    await expect(header).not.toContainText('BASE');
    const allChainsBtn = page.locator('.top').getByRole('button', { name: 'All chains' });
    await expect(allChainsBtn).toBeVisible();
    await allChainsBtn.click();
    await expect(page).not.toHaveURL(/chain=base/);

    // Click risk-alert card row -> ui_focus_item highlights host table row + expanded detail with soft wash and ZERO left vertical bar
    await drawer.locator('[data-card-type="risk-alert"] button.agent-card-row-btn').first().click();
    const focusedRow = page.locator('section[aria-label="Positions"] tbody tr.agent-focused-row').first();
    await expect(focusedRow).toBeVisible();
    const focusedDetail = page.locator('section[aria-label="Positions"] tbody tr.position-detail.agent-focused-row').first();
    await expect(focusedDetail).toBeVisible();
    for (const targetRow of [focusedRow, focusedDetail]) {
      const focusedStyles = await targetRow.evaluate((el) => {
        const s = getComputedStyle(el);
        return { borderLeftWidth: s.borderLeftWidth, boxShadow: s.boxShadow };
      });
      expect(focusedStyles.borderLeftWidth).toBe('0px');
      expect(focusedStyles.boxShadow).toBe('none');
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

    // Clicking + New chat restores the 5 empty-state starter prompts and empty-state placeholder cleanly
    await drawer.getByRole('button', { name: 'New chat' }).click();
    await expect(drawer.getByTestId('agent-suggested-prompts').locator('button')).toHaveCount(5);
    await expect(textarea).toHaveAttribute('placeholder', 'Ask anything…');
  });

  test('History popover floats with zero message layout shift, omits duplicate New chat, and closes first on Escape', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockAgentEndpoints(page);
    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    const drawer = await ensureDrawerOpen(page);

    // Measure empty-state heading Y before opening History
    const heading = drawer.locator('.agent-empty-title');
    await expect(heading).toBeVisible();
    const yBefore = (await heading.boundingBox())!.y;

    const historyBtn = drawer.getByRole('button', { name: 'History' });
    await historyBtn.click();
    const historyPopover = drawer.getByTestId('agent-history-panel');
    await expect(historyPopover).toBeVisible();

    // Active History button uses flat neutral pressed wash with zero bottom bar or outer border box
    await expect(historyBtn).toHaveCSS('box-shadow', 'none');
    await expect(historyBtn).toHaveCSS('border-top-width', '0px');
    await expect(historyBtn).toHaveCSS('border-bottom-width', '0px');
    await expect(async () => {
      const bg = await historyBtn.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(bg).not.toBe('rgba(0, 0, 0, 0)');
    }).toPass();

    // Floating overlay (position: absolute), zero vertical shift of message area, no duplicate New chat button
    const pos = await historyPopover.evaluate((el) => getComputedStyle(el).position);
    expect(pos).toBe('absolute');
    const yAfter = (await heading.boundingBox())!.y;
    expect(Math.abs(yAfter - yBefore)).toBeLessThan(1);
    await expect(historyPopover.getByRole('button', { name: /New chat/i })).toHaveCount(0);

    // First Escape closes ONLY History popover while keeping Assistant open
    await page.keyboard.press('Escape');
    await expect(historyPopover).toHaveCount(0);
    await expect(drawer).toBeVisible();

    // Second Escape closes Assistant panel (kept alive but hidden)
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  });

  test('Ask AI 2-band dropdown uses leading icons with monochrome SparklesIcon, zero subheadings, and no raw file footer strip', async ({ page }) => {
    await mockAgentEndpoints(page);
    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    // Top-left Open Portfolio site brand preserves its colored strata icon
    await expect(page.locator('.top .mark img[src="/icon.svg"]')).toBeVisible();

    await page.getByTestId('ask-ai-menu-trigger').click();
    const dropdown = page.getByTestId('ask-ai-dropdown');
    await expect(dropdown).toBeVisible();

    // Zero subheadings or explanatory micro-labels
    await expect(dropdown).not.toContainText('EXTERNAL');
    await expect(dropdown).not.toContainText('External');
    await expect(dropdown).not.toContainText('Agent index:');

    // Band 1: Open Assistant with monochrome 2-path SparklesIcon + ⌘K
    const openAssistant = dropdown.getByRole('menuitem', { name: /Open Assistant/ });
    await expect(openAssistant).toBeVisible();
    const menuSparkles = openAssistant.locator('svg[data-assistant-icon="sparkles"]');
    await expect(menuSparkles).toHaveCount(1);
    await expect(menuSparkles.locator('path')).toHaveCount(2);
    await expect(openAssistant.locator('rect')).toHaveCount(0);

    // Band 2: Copy Markdown (single leading icon, no duplicate right icon), Open in ChatGPT, Open in Claude
    const copyItem = dropdown.getByRole('menuitem', { name: /Copy Markdown/ });
    await expect(copyItem).toBeVisible();
    await expect(copyItem.locator('svg')).toHaveCount(1);

    const chatGptItem = dropdown.getByRole('menuitem', { name: /Open in ChatGPT/ });
    await expect(chatGptItem.locator('svg')).toHaveCount(1);
    await expect(chatGptItem).toHaveAttribute(
      'href',
      new RegExp(`^https://chatgpt\\.com/.*${WALLET}%2Fintro\\.md`),
    );

    const claudeItem = dropdown.getByRole('menuitem', { name: /Open in Claude/ });
    await expect(claudeItem.locator('svg')).toHaveCount(1);
    await expect(claudeItem).toHaveAttribute(
      'href',
      new RegExp(`^https://claude\\.ai/new.*${WALLET}%2Fintro\\.md`),
    );

    // Raw intro.md / llms.txt footer strip removed from UI dropdown (endpoints remain live for crawlers)
    await expect(dropdown.getByRole('menuitem', { name: /intro\.md/ })).toHaveCount(0);
    await expect(dropdown.getByRole('menuitem', { name: /llms\.txt/ })).toHaveCount(0);
    await expect(dropdown.getByRole('menuitem')).toHaveCount(4);

    // Clicking Open Assistant closes dropdown and opens drawer
    await openAssistant.click();
    await expect(dropdown).toHaveCount(0);
    await expect(page.getByTestId('agent-drawer')).toBeVisible();
  });

  test('does not replay historical UI actions when loading a saved session from History', async ({ page }) => {
    await mockAgentEndpoints(page, {
      historySession: {
        id: 'sess-hist-1',
        title: 'Previous Base Audit',
        messages: [
          {
            id: 'h-user-1',
            role: 'user',
            parts: [{ type: 'text', text: 'Filter to Base please' }],
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'h-asst-1',
            role: 'assistant',
            parts: [
              { type: 'text', text: 'Previously filtered to Base.' },
              {
                type: 'data-ui-action',
                id: 'old-action-id-99',
                data: {
                  actionId: 'old-action-id-99',
                  name: 'ui_filter_chain',
                  args: { chain: 'base' },
                },
              },
            ],
            createdAt: '2026-01-01T00:00:01.000Z',
          },
        ],
      },
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();
    await expect(page).not.toHaveURL(/chain=base/);

    const drawer = await ensureDrawerOpen(page);
    await drawer.getByRole('button', { name: 'History' }).click();
    await drawer.getByRole('button', { name: /^Previous Base Audit/ }).click();

    await expect(drawer.getByText('Previously filtered to Base.')).toBeVisible();
    // Historical actionId was marked seen BEFORE loading messages -> URL must remain unfiltered!
    await expect(page).not.toHaveURL(/chain=base/);
  });

  test('row Ask sends one-shot focusedEntity on Turn 1, clears it on Turn 2, and always carries live scene manifest in pageContext', async ({ page }) => {
    const receivedBodies: Array<Record<string, unknown>> = [];
    await mockAgentEndpoints(page, {
      onChatRequest: (body) => receivedBodies.push(body),
      chatChunks: [
        { type: 'start', messageId: 'asst-row' },
        { type: 'text-start', id: 't1' },
        { type: 'text-delta', id: 't1', delta: 'Analyzed cleanly.' },
        { type: 'text-end', id: 't1' },
        { type: 'finish', finishReason: 'stop' },
      ],
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    // Verify zero ✨ emojis anywhere in the tables
    await expect(page.locator('.sheet')).not.toContainText('✨');

    // Turn 1: click Ask on a Position row (clean natural-language bubble, no "(key ...")
    const firstPosRow = page.locator('section[aria-label="Positions"] tbody tr').first();
    const posAskBtn = firstPosRow.locator('button.agent-row-ask');
    await firstPosRow.hover();
    await expect(posAskBtn).toBeVisible();
    await posAskBtn.click();

    const drawer = page.getByTestId('agent-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText('Analyzed cleanly.')).toBeVisible();

    // Visible user bubble must NOT contain raw "(key " internal identifier
    const userBubble = drawer.locator('.agent-msg-user').first();
    await expect(userBubble).not.toContainText('(key ');
    await expect(userBubble).toContainText('position');

    // Turn 1 pageContext carries one-shot focusedEntity AND lightweight scene manifest
    expect(receivedBodies.length).toBe(1);
    const turn1Ctx = receivedBodies[0].pageContext as Record<string, unknown>;
    const focused = turn1Ctx.focusedEntity as Record<string, unknown> | undefined;
    expect(focused?.kind).toBe('position');
    expect(typeof focused?.key).toBe('string');
    expect(String(focused?.key)).toContain(':');
    expect(Array.isArray(turn1Ctx.availableChains)).toBe(true);
    expect((turn1Ctx.availableChains as unknown[]).length).toBeGreaterThan(0);
    expect(turn1Ctx.mergeTokens).toBe(true);
    expect((turn1Ctx.summary as Record<string, unknown>)?.chainCount).toBeGreaterThan(0);

    // Turn 2: manual follow-up question must NOT inherit stale focusedEntity, while retaining live scene manifest
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('What is the current ETH price?');
    await textarea.press('Enter');
    await expect(async () => {
      expect(receivedBodies.length).toBe(2);
    }).toPass();

    const turn2Ctx = receivedBodies[1].pageContext as Record<string, unknown>;
    expect(turn2Ctx.focusedEntity).toBeUndefined();
    expect(Array.isArray(turn2Ctx.availableChains)).toBe(true);
    expect(turn2Ctx.mergeTokens).toBe(true);
    expect((turn2Ctx.summary as Record<string, unknown>)?.totalUsd).toBeGreaterThan(0);
  });

  test('shows native typographic Ask AI trigger and opens Assistant overlay on the VS comparison page', async ({ page }) => {
    await mockAgentEndpoints(page);
    const other = '0x00000000000000000000000000000000000e2e02';
    await page.goto(`/${WALLET}/vs/${other}`);
    await expect(page.locator('.vs-strata').first()).toBeVisible();

    const trigger = page.getByTestId('ask-ai-trigger');
    await expect(trigger).toBeVisible();
    await expect(page.getByTestId('ask-ai-menu-trigger')).toBeVisible();
    await trigger.click();

    const drawer = page.getByTestId('agent-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('.agent-header svg[data-assistant-icon="sparkles"]')).toBeVisible();
    await expect(drawer.locator('.agent-header rect')).toHaveCount(0);
    await expect(drawer.locator('.agent-brand-label')).toHaveText('Assistant');
    await expect(page.locator('.top .mark img[src="/icon.svg"]')).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Core differences & risk appetite' })).toBeVisible();
  });

  test('renders TokenPriceCard and human-readable tool trace with zero raw tool names or SDK states', async ({ page }) => {
    await mockAgentEndpoints(page, {
      chatChunks: [
        { type: 'start', messageId: 'asst-price' },
        { type: 'start-step' },
        {
          type: 'tool-input-available',
          toolCallId: 'call-eth-1',
          toolName: 'get_token_price',
          input: { query: 'ETH' },
        },
        {
          type: 'data-ui-card',
          id: 'card-eth-price',
          data: {
            cardId: 'card-eth-price',
            cardType: 'token-price',
            title: 'ETH Price',
            payload: {
              symbol: 'ETH',
              name: 'Ether',
              chain: 'eth',
              chainName: 'Ethereum',
              source: 'market',
              priceUsd: 1628.98,
              price24hAgoUsd: 1570.55,
              change24hUsd: 58.43,
              change24hPct: 3.72,
              updatedAt: '2026-12-31T09:22:00Z',
              walletHolding: { amount: 12.5, valueUsd: 20362.25, chains: ['eth'] },
            },
          },
        },
        {
          type: 'data-tool-status',
          id: 'call-eth-1:status',
          data: {
            toolCallId: 'call-eth-1',
            toolName: 'get_token_price',
            phase: 'completed',
            durationMs: 280,
          },
        },
        {
          type: 'tool-output-available',
          toolCallId: 'call-eth-1',
          output: { symbol: 'ETH', source: 'market', chainName: 'Ethereum', priceUsd: 1628.98, change24hPct: 3.72 },
        },
        { type: 'text-start', id: 'txt-price' },
        { type: 'text-delta', id: 'txt-price', delta: '**TL;DR**: ETH is currently trading at **$1,628.98** (+3.72% over 24h).' },
        { type: 'text-end', id: 'txt-price' },
        { type: 'finish-step' },
        { type: 'finish', finishReason: 'stop' },
      ],
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    const drawer = await ensureDrawerOpen(page);
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('What is the ETH price?');
    await textarea.press('Enter');

    // TokenPriceCard renders cleanly with price, 24h delta (no pill), clean header (no "Live"/"Market" filler), wallet holding, and real token name
    const priceCard = drawer.locator('[data-card-type="token-price"]');
    await expect(priceCard).toBeVisible();
    await expect(priceCard.locator('svg[data-token-mark="ethereum"]')).toBeVisible();
    await expect(priceCard.locator('.agent-card-monogram')).toHaveCount(0);
    await expect(priceCard).toContainText('· Ether');
    await expect(priceCard).not.toContainText('On-chain');
    await expect(priceCard).not.toContainText('· Market');
    await expect(priceCard.locator('.agent-card-head-meta')).toHaveCount(0);
    await expect(priceCard.locator('.agent-card-hero')).toContainText('$1,628.98');
    await expect(priceCard.getByTestId('price-hero-delta')).toContainText('+$58.43 (+3.72%)');
    await expect(priceCard.getByTestId('price-hero-delta')).toHaveAttribute('data-trend', 'up');
    await expect(priceCard.locator('.agent-card-summary')).toContainText('+$58.43');
    await expect(priceCard.locator('.agent-card-summary')).toContainText('(+3.72%)');
    await expect(priceCard).toContainText('12.5 ETH');
    await expect(priceCard.locator('.agent-card-pill')).toHaveCount(0);

    // Quiet non-redundant single Activity Trace — expand vertical rail and verify durationMs + zero raw tool names or SDK states
    const trace = drawer.getByTestId('agent-activity-trace');
    await expect(trace).toBeVisible();
    await expect(trace.locator('summary')).toContainText('Checked ETH price');
    await trace.locator('summary').click();
    const rail = trace.getByTestId('agent-step-rail');
    await expect(rail).toContainText('ETH spot price');
    await expect(rail).toContainText('Ethereum · 24h');
    await expect(rail).not.toContainText('on-chain');
    await expect(rail).toContainText('280 ms');
    await expect(trace).not.toContainText('get_token_price');
    await expect(trace).not.toContainText('output-available');
  });

  test('renders chronological commentary, collapsible Thinking, submitted shimmer, honest soft-error warning badge, and ui_focus_item auto-unhide', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    let releaseChatResponse!: () => void;
    const chatGate = new Promise<void>((resolve) => {
      releaseChatResponse = resolve;
    });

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

    await page.route('**/api/agent/chat', async (route) => {
      await chatGate;
      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'x-vercel-ai-ui-message-stream': 'v1',
          'X-Agent-Session-Id': 'sess-timeline-1',
        },
        body: sseStream([
          { type: 'start', messageId: 'asst-timeline' },
          { type: 'start-step' },
          { type: 'reasoning-start', id: 'r-1' },
          { type: 'reasoning-delta', id: 'r-1', delta: 'Checking DeFi risk and Arbitrum transfer history first.' },
          { type: 'reasoning-end', id: 'r-1' },
          { type: 'text-start', id: 'c-1' },
          { type: 'text-delta', id: 'c-1', delta: 'Checking DeFi risks and recent Arbitrum transfers now.' },
          { type: 'text-end', id: 'c-1' },
          {
            type: 'tool-input-available',
            toolCallId: 'tc-risk',
            toolName: 'analyze_defi_risks',
            input: {},
          },
          {
            type: 'data-tool-status',
            id: 'tc-risk:status',
            data: { toolCallId: 'tc-risk', toolName: 'analyze_defi_risks', phase: 'completed', durationMs: 340 },
          },
          {
            type: 'tool-output-available',
            toolCallId: 'tc-risk',
            output: { criticalCount: 1, lowHealthCount: 1, failedChains: [] },
          },
          {
            type: 'tool-input-available',
            toolCallId: 'tc-tx',
            toolName: 'get_recent_transfers',
            input: { chain: 'arb' },
          },
          {
            type: 'data-tool-status',
            id: 'tc-tx:status',
            data: {
              toolCallId: 'tc-tx',
              toolName: 'get_recent_transfers',
              phase: 'error',
              durationMs: 920,
              error: 'RPC timeout on Arbitrum',
            },
          },
          {
            type: 'tool-output-available',
            toolCallId: 'tc-tx',
            output: { error: 'RPC timeout on Arbitrum' },
          },
          {
            type: 'data-ui-action',
            id: 'act-focus-pos',
            data: {
              actionId: 'act-focus-pos',
              name: 'ui_focus_item',
              args: { kind: 'position', key: 'eth:0x0e2e000000000000000000000000000000000001' },
            },
          },
          { type: 'finish-step' },
          { type: 'start-step' },
          { type: 'text-start', id: 'ans-1' },
          { type: 'text-delta', id: 'ans-1', delta: 'Aave V3 has a critical health factor of 1.05; Arbitrum transfer history timed out.' },
          { type: 'text-end', id: 'ans-1' },
          { type: 'finish-step' },
          { type: 'finish', finishReason: 'stop' },
        ]),
      });
    });

    // Start with Positions section hidden so we also verify ui_focus_item auto-unhides it!
    await page.goto(`/${WALLET}?hide=positions`);
    await expect(page.locator('.layer').first()).toBeVisible();
    await expect(page.locator('section[aria-label="Positions"]')).toHaveCount(0);

    const drawer = await ensureDrawerOpen(page);
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Check DeFi risk and Arbitrum transfers');
    await textarea.press('Enter');

    // Immediate Stage A pulsing dot + breathing SparklesIcon before SSE responds (zero dead-air blank freeze!)
    await expect(drawer.getByTestId('agent-stream-dot')).toBeVisible();
    await expect(drawer.getByTestId('agent-stream-dot')).toHaveAttribute('aria-label', 'Generating response');
    await expect(drawer.locator('.agent-header svg[data-assistant-icon="sparkles"]')).toHaveClass(/is-streaming/);

    releaseChatResponse();

    // Single unified Activity Trace collapsed by default with honest unrecovered warning badge -> expands full chronological Thought + Commentary + Tool steps
    const trace = drawer.getByTestId('agent-activity-trace');
    await expect(trace).toHaveCount(1);
    await expect(trace).toBeVisible();
    await expect(trace).not.toHaveAttribute('open', '');
    await expect(drawer.locator('.agent-header svg[data-assistant-icon="sparkles"]')).not.toHaveClass(/is-streaming/);
    await expect(trace.locator('summary')).toContainText('Checked DeFi & concentration risks · Checked Arbitrum transfers');
    await expect(trace.getByTestId('agent-tools-warning')).toContainText('1 warning');

    // Expand unified chronological rail: Thought + Commentary + Tool steps with honest Error pill & durationMs
    await trace.locator('summary').click();
    await expect(trace).toHaveAttribute('open', '');
    const rail = trace.getByTestId('agent-step-rail');
    await expect(rail.getByTestId('agent-trace-thought')).toContainText('Checking DeFi risk and Arbitrum transfer history first.');
    await expect(rail.getByTestId('agent-commentary')).toContainText('Checking DeFi risks and recent Arbitrum transfers now.');
    await expect(rail).toContainText('340 ms');
    await expect(rail).toContainText('920 ms');
    await expect(rail).toContainText('Error');
    await expect(rail).toContainText('RPC timeout on Arbitrum');
    await expect(rail.locator('.agent-tools-ok')).toHaveCount(1);

    // Final answer renders in main Markdown separately from commentary
    await expect(drawer.locator('.agent-md')).toContainText('Aave V3 has a critical health factor of 1.05');
    await expect(drawer.locator('.agent-md')).not.toContainText('Checking DeFi risks and recent Arbitrum transfers now.');

    // ui_focus_item auto-unhid the previously hidden Positions section and highlighted the row
    await expect(page.locator('section[aria-label="Positions"]')).toBeVisible();
    await expect(page).not.toHaveURL(/hide=positions/);
  });

  test('Sections popover matches Ask editorial border, rotating fine chevron, sharp square checkboxes, and zero footer strip', async ({ page }) => {
    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    const sectionsBtn = page.getByRole('button', { name: 'Sections' });
    const chevron = sectionsBtn.locator('svg[aria-hidden="true"]');
    await expect(chevron).toHaveCount(1);
    await expect(sectionsBtn).toHaveAttribute('aria-expanded', 'false');

    await sectionsBtn.click();
    await expect(sectionsBtn).toHaveAttribute('aria-expanded', 'true');
    const rotated = await chevron.evaluate((el) => getComputedStyle(el).transform);
    expect(rotated).not.toBe('none');

    // VS stays clean without a chevron
    await expect(page.getByRole('button', { name: 'Compare with another wallet' }).locator('svg')).toHaveCount(0);

    const popover = page.getByTestId('sections-popover');
    await expect(popover).toBeVisible();

    // Matches Ask ▾ editorial frame (0px radius, 1px solid var(--ink))
    const styles = await popover.evaluate((el) => {
      const s = getComputedStyle(el);
      return { radius: s.borderRadius, borderTopWidth: s.borderTopWidth };
    });
    expect(styles.radius).toBe('0px');
    expect(styles.borderTopWidth).toBe('1px');

    // Strictly 3-row checklist with zero "Show all sections" footer even after hiding a section
    await expect(popover.getByRole('checkbox')).toHaveCount(3);
    await popover.getByRole('checkbox', { name: 'Tokens' }).click();
    await expect(page).toHaveURL(/hide=tokens/);
    await expect(popover.getByRole('button', { name: 'Show all sections' })).toHaveCount(0);
    await popover.getByRole('checkbox', { name: 'Tokens' }).click();
    await expect(page).not.toHaveURL(/hide=/);
  });

  test('VS popover matches Ask AI and Sections editorial frame with joined input+Go and whale footer', async ({ page }) => {
    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    await page.getByRole('button', { name: 'Compare with another wallet' }).click();
    const popover = page.getByTestId('compare-popover');
    await expect(popover).toBeVisible();

    const styles = await popover.evaluate((el) => {
      const s = getComputedStyle(el);
      return { radius: s.borderRadius, borderTopWidth: s.borderTopWidth };
    });
    expect(styles.radius).toBe('0px');
    expect(styles.borderTopWidth).toBe('1px');

    await expect(popover.getByRole('textbox', { name: 'Address or ENS name' })).toBeVisible();
    await expect(popover.getByRole('button', { name: 'Go', exact: true })).toBeVisible();
    await expect(popover.getByRole('button', { name: 'Compare with a whale' })).toBeVisible();
  });

  test('docks cleanly across 768px, 960px, 1024px, and 1440px with zero occlusion, single-line TopBar, independent host scroll, and safe saved-width clamping', async ({ page }) => {
    await mockAgentEndpoints(page);

    const dockedViewports = [
      { width: 768, height: 900, expectedDefaultWidth: 300, maxClampedWidth: 328 },
      { width: 960, height: 900, expectedDefaultWidth: 300, maxClampedWidth: 520 },
      { width: 1024, height: 800, expectedDefaultWidth: 300, maxClampedWidth: 584 },
      { width: 1440, height: 900, expectedDefaultWidth: 403, maxClampedWidth: 600 },
    ] as const;

    const drawer = page.getByTestId('agent-drawer');
    const backdrop = page.locator('.agent-backdrop');
    const handle = drawer.locator('[role="separator"][aria-label="Resize assistant panel"]');

    for (const vp of dockedViewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`/${WALLET}`);
      await expect(page.locator('.layer').first()).toBeVisible();

      if (vp.width < 1280) {
        await expect(drawer).toBeHidden();
        await page.getByTestId('ask-ai-trigger').click();
      }
      await expect(drawer).toBeVisible();

      // Unified docked split-pane invariants: no backdrop, no overlay scroll lock, visible drag seam, no drop shadow
      await expect(backdrop).toBeHidden();
      await expect(page.locator('html')).not.toHaveClass(/agent-overlay-open/);
      await expect(handle).toBeVisible();
      await expect(drawer).toHaveCSS('box-shadow', 'none');

      await expect(async () => {
        const drawerBox = (await drawer.boundingBox())!;
        expect(Math.abs(drawerBox.width - vp.expectedDefaultWidth)).toBeLessThanOrEqual(2);
        expect(Math.abs((drawerBox.x + drawerBox.width) - vp.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(drawerBox.height - vp.height)).toBeLessThanOrEqual(1);

        const hostBox = (await page.locator('.agent-host').boundingBox())!;
        expect(Math.abs(hostBox.width + drawerBox.width - vp.width)).toBeLessThanOrEqual(1.5);
        expect(hostBox.x + hostBox.width).toBeLessThanOrEqual(drawerBox.x + 0.5);
        const hostPaddingRight = await page.locator('.agent-host').evaluate((el) => parseFloat(getComputedStyle(el).paddingRight));
        expect(hostPaddingRight).toBe(0);

        // Single-line 56px TopBar with Logo, Sections, Ask, VS, ThemeToggle, Share 100% visible inside left pane
        const topBarBox = (await page.locator('.top').boundingBox())!;
        expect(Math.abs(topBarBox.height - 56)).toBeLessThanOrEqual(0.5);
        expect(topBarBox.x + topBarBox.width).toBeLessThanOrEqual(drawerBox.x + 0.5);

        const topItems = [
          page.locator('.top .mark img'),
          page.getByRole('button', { name: 'Sections' }),
          page.getByTestId('ask-ai-trigger'),
          page.getByRole('button', { name: 'Compare with another wallet' }),
          page.getByTestId('theme-toggle'),
          page.getByRole('button', { name: 'Share', exact: true }),
        ];
        for (const item of topItems) {
          await expect(item).toBeVisible();
          const box = (await item.boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(drawerBox.x + 0.5);
          expect(box.y).toBeGreaterThanOrEqual(topBarBox.y - 1);
          expect(box.y + box.height).toBeLessThanOrEqual(topBarBox.y + topBarBox.height + 1);
        }

        // Hero Portfolio / Story tabs stay inside the left pane with zero overlap
        for (const tabName of ['Portfolio', 'Story'] as const) {
          const tab = page.getByRole('button', { name: tabName, exact: true });
          await expect(tab).toBeVisible();
          const tabBox = (await tab.boundingBox())!;
          expect(tabBox.x + tabBox.width).toBeLessThanOrEqual(drawerBox.x + 0.5);
        }

        // Chain layer name, $value, and % share are all visible and non-overlapping inside the left pane
        const firstLayer = page.locator('.layer').first();
        const nameBox = (await firstLayer.locator('.name').boundingBox())!;
        const valueBox = (await firstLayer.locator('.value').boundingBox())!;
        const shareBox = (await firstLayer.locator('.share').boundingBox())!;
        expect(nameBox.width).toBeGreaterThan(40);
        expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(valueBox.x + 1);
        expect(valueBox.x + valueBox.width).toBeLessThanOrEqual(shareBox.x + 1);
        expect(shareBox.x + shareBox.width).toBeLessThanOrEqual(drawerBox.x + 0.5);

        // Tokens and Positions tables fit cleanly inside the left pane with zero cell collision
        for (const sectionName of ['Tokens', 'Positions'] as const) {
          const lastHeader = page.locator(`section[aria-label="${sectionName}"] th:visible`).last();
          const headerBox = (await lastHeader.boundingBox())!;
          expect(headerBox.x + headerBox.width).toBeLessThanOrEqual(drawerBox.x + 0.5);
        }
        const tokenCellBoxes = await page.locator('section[aria-label="Tokens"] tbody tr:first-child td:visible').evaluateAll((cells) =>
          cells.map((c) => {
            const r = c.getBoundingClientRect();
            return { left: r.left, right: r.right };
          }),
        );
        for (let i = 1; i < tokenCellBoxes.length; i += 1) {
          expect(tokenCellBoxes[i - 1].right).toBeLessThanOrEqual(tokenCellBoxes[i].left + 0.5);
        }
      }).toPass();

      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

      // Independent host scrolling works via wheel at every docked width
      await page.evaluate(() => window.scrollTo(0, 0));
      const sheetBox = (await page.locator('.sheet').boundingBox())!;
      await page.mouse.move(sheetBox.x + 60, Math.min(sheetBox.y + 40, 400));
      await page.mouse.wheel(0, 220);
      await expect(async () => {
        expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(20);
      }).toPass();

      // Reset op-agent-open so the next viewport checks default-closed/open behavior cleanly
      await page.evaluate(() => {
        window.localStorage.removeItem('op-agent-open');
        window.scrollTo(0, 0);
      });
    }

    // Wide saved op-agent-width (600px from 1440px) auto-clamps safely at 960px and 768px with zero TopBar wrap or overflow
    await page.evaluate(() => {
      window.localStorage.setItem('op-agent-open', '1');
      window.localStorage.setItem('op-agent-width', '600');
    });
    for (const vp of dockedViewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.reload();
      await expect(page.locator('.layer').first()).toBeVisible();
      await expect(drawer).toBeVisible();
      await expect(async () => {
        const drawerBox = (await drawer.boundingBox())!;
        expect(Math.abs(drawerBox.width - vp.maxClampedWidth)).toBeLessThanOrEqual(2);
        const topBarBox = (await page.locator('.top').boundingBox())!;
        expect(Math.abs(topBarBox.height - 56)).toBeLessThanOrEqual(0.5);
        const shareBox = (await page.getByRole('button', { name: 'Share', exact: true }).boundingBox())!;
        expect(shareBox.x + shareBox.width).toBeLessThanOrEqual(drawerBox.x + 0.5);
      }).toPass();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    }
  });

  test('renders unified Editorial Ledger cards with ringed logos, 0px row alignment, persistent arrows, 2-line transfers, and img-src CSP', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockAgentEndpoints(page, {
      chatChunks: [
        { type: 'start', messageId: 'asst-cards-v14' },
        { type: 'start-step' },
        {
          type: 'data-ui-card',
          id: 'c-sum',
          data: {
            cardId: 'c-sum',
            cardType: 'wallet-summary',
            title: 'vitalik.eth',
            payload: {
              address: WALLET,
              path: WALLET,
              label: 'vitalik.eth',
              asOf: '2026-12-31T09:50:00Z',
              totalUsd: 10600,
              debtUsd: 300,
              chainCount: 3,
              topChains: [
                { id: 'eth', name: 'Ethereum', valueUsd: 9600, sharePct: 90.6 },
                { id: 'base', name: 'Base', valueUsd: 900, sharePct: 8.5 },
                { id: 'arb', name: 'Arbitrum', valueUsd: 100, sharePct: 0.9 },
              ],
              story: { age: '6 years', firstActiveYear: 2020 },
            },
          },
        },
        {
          type: 'data-ui-card',
          id: 'c-risk',
          data: {
            cardId: 'c-risk',
            cardType: 'risk-alert',
            title: 'DeFi & Concentration Risk',
            payload: {
              totalDebtUsd: 300,
              criticalCount: 1,
              lowHealthCount: 1,
              unpricedCount: 2,
              largestHolding: { name: 'USDC', valueUsd: 10000, sharePct: 94.3 },
              largestChain: { name: 'Ethereum', sharePct: 90.6 },
              debtPositions: [
                {
                  key: 'eth:0x0e2e000000000000000000000000000000000001',
                  protocol: 'Aave V3',
                  chain: 'eth',
                  debtUsd: 100,
                  health: 1.05,
                  liquidationBufferPct: 4.8,
                  severity: 'critical',
                },
              ],
            },
          },
        },
        {
          type: 'data-ui-card',
          id: 'c-cov',
          data: {
            cardId: 'c-cov',
            cardType: 'coverage-check',
            title: 'Coverage: USDC',
            payload: {
              query: 'USDC',
              matchedCount: 1,
              matches: [{ symbol: 'USDC', chain: 'base', chainName: 'Base' }],
            },
          },
        },
        {
          type: 'data-ui-card',
          id: 'c-price-slug',
          data: {
            cardId: 'c-price-slug',
            cardType: 'token-price',
            title: 'ETH Price',
            payload: {
              symbol: 'ETH',
              chain: 'base',
              // Deliberately pass raw lowercase slug to verify client display-name normalization
              chainName: 'base',
              source: 'market',
              priceUsd: 1628.98,
            },
          },
        },
        {
          type: 'data-ui-card',
          id: 'c-tx',
          data: {
            cardId: 'c-tx',
            cardType: 'transfer-list',
            title: 'Recent Transfers (eth)',
            payload: {
              chain: 'eth',
              chains: ['eth'],
              transfers: Array.from({ length: 8 }, (_, idx) => ({
                chain: 'eth',
                timestamp: idx === 0 ? '2027-01-01T00:15:00Z' : `2026-12-31T0${idx}:15:00Z`,
                direction: idx % 2 === 0 ? 'in' : 'out',
                symbol: 'USDC',
                tokenId: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
                amount: `${1000 + idx * 100}`,
                valueUsd: 1000 + idx * 100,
                counterparty: '0x00000000000000000000000000000000000e2e02',
                // Deliberately omit 0x on first row to verify client-side 0x normalization fallback
                txHash:
                  idx === 0
                    ? '56241234567890abcdef1234567890abcdef1234567890abcdef12345678a48d'
                    : `0xabcdef1234567890abcdef123456789${idx}`,
                shortTxHash: idx === 0 ? '562412…a48d' : `0xabcdef…789${idx}`,
              })),
            },
          },
        },
        { type: 'text-start', id: 'txt-v14' },
        { type: 'text-delta', id: 'txt-v14', delta: 'Cards verified cleanly.' },
        { type: 'text-end', id: 'txt-v14' },
        { type: 'finish-step' },
        { type: 'finish', finishReason: 'stop' },
      ],
    });

    const resp = await page.goto(`/${WALLET}`);
    const csp = resp?.headers()['content-security-policy'] ?? '';
    expect(csp).toContain("img-src 'self' data: https:");

    await expect(page.locator('.layer').first()).toBeVisible();
    const drawer = await ensureDrawerOpen(page);
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Show cards');
    await textarea.press('Enter');

    // WalletSummaryCard: 0px corners, hero figure, sequential interactive botanical strata; hides Open wallet when already on this wallet
    const sumCard = drawer.locator('[data-card-type="wallet-summary"]');
    await expect(sumCard).toBeVisible();
    await expect(sumCard).toHaveCSS('border-radius', '0px');
    await expect(sumCard.locator('.agent-card-hero-val')).toContainText('$10,600');
    await expect(sumCard).toContainText('Net of $300 debt');
    await expect(sumCard.locator('.agent-card-action-link')).toHaveCount(0);
    // Clicking Base legend/segment triggers ui_filter_chain -> ?chain=base
    await sumCard.getByRole('button', { name: /Base/ }).first().click();
    await expect(page).toHaveURL(/\?chain=base$/);
    await page.locator('.top').getByRole('button', { name: 'All chains' }).click();
    await expect(page).not.toHaveURL(/chain=base/);

    // RiskAlertCard: verbatim host PositionsTable grammar (inline crimson Health factor, zero pills, flat wash footer)
    const riskCard = drawer.locator('[data-card-type="risk-alert"]');
    await expect(riskCard).toHaveCSS('border-radius', '0px');
    await expect(riskCard.locator('.agent-card-pill')).toHaveCount(0);
    await expect(riskCard.locator('.agent-health-critical').first()).toHaveText('1 critical');
    await expect(riskCard).toContainText('Borrowed $100');
    await expect(riskCard).toContainText('Health factor 1.05 (−4.8% buffer)');
    await expect(riskCard.locator('.agent-card-summary')).toContainText('USDC (94.3%)');

    // CoverageCheckCard opens in a new tab to preserve active wallet chat, and TokenPriceCard normalizes raw chain slugs
    const covCard = drawer.locator('[data-card-type="coverage-check"]');
    const covLink = covCard.locator('a.agent-card-action-link');
    await expect(covLink).toHaveAttribute('target', '_blank');
    await expect(covLink).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(covLink).toHaveText('Browse full coverage ↗');

    const slugPriceCard = drawer.locator('[data-card-type="token-price"]');
    await expect(slugPriceCard).toContainText('· Base');

    // TransferListCard: typographic In/Out (zero pills), verified clickable Etherscan link, expandable wash footer, zero overflow
    const txCard = drawer.locator('[data-card-type="transfer-list"]');
    await expect(txCard).toHaveCSS('border-radius', '0px');
    await expect(txCard.locator('.agent-card-pill')).toHaveCount(0);
    await expect(txCard.locator('.agent-card-head-title')).toHaveText('Recent Transfers');
    await expect(txCard.locator('.agent-card-head-meta')).toHaveText('Ethereum · 6 of 8 txs');
    await expect(txCard.locator('.agent-tx-row')).toHaveCount(6);
    await expect(txCard.locator('.agent-tx-dir').first()).toHaveText('In');
    const firstExplorerLink = txCard.locator('a.agent-tx-link').first();
    await expect(firstExplorerLink).toHaveAttribute(
      'href',
      'https://etherscan.io/tx/0x56241234567890abcdef1234567890abcdef1234567890abcdef12345678a48d',
    );
    await expect(firstExplorerLink).toHaveAttribute('target', '_blank');
    await expect(firstExplorerLink).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    await expect(firstExplorerLink).toContainText('0x562412…a48d');
    const firstTxTime = txCard.locator('.agent-tx-sub span[title]').first();
    await expect(firstTxTime).toHaveText('2027-01-01 00:15 UTC');
    await expect(firstTxTime).toHaveAttribute('title', /Jan 1, 2027/);
    const secondTxTime = txCard.locator('.agent-tx-sub span[title]').nth(1);
    await expect(secondTxTime).toHaveText('2026-12-31 01:15 UTC');
    const txToggle = txCard.getByRole('button', { name: /Show all 8/ });
    await expect(txToggle).toBeVisible();
    await txToggle.click();
    await expect(txCard.locator('.agent-tx-row')).toHaveCount(8);
    await expect(txCard.locator('.agent-card-head-meta')).toHaveText('Ethereum · 8 txs');
    await txCard.getByRole('button', { name: /Show fewer/ }).click();
    await expect(txCard.locator('.agent-tx-row')).toHaveCount(6);
    await expect(txCard.locator('.agent-card-head-meta')).toHaveText('Ethereum · 6 of 8 txs');
    const txOverflow = await txCard.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(txOverflow).toBeLessThanOrEqual(1);
    // Verify narrow 340px mobile viewport keeps cross-year UTC transfer timestamps overflow-free
    await page.setViewportSize({ width: 340, height: 640 });
    expect(await txCard.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  });

  test('ThemeToggle sits between VS and Share, flips Light/Dark immediately across host and Assistant, persists across reload, and fits 1024px docked + 320px phone', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockAgentEndpoints(page);
    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    const toggle = page.getByTestId('theme-toggle');
    const vsBtn = page.getByRole('button', { name: 'Compare with another wallet' });
    const shareBtn = page.getByRole('button', { name: 'Share', exact: true });
    await expect(toggle).toBeVisible();

    // Positioned strictly between VS and Share (Sections -> Ask AI -> VS -> ThemeToggle -> Share)
    const vsBox = (await vsBtn.boundingBox())!;
    const toggleBox = (await toggle.boundingBox())!;
    const shareBox = (await shareBtn.boundingBox())!;
    expect(vsBox.x + vsBox.width).toBeLessThanOrEqual(toggleBox.x + 0.5);
    expect(toggleBox.x + toggleBox.width).toBeLessThanOrEqual(shareBox.x + 0.5);

    // Assistant drawer is open by default at 1280px so we verify both host body and drawer flip together
    const drawer = await ensureDrawerOpen(page);

    // Initial light mode
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(drawer).toHaveCSS('background-color', 'rgb(255, 255, 255)');

    // Click toggle -> instant Dark mode across host body, TopBar, and Assistant drawer
    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(14, 20, 18)');
    await expect(drawer).toHaveCSS('background-color', 'rgb(14, 20, 18)');

    // Reload -> zero-FOUC boot script immediately sets data-theme="dark"
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(14, 20, 18)');

    // Click toggle again -> flips back cleanly to Light mode
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');

    // Zero horizontal scroll at 1024px with Assistant docked AND at 320px narrow phone
    await page.setViewportSize({ width: 1024, height: 768 });
    await ensureDrawerOpen(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

    await page.setViewportSize({ width: 320, height: 640 });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('agent-drawer')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  });

  test('renders WebSourcesCard for web_search with safe https links, inline UTC dates, human-readable step rail, and zero overflow in Light & Dark', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockAgentEndpoints(page, {
      chatChunks: [
        { type: 'start', messageId: 'asst-web-search' },
        { type: 'start-step' },
        {
          type: 'tool-input-available',
          toolCallId: 'call-ws-1',
          toolName: 'web_search',
          input: { query: 'Ethereum Pectra upgrade', contextSize: 'low', recency: 'week' },
        },
        {
          type: 'data-tool-status',
          id: 'ts-ws-1',
          data: {
            toolCallId: 'call-ws-1',
            toolName: 'web_search',
            phase: 'completed',
            durationMs: 680,
          },
        },
        {
          type: 'data-ui-card',
          id: 'card-ws-1',
          data: {
            cardId: 'card-ws-1',
            cardType: 'web-sources',
            title: 'Web Sources',
            payload: {
              query: 'Ethereum Pectra upgrade',
              results: [
                {
                  title: 'Ethereum Pectra Upgrade Goes Live With EIP-7702 Smart Accounts',
                  domain: 'theblock.co',
                  url: 'https://www.theblock.co/post/345678/ethereum-pectra',
                  publishedAt: '2026-12-30',
                },
                {
                  title: 'Pectra Network Upgrade Specification',
                  domain: 'ethereum.org',
                  url: 'https://ethereum.org/en/roadmap/pectra',
                },
                {
                  // Invalid date must be silently omitted while keeping the safe link
                  title: 'CoinDesk Validator Notes',
                  domain: 'coindesk.com',
                  url: 'https://www.coindesk.com/tech/validator-notes',
                  publishedAt: '2026-02-31',
                },
                {
                  // Unsafe link must be filtered out by client defense-in-depth
                  title: 'Malicious Link',
                  domain: 'evil.test',
                  url: 'javascript:alert(1)',
                },
              ],
            },
          },
        },
        {
          type: 'tool-output-available',
          toolCallId: 'call-ws-1',
          output: {
            query: 'Ethereum Pectra upgrade',
            asOfUtc: '2026-12-31',
            count: 3,
            results: [
              {
                title: 'Ethereum Pectra Upgrade Goes Live With EIP-7702 Smart Accounts',
                domain: 'theblock.co',
                publishedAt: '2026-12-30',
                summary: 'Pectra activates EIP-7702 and staking improvements.',
              },
              {
                title: 'Pectra Network Upgrade Specification',
                domain: 'ethereum.org',
                summary: 'Official roadmap overview for Pectra.',
              },
              {
                title: 'CoinDesk Validator Notes',
                domain: 'coindesk.com',
                summary: 'Validator readiness notes.',
              },
            ],
          },
        },
        { type: 'text-start', id: 'txt-ws-1' },
        {
          type: 'text-delta',
          id: 'txt-ws-1',
          delta: 'According to The Block and Ethereum.org, Pectra introduced EIP-7702 smart account features.',
        },
        { type: 'text-end', id: 'txt-ws-1' },
        { type: 'finish-step' },
        { type: 'finish', finishReason: 'stop' },
      ],
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();
    const drawer = await ensureDrawerOpen(page);
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('What changed in Ethereum Pectra?');
    await textarea.press('Enter');

    // WebSourcesCard renders cleanly with 3 safe https links (javascript: filtered out) and inline UTC date
    const wsCard = drawer.locator('[data-card-type="web-sources"]');
    await expect(wsCard).toBeVisible();
    await expect(wsCard.locator('.agent-card-head-title')).toHaveText('Web Sources');
    await expect(wsCard.locator('.agent-card-head-meta')).toHaveText('3 results');

    const links = wsCard.locator('a.agent-source-row');
    await expect(links).toHaveCount(3);
    await expect(links.nth(0)).toHaveAttribute('href', 'https://www.theblock.co/post/345678/ethereum-pectra');
    await expect(links.nth(0)).toHaveAttribute('target', '_blank');
    await expect(links.nth(0)).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    await expect(links.nth(0).locator('.agent-source-domain')).toHaveText('theblock.co · Dec 30, 2026');
    await expect(links.nth(0).locator('.agent-source-arrow')).toHaveText('↗');
    await expect(links.nth(1).locator('.agent-source-domain')).toHaveText('ethereum.org');
    await expect(links.nth(2).locator('.agent-source-domain')).toHaveText('coindesk.com');
    await expect(wsCard).not.toContainText('Invalid Date');
    await expect(wsCard).not.toContainText('Malicious Link');

    // Human-readable step rail with durationMs and zero raw web_search snake_case leaked
    const details = drawer.getByTestId('agent-activity-trace');
    await expect(details).toBeVisible();
    await details.locator('summary').click();
    const rail = details.getByTestId('agent-step-rail');
    await expect(rail).toContainText('Web search');
    await expect(rail).toContainText('680 ms');
    await expect(drawer).not.toContainText('web_search');

    // Zero overflow in Light, Dark, and narrow mobile viewport (320px)
    expect(await wsCard.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await wsCard.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

    await page.setViewportSize({ width: 320, height: 640 });
    expect(await wsCard.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  });

  test('strips empty <thought> </thought> tags with no empty Thinking block and promotes legacy <thought> into Thinking', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockAgentEndpoints(page, {
      chatChunks: [
        { type: 'start', messageId: 'asst-empty-thought' },
        { type: 'start-step' },
        { type: 'reasoning-start', id: 'r-blank' },
        { type: 'reasoning-delta', id: 'r-blank', delta: '   \n ' },
        { type: 'reasoning-end', id: 'r-blank' },
        { type: 'text-start', id: 'txt-empty-thought' },
        { type: 'text-delta', id: 'txt-empty-thought', delta: '<thought> </thought>The portfolio shows $10,600 across 2 chains.' },
        { type: 'text-end', id: 'txt-empty-thought' },
        { type: 'finish-step' },
        { type: 'finish', finishReason: 'stop' },
      ],
      historySession: {
        id: 'sess-legacy-thought',
        title: 'Legacy Thought Session',
        messages: [
          {
            id: 'legacy-u1',
            role: 'user',
            parts: [{ type: 'text', text: 'Check my positions' }],
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'legacy-a1',
            role: 'assistant',
            parts: [
              {
                type: 'text',
                text: '<thought>Checking positions</thought>The portfolio shows Aave V3 exposure.',
              },
            ],
            createdAt: '2026-01-01T00:00:01.000Z',
          },
        ],
      },
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();
    const drawer = await ensureDrawerOpen(page);
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Summarize portfolio');
    await textarea.press('Enter');

    // Empty <thought> </thought> + whitespace-only reasoning: clean text, zero <thought>, zero Activity Trace
    await expect(drawer.locator('.agent-md')).toContainText('The portfolio shows $10,600 across 2 chains.');
    await expect(drawer).not.toContainText('<thought>');
    await expect(drawer.getByTestId('agent-activity-trace')).toHaveCount(0);

    // Load legacy stored session with <thought>Checking positions</thought>: promoted into collapsible Activity Trace
    await drawer.getByRole('button', { name: 'History' }).click();
    await drawer.locator('button.agent-history-select', { hasText: 'Legacy Thought Session' }).click();

    const reasoning = drawer.getByTestId('agent-activity-trace');
    await expect(reasoning).toHaveCount(1);
    await expect(reasoning).not.toHaveAttribute('open', '');
    await expect(reasoning.locator('summary')).toHaveText('Thought');
    await reasoning.locator('summary').click();
    await expect(reasoning).toHaveAttribute('open', '');
    await expect(reasoning).toContainText('Checking positions');
    await expect(drawer.locator('.agent-md')).toContainText('The portfolio shows Aave V3 exposure.');
    await expect(drawer).not.toContainText('<thought>');
  });

  test('History delete button uses crisp monochrome SVG cross with zero red tint in Light & Dark and deletes cleanly', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockAgentEndpoints(page, {
      historySession: {
        id: 'sess-del-1',
        title: 'Monochrome Delete Check',
        messages: [],
      },
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();
    const drawer = await ensureDrawerOpen(page);
    await drawer.getByRole('button', { name: 'History' }).click();
    const popover = drawer.getByTestId('agent-history-panel');
    const delBtn = popover.getByRole('button', { name: 'Delete Monochrome Delete Check' });
    await expect(delBtn.locator('svg')).toHaveCount(1);

    // Hover in Light mode: strictly monochrome var(--ink) = rgb(11, 20, 16), zero red tint
    await delBtn.hover();
    await expect(delBtn).toHaveCSS('color', 'rgb(11, 20, 16)');

    // Flip to Dark mode & re-open History: strictly monochrome var(--ink) = rgb(230, 238, 233), zero red tint
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    if ((await popover.count()) === 0) {
      await drawer.getByRole('button', { name: 'History' }).click();
    }
    await delBtn.hover();
    await expect(delBtn).toHaveCSS('color', 'rgb(230, 238, 233)');

    // Clicking delete removes the session cleanly
    await delBtn.click();
    await expect(popover.getByText('Monochrome Delete Check')).toHaveCount(0);
    await expect(popover).toContainText('No recent chats');
  });

  test('defaults open at >=1280px wallet with zero /api/agent/* requests and no focus steal, persists close across navigation, rotates 5 prompts on New chat, and stays closed on /vs/ and <1280px', async ({ page }) => {
    const agentRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/agent/')) {
        agentRequests.push(req.url());
      }
    });
    await mockAgentEndpoints(page);

    // 1. Desktop 1280x720 wallet page defaults OPEN with ZERO /api/agent/* calls and composer NOT focused
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    const drawer = page.getByTestId('agent-drawer');
    await expect(drawer).toBeVisible();
    await expect(page.getByTestId('ask-ai-trigger')).toHaveText('Ask');
    await expect(drawer.getByRole('textbox', { name: 'Ask Assistant' })).not.toBeFocused();
    expect(agentRequests).toEqual([]);

    // 2. Empty drawer shows 5 ordered prompts; + New chat rotates Slot 4 peer while preserving 5-slot order
    const promptBtns = drawer.getByTestId('agent-suggested-prompts').locator('button');
    await expect(promptBtns).toHaveCount(5);
    const peerBefore = await promptBtns.nth(3).innerText();
    expect(peerBefore).toMatch(/Compare with [a-z0-9.]+\.eth/);
    await drawer.getByRole('button', { name: 'New chat' }).click();
    await expect(promptBtns).toHaveCount(5);
    const peerAfter = await promptBtns.nth(3).innerText();
    expect(peerAfter).toMatch(/Compare with [a-z0-9.]+\.eth/);
    expect(peerAfter).not.toBe(peerBefore);

    // 3. Opening History lazily triggers /api/agent/me and /api/agent/sessions
    await drawer.getByRole('button', { name: 'History' }).click();
    await expect(drawer.getByTestId('agent-history-panel')).toBeVisible();
    await expect(async () => {
      expect(agentRequests.some((u) => u.includes('/api/agent/me'))).toBe(true);
      expect(agentRequests.some((u) => u.includes('/api/agent/sessions'))).toBe(true);
    }).toPass();

    // 4. Closing persists op-agent-open='0' across navigation to another wallet
    await drawer.getByRole('button', { name: 'Close Assistant' }).click();
    await expect(drawer).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('op-agent-open'))).toBe('0');

    await page.goto('/0x00000000000000000000000000000000000e2e02');
    await expect(page.locator('.layer').first()).toBeVisible();
    await expect(drawer).toBeHidden();

    // 5. Explicit open persists op-agent-open='1' and focuses composer
    await page.getByTestId('ask-ai-trigger').click();
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('textbox', { name: 'Ask Assistant' })).toBeFocused();
    expect(await page.evaluate(() => localStorage.getItem('op-agent-open'))).toBe('1');

    // Clear stored preference and verify /vs/ at 1280px and wallet at <1280px default CLOSED
    await page.evaluate(() => localStorage.removeItem('op-agent-open'));
    await page.goto(`/${WALLET}/vs/0x00000000000000000000000000000000000e2e02`);
    await expect(page.locator('.vs-strata').first()).toBeVisible();
    await expect(drawer).toBeHidden();

    for (const vp of [
      { width: 1024, height: 768 },
      { width: 960, height: 900 },
      { width: 768, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto(`/${WALLET}`);
      await expect(page.locator('.layer').first()).toBeVisible();
      await expect(drawer).toBeHidden();
    }
  });

  test('TokensTable hover and focused row wash cleanly wraps circular token icon with >=6px bleed and 0px icon shift', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockAgentEndpoints(page, {
      chatChunks: [
        { type: 'start', messageId: 'asst-focus-token' },
        { type: 'start-step' },
        {
          type: 'data-ui-action',
          id: 'act-focus-usdc',
          data: {
            actionId: 'act-focus-usdc',
            name: 'ui_focus_item',
            args: { kind: 'token', key: 'eth:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' },
          },
        },
        { type: 'text-start', id: 'txt-focus-usdc' },
        { type: 'text-delta', id: 'txt-focus-usdc', delta: 'Highlighted USDC row.' },
        { type: 'text-end', id: 'txt-focus-usdc' },
        { type: 'finish-step' },
        { type: 'finish', finishReason: 'stop' },
      ],
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    const firstRow = page.locator('section[aria-label="Tokens"] tbody tr').first();
    const icon = firstRow.locator('.logo').first();
    await expect(icon).toBeVisible();

    const measureRowAndIcon = async () => {
      const rowBox = (await firstRow.boundingBox())!;
      const iconBox = (await icon.boundingBox())!;
      const lastTextRight = await firstRow.locator('td').last().evaluate((td) => {
        const range = document.createRange();
        range.selectNodeContents(td);
        return range.getBoundingClientRect().right;
      });
      return { rowBox, iconBox, lastTextRight };
    };

    // 1. Rest geometry
    const rest = await measureRowAndIcon();
    expect(rest.rowBox.x).toBeLessThanOrEqual(rest.iconBox.x - 6);
    expect(rest.rowBox.x + rest.rowBox.width).toBeGreaterThanOrEqual(rest.lastTextRight + 4);

    // 2. Hovered geometry: wash appears, icon stays pixel-locked (Δ <= 0.5px), >= 6px bleed on left
    await firstRow.hover();
    const hovered = await measureRowAndIcon();
    expect(Math.abs(hovered.iconBox.x - rest.iconBox.x)).toBeLessThanOrEqual(0.5);
    expect(hovered.rowBox.x).toBeLessThanOrEqual(hovered.iconBox.x - 6);
    expect(hovered.rowBox.x + hovered.rowBox.width).toBeGreaterThanOrEqual(hovered.lastTextRight + 4);
    await expect(firstRow).toHaveCSS('background-color', 'rgb(242, 245, 243)');

    // 3. Focused row state (via ui_focus_item): icon stays pixel-locked and enclosed by wash
    const drawer = await ensureDrawerOpen(page);
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Highlight USDC');
    await textarea.press('Enter');
    await expect(firstRow).toHaveClass(/agent-focused-row/);
    const focused = await measureRowAndIcon();
    expect(Math.abs(focused.iconBox.x - rest.iconBox.x)).toBeLessThanOrEqual(0.5);
    expect(focused.rowBox.x).toBeLessThanOrEqual(focused.iconBox.x - 6);
    expect(focused.rowBox.x + focused.rowBox.width).toBeGreaterThanOrEqual(focused.lastTextRight + 4);

    // 4. Zero horizontal scroll on desktop 1280px and mobile 390px
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  });

  test('renders polished HoldingsListCard (subtotal USD, Unpriced, human chain names, fingerprint dedupe) and TransferListCard (no e- notation, tx_id, Unpriced, noise note)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const dupDustPayload = {
      filter: 'dust',
      chainFilter: null,
      totalMatchedCount: 2,
      shownTotalUsd: 30,
      tokens: [
        { key: 'matic:0x1', symbol: 'POL', chains: ['matic', 'bsc'], amount: 55.25, valueUsd: 22, sharePct: 0.2 },
        { key: 'arb:0x2', symbol: 'ARB', chains: ['arb', 'op'], amount: 12.5, valueUsd: 8, sharePct: 0.1 },
      ],
      positions: [],
    };

    await mockAgentEndpoints(page, {
      chatChunks: [
        { type: 'start', messageId: 'asst-r28' },
        { type: 'start-step' },
        {
          type: 'data-ui-card',
          id: 'h-first',
          data: {
            cardId: 'h-first',
            cardType: 'holdings-list',
            title: 'Holdings Breakdown',
            payload: dupDustPayload,
          },
        },
        // Duplicate holdings-list with different title but identical ordered item keys -> deduped!
        {
          type: 'data-ui-card',
          id: 'h-dup',
          data: {
            cardId: 'h-dup',
            cardType: 'holdings-list',
            title: 'Dust Tokens (< $10)',
            payload: dupDustPayload,
          },
        },
        {
          type: 'data-ui-card',
          id: 'h-unpriced',
          data: {
            cardId: 'h-unpriced',
            cardType: 'holdings-list',
            title: 'Unpriced Tokens',
            payload: {
              filter: 'unpriced',
              chainFilter: null,
              totalMatchedCount: 1,
              shownTotalUsd: 0,
              tokens: [
                { key: 'bsc:0xunp', symbol: 'MYSTERY', chains: ['bsc'], valueUsd: 0, unpriced: true },
              ],
              positions: [],
            },
          },
        },
        {
          type: 'data-ui-card',
          id: 'price-micro-r29',
          data: {
            cardId: 'price-micro-r29',
            cardType: 'token-price',
            title: 'PEPE Price',
            payload: {
              symbol: 'PEPE',
              name: 'Pepe',
              chain: 'eth',
              chainName: 'Ethereum',
              source: 'market',
              priceUsd: 4.521e-7,
              price24hAgoUsd: 4.21e-7,
              change24hUsd: 3.11e-8,
              change24hPct: 7.39,
              updatedAt: '2026-12-31T09:22:00Z',
              walletHolding: { amount: 7.778e-8, valueUsd: 0, chains: ['eth'] },
            },
          },
        },
        {
          type: 'data-ui-card',
          id: 'tx-r28',
          data: {
            cardId: 'tx-r28',
            cardType: 'transfer-list',
            title: 'Recent Transfers',
            payload: {
              chain: 'eth',
              chains: ['eth'],
              filteredNoiseCount: 4,
              transfers: [
                {
                  chain: 'eth',
                  timestamp: '2026-12-31T08:15:00Z',
                  direction: 'in',
                  symbol: 'ETH',
                  tokenId: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
                  amount: '0.00000007778',
                  numericAmount: 7.778e-8,
                  valueUsd: null,
                  counterparty: '0x00000000000000000000000000000000000e2e02',
                  txHash: '0x71d50c1234567890abcdef1234567890abcdef1234567890abcdef12345ed31b',
                },
                {
                  chain: 'eth',
                  timestamp: '2026-12-31T07:15:00Z',
                  direction: 'in',
                  symbol: 'ManhattAIn',
                  tokenId: '0xdead000000000000000000000000000000000099',
                  amount: '170,000,000',
                  numericAmount: 170000000,
                  valueUsd: null,
                  unpriced: true,
                  counterparty: '0x00000000000000000000000000000000000e2e02',
                  txHash: '0x99aa0c1234567890abcdef1234567890abcdef1234567890abcdef12345eabcd',
                },
              ],
            },
          },
        },
        { type: 'text-start', id: 'txt-r28' },
        { type: 'text-delta', id: 'txt-r28', delta: 'Audited holdings and transfers.' },
        { type: 'text-end', id: 'txt-r28' },
        { type: 'finish-step' },
        { type: 'finish', finishReason: 'stop' },
      ],
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();
    const drawer = await ensureDrawerOpen(page);
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Audit dust and transfers');
    await textarea.press('Enter');

    // Global host-native invariants: 0px corners, zero .agent-card-pill boxes, zero faux-bold 700 <strong> tags inside cards
    await expect(drawer.locator('.agent-card .agent-card-pill')).toHaveCount(0);
    await expect(drawer.locator('.agent-card strong')).toHaveCount(0);

    // Content-fingerprint dedupe collapses the 2 identical holdings-list cards into 1 (leaving 2 total: Holdings Breakdown + Unpriced Tokens)
    const holdingsCards = drawer.locator('[data-card-type="holdings-list"]');
    await expect(holdingsCards).toHaveCount(2);

    const firstHoldings = holdingsCards.nth(0);
    await expect(firstHoldings).toHaveCSS('border-radius', '0px');
    await expect(firstHoldings.locator('.agent-card-head-title')).toHaveCSS('font-weight', '500');
    await expect(firstHoldings.locator('.agent-card-head-title')).toHaveText('Holdings Breakdown');
    await expect(firstHoldings.locator('.agent-card-head-meta')).toHaveText('$30');
    await expect(firstHoldings).not.toContainText('shown');
    await expect(firstHoldings).toContainText('Polygon, BNB Chain');
    await expect(firstHoldings).toContainText('Arbitrum, OP');
    await expect(firstHoldings).not.toContainText('matic');
    await expect(firstHoldings).not.toContainText('bsc');

    const unpricedCard = holdingsCards.nth(1);
    await expect(unpricedCard.locator('.agent-card-head-meta')).toHaveText('No price');
    await expect(unpricedCard).not.toContainText('shown');
    await expect(unpricedCard.locator('.agent-card-unpriced')).toHaveText('—');
    await expect(unpricedCard.locator('.agent-card-unpriced')).toHaveAttribute('aria-label', 'Unpriced');
    await expect(unpricedCard).not.toContainText('$0');
    await expect(unpricedCard).toContainText('BNB Chain');

    // TokenPriceCard: renders <sub class="zeros">6</sub> for $0.0000004521 with full tooltip, clean header (zero "Live" / raw UTC filler), and zero e- notation
    const microPriceCard = drawer.locator('[data-card-type="token-price"]');
    await expect(microPriceCard.locator('.agent-card-head-meta')).toHaveCount(0);
    await expect(microPriceCard.locator('.agent-card-hero-val')).toHaveCSS('font-weight', '500');
    await expect(microPriceCard.locator('.agent-card-hero-val sub.zeros')).toHaveText('6');
    await expect(microPriceCard.locator('.agent-card-hero-val [title="$0.0000004521"]')).toHaveCount(1);
    await expect(microPriceCard).not.toContainText('e-');

    // TransferListCard: renders <sub class="zeros">7</sub> (0.0₇7778) with full-precision title tooltip, verified clickable Etherscan link, typographic In, understated — for unpriced, filtered noise footer
    const txCard = drawer.locator('[data-card-type="transfer-list"]');
    const firstAmt = txCard.locator('.agent-tx-amt').first();
    await expect(firstAmt.locator('sub.zeros')).toHaveText('7');
    await expect(firstAmt).toHaveAttribute('title', '0.00000007778');
    await expect(firstAmt.locator('[aria-hidden="true"]')).toHaveText('0.077778');
    await expect(txCard).not.toContainText('e-');
    await expect(txCard.locator('.agent-tx-dir').first()).toHaveText('In');
    const txLink = txCard.locator('a.agent-tx-link').first();
    await expect(txLink).toHaveAttribute(
      'href',
      'https://etherscan.io/tx/0x71d50c1234567890abcdef1234567890abcdef1234567890abcdef12345ed31b',
    );
    await expect(txLink).toHaveAttribute('target', '_blank');
    await expect(txLink).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    await expect(txLink).toContainText('0x71d50c…d31b');
    await expect(txCard.locator('.agent-card-unpriced')).toHaveText('—');
    await expect(txCard.locator('.agent-card-summary')).toContainText('Filtered 4 unverified / dust transfers');
  });

  test('supports invisible left-edge drag-to-resize (340..880px), reload persistence, viewport shrink clamping, double-click reset, and hides handle on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await mockAgentEndpoints(page);
    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    const drawer = page.getByTestId('agent-drawer');
    await expect(drawer).toBeVisible();
    const handle = drawer.locator('[role="separator"][aria-label="Resize assistant panel"]');
    await expect(handle).toBeVisible();
    await expect(handle).toHaveAttribute('aria-valuemax', '880');

    // Default width at 1600px: clamp(340px, 28vw=448px, 460px) = 448px
    const initialDrawerBox = (await drawer.boundingBox())!;
    expect(Math.abs(initialDrawerBox.width - 448)).toBeLessThanOrEqual(2);

    // Drag left seam leftward by 460px -> expands past 680px up to 880px ceiling while preserving >= 540px host width
    const handleBox = (await handle.boundingBox())!;
    const startX = handleBox.x + handleBox.width / 2;
    const startY = handleBox.y + 120;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 460, startY, { steps: 8 });
    await page.mouse.up();

    const resizedDrawerBox = (await drawer.boundingBox())!;
    expect(resizedDrawerBox.width).toBeGreaterThan(720);
    expect(resizedDrawerBox.width).toBeLessThanOrEqual(880);

    const hostBox = (await page.locator('.agent-host').boundingBox())!;
    expect(hostBox.width).toBeGreaterThanOrEqual(440);
    expect(Math.abs(hostBox.width + resizedDrawerBox.width - 1600)).toBeLessThanOrEqual(1);
    expect(await page.locator('.agent-host').evaluate((el) => parseFloat(getComputedStyle(el).paddingRight))).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1600);

    // Width persists in localStorage['op-agent-width'] across reload
    const storedWidth = await page.evaluate(() => localStorage.getItem('op-agent-width'));
    expect(Number(storedWidth)).toBeGreaterThan(720);
    expect(Number(storedWidth)).toBeLessThanOrEqual(880);
    await page.reload();
    await expect(drawer).toBeVisible();
    const reloadedBox = (await drawer.boundingBox())!;
    expect(Math.abs(reloadedBox.width - Number(storedWidth))).toBeLessThanOrEqual(2);

    // Shrinking viewport to 1100x800, 960x900, and 768x900 auto-clamps width cleanly in CSS while keeping >= 440px host width
    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(async () => {
      const clampedBox = (await drawer.boundingBox())!;
      expect(clampedBox.width).toBeLessThanOrEqual(660);
      expect(clampedBox.width).toBeGreaterThanOrEqual(300);
      const shrunkHost = (await page.locator('.agent-host').boundingBox())!;
      expect(shrunkHost.width).toBeGreaterThanOrEqual(439);
    }).toPass();

    await page.setViewportSize({ width: 960, height: 900 });
    await expect(handle).toBeVisible();
    await expect(async () => {
      const clampedBox = (await drawer.boundingBox())!;
      expect(clampedBox.width).toBeLessThanOrEqual(520);
      expect(clampedBox.width).toBeGreaterThanOrEqual(300);
      const shrunkHost = (await page.locator('.agent-host').boundingBox())!;
      expect(shrunkHost.width).toBeGreaterThanOrEqual(439);
    }).toPass();

    await page.setViewportSize({ width: 768, height: 900 });
    await expect(handle).toBeVisible();
    await expect(async () => {
      const clampedBox = (await drawer.boundingBox())!;
      expect(clampedBox.width).toBeLessThanOrEqual(328);
      expect(clampedBox.width).toBeGreaterThanOrEqual(300);
      const shrunkHost = (await page.locator('.agent-host').boundingBox())!;
      expect(shrunkHost.width).toBeGreaterThanOrEqual(439);
    }).toPass();

    // Return to 1600px and double-click handle -> clears op-agent-width and resets to ~448px default
    await page.setViewportSize({ width: 1600, height: 900 });
    await handle.dblclick();
    expect(await page.evaluate(() => localStorage.getItem('op-agent-width'))).toBeNull();
    await expect(async () => {
      const resetBox = (await drawer.boundingBox())!;
      expect(Math.abs(resetBox.width - 448)).toBeLessThanOrEqual(2);
    }).toPass();

    // Mobile 390x844 hides the resize handle cleanly
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(handle).toBeHidden();
  });

  test('renders host-native monochrome EditorialSparkline (right Y-axis, pure X-axis, hover scrub), 4-col HoldingsListCard, and 2-col WebSourcesCard at wide drawer width in Light & Dark modes', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.addInitScript(() => {
      window.localStorage.setItem('op-agent-width', '780');
    });

    await mockAgentEndpoints(page, {
      chatChunks: [
        { type: 'start', messageId: 'asst-spark-r31' },
        { type: 'start-step' },
        {
          type: 'data-ui-card',
          id: 'price-spark-r31',
          data: {
            cardId: 'price-spark-r31',
            cardType: 'token-price',
            title: 'BTC Price',
            payload: {
              symbol: 'BTC',
              name: 'Bitcoin',
              chain: null,
              chainName: null,
              source: 'cex',
              priceUsd: 96420.5,
              price24hAgoUsd: 94100.0,
              change24hUsd: 2320.5,
              change24hPct: 2.47,
              updatedAt: '2026-12-31T10:00:00Z',
              history7d: {
                highUsd: 97200,
                lowUsd: 91200,
                volume24h: 25000,
                points: [
                  { time: '2026-12-25T00:00:00Z', close: 91500 },
                  { time: '2026-12-26T00:00:00Z', close: 92400 },
                  { time: '2026-12-27T00:00:00Z', close: 93800 },
                  { time: '2026-12-28T00:00:00Z', close: 93100 },
                  { time: '2026-12-29T00:00:00Z', close: 94900 },
                  { time: '2026-12-30T00:00:00Z', close: 95600 },
                  { time: '2026-12-31T00:00:00Z', close: 96420.5 },
                ],
              },
            },
          },
        },
        {
          type: 'data-ui-card',
          id: 'trend-spark-r31',
          data: {
            cardId: 'trend-spark-r31',
            cardType: 'value-trend',
            title: '7-Day Value Trend',
            payload: {
              startUsd: 10000,
              endUsd: 10600,
              deltaUsd: 600,
              deltaPct: 6.0,
              high: { time: '2026-12-29T16:00:00Z', valueUsd: 11200 },
              low: { time: '2026-12-26T04:00:00Z', valueUsd: 9800 },
              maxDrawdownPct: 5.36,
              points: [
                { time: '2026-12-25T00:00:00Z', value: 10000 },
                { time: '2026-12-26T04:00:00Z', value: 9800 },
                { time: '2026-12-28T12:00:00Z', value: 10400 },
                { time: '2026-12-29T16:00:00Z', value: 11200 },
                { time: '2026-12-31T00:00:00Z', value: 10600 },
              ],
            },
          },
        },
        {
          type: 'data-ui-card',
          id: 'holdings-wide-r31',
          data: {
            cardId: 'holdings-wide-r31',
            cardType: 'holdings-list',
            title: 'Holdings Breakdown',
            payload: {
              filter: 'all',
              chainFilter: null,
              totalMatchedCount: 2,
              shownTotalUsd: 10000,
              tokens: [
                { key: 'eth:0xusdc', symbol: 'USDC', chains: ['eth'], amount: 9000, valueUsd: 9000, sharePct: 90.0 },
                { key: 'base:0xeth', symbol: 'ETH', chains: ['base'], amount: 0.4, valueUsd: 1000, sharePct: 10.0 },
              ],
              positions: [],
            },
          },
        },
        {
          type: 'data-ui-card',
          id: 'sources-wide-r31',
          data: {
            cardId: 'sources-wide-r31',
            cardType: 'web-sources',
            title: 'Web Sources',
            payload: {
              query: 'Bitcoin market update',
              results: [
                { title: 'Bitcoin Holds Above $96K Ahead of Year End', domain: 'theblock.co', url: 'https://www.theblock.co/post/1' },
                { title: 'Institutional ETF Inflows Reach Record High', domain: 'coindesk.com', url: 'https://www.coindesk.com/markets/2' },
              ],
            },
          },
        },
        { type: 'text-start', id: 'txt-spark-r31' },
        { type: 'text-delta', id: 'txt-spark-r31', delta: 'BTC, wallet trend, holdings, and web sources rendered.' },
        { type: 'text-end', id: 'txt-spark-r31' },
        { type: 'finish-step' },
        { type: 'finish', finishReason: 'stop' },
      ],
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();
    const drawer = await ensureDrawerOpen(page);
    const drawerBox = (await drawer.boundingBox())!;
    expect(drawerBox.width).toBeGreaterThanOrEqual(760);

    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Show BTC 7d price, trend, holdings, and sources');
    await textarea.press('Enter');

    const priceCard = drawer.locator('[data-card-type="token-price"]');
    const trendCard = drawer.locator('[data-card-type="value-trend"]');
    const holdingsCard = drawer.locator('[data-card-type="holdings-list"]');
    const sourcesCard = drawer.locator('[data-card-type="web-sources"]');
    await expect(priceCard).toBeVisible();
    await expect(trendCard).toBeVisible();
    await expect(holdingsCard).toBeVisible();
    await expect(sourcesCard).toBeVisible();

    // Clean deduplicated headers: TokenPriceCard shows crisp "7D" (no "· Live" / "· Market"); TrendCard with "7-Day Value Trend" suppresses redundant "7D"
    await expect(priceCard.locator('.agent-card-head-meta')).toHaveText('7D');
    await expect(priceCard).not.toContainText('· Live');
    await expect(priceCard).not.toContainText('· Market');
    await expect(trendCard.locator('.agent-card-head-meta')).toHaveCount(0);
    await expect(priceCard).not.toContainText('daily close');
    await expect(trendCard).not.toContainText('7D · 4h');
    await expect(drawer.locator('.agent-card .agent-card-pill')).toHaveCount(0);

    const assertSparklineGeometry = async (
      card: ReturnType<typeof drawer.locator>,
      expectedTrend: 'up' | 'down' | 'flat',
    ) => {
      await expect(card).toHaveCSS('border-radius', '0px');
      const sparkBox = card.locator('.agent-spark-box');
      await expect(sparkBox).toHaveAttribute('data-trend', expectedTrend);
      const svg = card.locator('svg.agent-spark-svg');
      await expect(svg).toBeVisible();
      await expect(svg).toHaveAttribute('preserveAspectRatio', 'none');
      // Semantic directional curve: unique per-instance linearGradient, 3 dashed gridlines + 1 opening reference line, dot-free at rest
      await expect(svg.locator('linearGradient')).toHaveCount(1);
      await expect(svg.locator('line.agent-spark-grid')).toHaveCount(3);
      await expect(svg.locator('line.agent-spark-open-ref')).toHaveCount(1);
      await expect(svg.locator('path.agent-spark-line')).toHaveAttribute(
        'stroke',
        'var(--spark-stroke, var(--ink))',
      );
      await expect(card.locator('.agent-spark-end-dot')).toHaveCount(0);
      await expect(card.locator('.agent-spark-dot')).toHaveCount(0);

      // Dedicated right Y-axis with 3 numeric ticks sitting strictly to the right of SVG plot (zero overlap, no H/L prefix)
      const yAxis = card.locator('.agent-spark-yaxis');
      await expect(yAxis.locator('.agent-spark-ytick')).toHaveCount(3);
      await expect(yAxis).not.toContainText('H ');
      await expect(yAxis).not.toContainText('L ');
      const svgBox = (await svg.boundingBox())!;
      const yBox = (await yAxis.boundingBox())!;
      expect(svgBox.width).toBeGreaterThan(520);
      expect(yBox.x).toBeGreaterThanOrEqual(svgBox.x + svgBox.width - 1);

      // Pure X-axis dates (4 wide ticks visible at wide drawer width)
      const wideX = card.locator('.agent-spark-xaxis-wide');
      await expect(wideX).toBeVisible();
      expect(await wideX.locator('span').count()).toBeGreaterThanOrEqual(3);
    };

    // Light mode geometry + unique gradient IDs across multiple charts on the same page
    await assertSparklineGeometry(priceCard, 'up');
    await assertSparklineGeometry(trendCard, 'up');
    const priceGradId = await priceCard.locator('svg linearGradient').getAttribute('id');
    const trendGradId = await trendCard.locator('svg linearGradient').getAttribute('id');
    expect(priceGradId).toBeTruthy();
    expect(trendGradId).toBeTruthy();
    expect(priceGradId).not.toBe(trendGradId);

    // Inline semantic hero delta + clean non-redundant footer stats
    await expect(priceCard.getByTestId('price-hero-delta')).toContainText('+$2,320.50 (+2.47%)');
    await expect(priceCard.getByTestId('price-hero-delta')).toHaveAttribute('data-trend', 'up');
    await expect(trendCard.getByTestId('trend-hero-delta')).toContainText('+$600 (+6.00%)');
    await expect(trendCard.getByTestId('trend-hero-delta')).toHaveAttribute('data-trend', 'up');
    await expect(priceCard.locator('.agent-card-summary')).toContainText('24h open');
    await expect(priceCard.locator('.agent-card-summary')).toContainText('7d change');
    await expect(trendCard.locator('.agent-card-summary')).toContainText('7d change');
    await expect(trendCard.locator('.agent-card-summary')).toContainText('+$600');
    await expect(trendCard.locator('.agent-card-summary .agent-stat-pct')).toContainText('(+6.00%)');

    // Evenly distributed borderless wash footer grid at wide drawer width (>= 760px): rightmost stat sits in the right half
    for (const card of [priceCard, trendCard]) {
      const cardBox = (await card.boundingBox())!;
      const stats = card.locator('.agent-card-summary .agent-card-stat');
      const count = await stats.count();
      expect(count).toBeGreaterThanOrEqual(3);
      const lastStatBox = (await stats.nth(count - 1).boundingBox())!;
      expect(lastStatBox.x).toBeGreaterThan(cardBox.x + cardBox.width * 0.5);
    }

    // HoldingsListCard @container (min-width: 520px): reveals Amount & Share columns cleanly
    await expect(holdingsCard.locator('.agent-holdings-head')).toBeVisible();
    await expect(holdingsCard.locator('.agent-holdings-col-amt').nth(1)).toBeVisible();
    await expect(holdingsCard.locator('.agent-holdings-col-amt').nth(1)).toHaveText('9,000');
    await expect(holdingsCard.locator('.agent-holdings-col-share').nth(1)).toBeVisible();
    await expect(holdingsCard.locator('.agent-holdings-col-share').nth(1)).toHaveText('90.0%');

    // WebSourcesCard @container (min-width: 520px): 2-column side-by-side grid
    const src0 = (await sourcesCard.locator('a.agent-source-row').nth(0).boundingBox())!;
    const src1 = (await sourcesCard.locator('a.agent-source-row').nth(1).boundingBox())!;
    expect(src1.x).toBeGreaterThan(src0.x + 100);
    expect(Math.abs(src1.y - src0.y)).toBeLessThanOrEqual(2);

    // Interactive pointer scrubbing on TokenPriceCard (left edge -> Dec 25 $91,500.00 -> leave restores $96,420.50)
    await expect(priceCard.locator('.agent-card-hero-val')).toHaveText('$96,420.50');
    const pricePlotBox = (await priceCard.locator('.agent-spark-plot').boundingBox())!;
    await page.mouse.move(pricePlotBox.x + 2, pricePlotBox.y + pricePlotBox.height / 2);
    await expect(priceCard.locator('.agent-card-hero-val')).toHaveText('$91,500.00');
    await expect(priceCard.getByTestId('spark-scrub-tag')).toHaveText('Dec 25');
    await expect(priceCard.locator('.agent-spark-guide')).toBeVisible();
    const dotBox = (await priceCard.locator('.agent-spark-dot').boundingBox())!;
    expect(Math.abs(dotBox.width - dotBox.height)).toBeLessThanOrEqual(0.5);
    await page.mouse.move(0, 0);
    await expect(priceCard.locator('.agent-card-hero-val')).toHaveText('$96,420.50');
    await expect(priceCard.getByTestId('spark-scrub-tag')).toHaveCount(0);
    await expect(priceCard.locator('.agent-spark-guide')).toHaveCount(0);
    await expect(priceCard.locator('.agent-spark-dot')).toHaveCount(0);

    // Interactive pointer scrubbing on ValueTrendCard (75% across -> Dec 29 · 16:00 UTC $11,200 -> leave restores $10,600)
    await expect(trendCard.locator('.agent-card-hero-val')).toHaveText('$10,600');
    const trendPlotBox = (await trendCard.locator('.agent-spark-plot').boundingBox())!;
    await page.mouse.move(
      trendPlotBox.x + trendPlotBox.width * 0.75,
      trendPlotBox.y + trendPlotBox.height / 2,
    );
    await expect(trendCard.locator('.agent-card-hero-val')).toHaveText('$11,200');
    await expect(trendCard.getByTestId('spark-scrub-tag')).toHaveText('Dec 29 · 16:00 UTC');
    await expect(trendCard.locator('.agent-spark-guide')).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(trendCard.locator('.agent-card-hero-val')).toHaveText('$10,600');
    await expect(trendCard.getByTestId('spark-scrub-tag')).toHaveCount(0);

    // Dark mode geometry + zero overflow
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await assertSparklineGeometry(priceCard, 'up');
    await assertSparklineGeometry(trendCard, 'up');
    expect(await priceCard.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await trendCard.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  });

  test('History popover aligns 1:1 with message column and composer at 400px & 720px, scrolls independently, and blocks scroll bleed-through for both overflowing and short lists', async ({ page }) => {
    let sessionCount = 12;

    await page.setViewportSize({ width: 1440, height: 800 });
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

    const long90Title =
      'Check the live ETH market price, 24h change, and 7-day trading range across all major CEX.';
    expect(long90Title.length).toBe(90);

    await page.route('**/api/agent/sessions?*', async (route) => {
      const sessions = Array.from({ length: sessionCount }, (_, idx) => ({
        id: `sess-scroll-${idx + 1}`,
        ownerUserId: null,
        ownerAnonId: 'anon-e2e',
        scopeKey: `wallet:${WALLET}`,
        title:
          idx === 0
            ? long90Title
            : `Portfolio Audit Session #${idx + 1} with long title for full-width testing`,
        createdAt: `2026-01-${String(12 - Math.min(idx, 11)).padStart(2, '0')}T00:00:00.000Z`,
        updatedAt: `2026-01-${String(12 - Math.min(idx, 11)).padStart(2, '0')}T00:00:00.000Z`,
      }));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ sessions }),
      });
    });

    const longMarkdown = Array.from(
      { length: 28 },
      (_, i) => `- Audit point ${i + 1}: Detailed breakdown of cross-chain holdings and DeFi liquidity exposure.`,
    ).join('\n');

    await page.route('**/api/agent/chat', async (route) => {
      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'x-vercel-ai-ui-message-stream': 'v1',
          'X-Agent-Session-Id': 'sess-scroll-1',
        },
        body: sseStream([
          { type: 'start', messageId: 'asst-long-body' },
          { type: 'start-step' },
          {
            type: 'data-ui-card',
            id: 'card-align-1',
            data: {
              cardId: 'card-align-1',
              cardType: 'risk-alert',
              title: 'DeFi & Concentration Risk',
              payload: { totalDebtUsd: 0, criticalCount: 0, lowHealthCount: 0, debtPositions: [] },
            },
          },
          { type: 'text-start', id: 'txt-long' },
          { type: 'text-delta', id: 'txt-long', delta: longMarkdown },
          { type: 'text-end', id: 'txt-long' },
          { type: 'finish-step' },
          { type: 'finish', finishReason: 'stop' },
        ]),
      });
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();
    const drawer = await ensureDrawerOpen(page);

    // Populate message stream so .agent-body overflows vertically and has a card to check alignment against
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Give me a long portfolio audit');
    await textarea.press('Enter');
    await expect(drawer.locator('[data-card-type="risk-alert"]')).toBeVisible();

    const bodyEl = drawer.locator('.agent-body');
    const composerBoxEl = drawer.locator('.agent-composer-box');
    const cardEl = drawer.locator('[data-card-type="risk-alert"]');
    const historyBtn = drawer.getByRole('button', { name: 'History' });
    const historyPopover = drawer.getByTestId('agent-history-panel');
    const historyList = historyPopover.locator('.agent-history-list');

    // 1. Check 1:1 horizontal alignment (<= 1.5px) at BOTH 400px and 720px drawer widths
    for (const width of [400, 720]) {
      await page.evaluate((w) => {
        window.localStorage.setItem('op-agent-width', String(w));
      }, width);
      await page.reload();
      await expect(page.locator('.layer').first()).toBeVisible();
      await expect(drawer).toBeVisible();

      if ((await cardEl.count()) === 0) {
        await textarea.fill('Give me a long portfolio audit');
        await textarea.press('Enter');
        await expect(cardEl).toBeVisible();
      }

      await historyBtn.click();
      await expect(historyPopover).toBeVisible();
      await expect(historyPopover).toHaveCSS('border-radius', '0px');

      const popBox = (await historyPopover.boundingBox())!;
      const compBox = (await composerBoxEl.boundingBox())!;
      const cardBox = (await cardEl.boundingBox())!;

      expect(Math.abs(popBox.x - compBox.x)).toBeLessThanOrEqual(1.5);
      expect(Math.abs((popBox.x + popBox.width) - (compBox.x + compBox.width))).toBeLessThanOrEqual(1.5);
      expect(Math.abs(popBox.x - cardBox.x)).toBeLessThanOrEqual(1.5);

      const firstTitle = historyPopover.locator('.agent-history-title').first();
      await expect(firstTitle).toHaveText(long90Title);
      await expect(firstTitle).toHaveAttribute('title', long90Title);
      if (width === 720) {
        // At 720px drawer width, the full 90-char title renders completely untruncated (no CSS ellipsis clipping)
        const clipped = await firstTitle.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
        expect(clipped).toBe(false);
      }

      await page.keyboard.press('Escape');
      await expect(historyPopover).toHaveCount(0);
    }

    // 2. Overflowing History (12 sessions): pre-scroll .agent-body to mid-position, open History, wheel over popover -> list scrolls, body stays 100% locked even past bottom
    const bodyScrollBefore = await bodyEl.evaluate((el) => {
      el.scrollTop = 120;
      return el.scrollTop;
    });
    expect(bodyScrollBefore).toBeGreaterThan(0);

    await historyBtn.click();
    await expect(historyList.locator('.agent-history-item')).toHaveCount(12);
    const popBox12 = (await historyPopover.boundingBox())!;
    await page.mouse.move(popBox12.x + popBox12.width / 2, popBox12.y + popBox12.height / 2);
    await page.mouse.wheel(0, 400);

    await expect(async () => {
      const listTop = await historyList.evaluate((el) => el.scrollTop);
      expect(listTop).toBeGreaterThan(0);
    }).toPass();
    expect(await bodyEl.evaluate((el) => el.scrollTop)).toBe(bodyScrollBefore);

    // Wheel further past the bottom of the history list -> still 0px drift on .agent-body!
    await page.mouse.wheel(0, 800);
    await page.mouse.wheel(0, 800);
    expect(await bodyEl.evaluate((el) => el.scrollTop)).toBe(bodyScrollBefore);

    // Clicking the transparent scrim below History closes History cleanly
    const scrim = drawer.getByTestId('agent-history-scrim');
    await expect(scrim).toBeVisible();
    await scrim.click({ position: { x: 40, y: 460 } });
    await expect(historyPopover).toHaveCount(0);

    // 3. Short non-overflowing History (2 sessions): wheeling over popover still causes 0px drift on .agent-body
    sessionCount = 2;
    await historyBtn.click();
    await expect(historyList.locator('.agent-history-item')).toHaveCount(2);
    const popBox2 = (await historyPopover.boundingBox())!;
    await page.mouse.move(popBox2.x + popBox2.width / 2, popBox2.y + popBox2.height / 2);
    await page.mouse.wheel(0, 400);
    expect(await bodyEl.evaluate((el) => el.scrollTop)).toBe(bodyScrollBefore);

    // Escape closes History and restores normal wheel scrolling on .agent-body
    await page.keyboard.press('Escape');
    await expect(historyPopover).toHaveCount(0);
    const bodyBox = (await bodyEl.boundingBox())!;
    await page.mouse.move(bodyBox.x + bodyBox.width / 2, bodyBox.y + bodyBox.height / 2);
    await page.mouse.wheel(0, 200);
    await expect(async () => {
      expect(await bodyEl.evaluate((el) => el.scrollTop)).not.toBe(bodyScrollBefore);
    }).toPass();
  });

  test('keeps same-page drawer mounted when closed mid-stream, shows quiet Ask pulse dot, and reveals completed response on reopen', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    let releaseChat!: () => void;
    const chatGate = new Promise<void>((resolve) => {
      releaseChat = resolve;
    });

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

    await page.route('**/api/agent/chat', async (route) => {
      await chatGate;
      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'x-vercel-ai-ui-message-stream': 'v1',
          'X-Agent-Session-Id': 'sess-keepalive-1',
        },
        body: sseStream([
          { type: 'start', messageId: 'asst-keepalive' },
          { type: 'start-step' },
          {
            type: 'data-ui-card',
            id: 'card-ka-1',
            data: {
              cardId: 'card-ka-1',
              cardType: 'holdings-list',
              title: 'Holdings on Ethereum',
              payload: {
                address: WALLET,
                chainFilter: 'eth',
                filter: 'all',
                shownTotalUsd: 7.78,
                totalMatchedCount: 1,
                tokens: [
                  {
                    key: 'eth:0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
                    symbol: 'ETH',
                    amount: 0.00476,
                    priceUsd: 1634.86,
                    valueUsd: 7.78,
                    sharePct: 100,
                    chains: ['eth'],
                    logoUrl: null,
                  },
                ],
                positions: [],
              },
            },
          },
          { type: 'text-start', id: 'txt-ka' },
          { type: 'text-delta', id: 'txt-ka', delta: 'Ethereum holdings completed cleanly in the background.' },
          { type: 'text-end', id: 'txt-ka' },
          { type: 'finish-step' },
          { type: 'finish', finishReason: 'stop' },
        ]),
      });
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    const drawer = await ensureDrawerOpen(page);
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Summarize Ethereum holdings');
    await textarea.press('Enter');

    await expect(drawer.getByTestId('agent-stream-dot')).toBeVisible();

    // Close the drawer mid-stream -> stays hidden + inert while TopBar Ask shows the quiet 5px monochrome dot
    await drawer.getByRole('button', { name: 'Close Assistant' }).click();
    await expect(drawer).toBeHidden();
    await expect(drawer).toHaveAttribute('inert', '');

    const streamingDot = page.getByTestId('ask-ai-streaming-dot');
    await expect(streamingDot).toBeVisible();
    const dotSize = await streamingDot.evaluate((el) => {
      const s = getComputedStyle(el);
      return { w: s.width, h: s.height, radius: s.borderRadius };
    });
    expect(dotSize.w).toBe('5px');
    expect(dotSize.h).toBe('5px');
    expect(dotSize.radius).toBe('50%');

    // Release stream while closed -> finishes cleanly in the background and clears the dot
    releaseChat();
    await expect(streamingDot).toHaveCount(0);

    // Reopen via Ask -> full answer & card are already there with zero error banner
    await page.getByTestId('ask-ai-trigger').click();
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('.agent-md')).toContainText('Ethereum holdings completed cleanly in the background.');
    await expect(drawer.locator('[data-card-type="holdings-list"]')).toBeVisible();
    await expect(drawer.getByTestId('agent-error')).toHaveCount(0);
  });

  test('renders host-native error banner with Retry and Dismiss and clears stale errors on New chat', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    let attempt = 0;
    const retryBodies: Array<Record<string, unknown>> = [];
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

    await page.route('**/api/agent/chat', async (route) => {
      attempt += 1;
      retryBodies.push(route.request().postDataJSON() as Record<string, unknown>);
      const shouldFail = attempt === 1 || attempt === 3 || attempt === 4;
      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'x-vercel-ai-ui-message-stream': 'v1',
          'X-Agent-Session-Id': `sess-err-${attempt}`,
        },
        body: shouldFail
          ? sseStream([
              { type: 'start', messageId: `asst-err-${attempt}` },
              { type: 'start-step' },
              { type: 'error', errorText: 'The AI provider returned an interrupted response. Please retry.' },
            ])
          : sseStream([
              { type: 'start', messageId: `asst-ok-${attempt}` },
              { type: 'start-step' },
              { type: 'text-start', id: `txt-ok-${attempt}` },
              { type: 'text-delta', id: `txt-ok-${attempt}`, delta: 'Recovered cleanly after retry.' },
              { type: 'text-end', id: `txt-ok-${attempt}` },
              { type: 'finish-step' },
              { type: 'finish', finishReason: 'stop' },
            ]),
      });
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();
    const drawer = await ensureDrawerOpen(page);
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });

    // Attempt 1 fails -> crisp 0px error banner with Retry & Dismiss
    await textarea.fill('Check portfolio drivers');
    await textarea.press('Enter');

    const errBanner = drawer.getByTestId('agent-error');
    await expect(errBanner).toBeVisible();
    await expect(errBanner).toHaveCSS('border-radius', '0px');
    await expect(errBanner).toContainText('The AI provider returned an interrupted response. Please retry.');

    // Clicking Retry triggers attempt 2 -> succeeds and clears banner without ever sending messages[]
    await errBanner.getByRole('button', { name: 'Retry' }).click();
    await expect(errBanner).toHaveCount(0);
    await expect(drawer.locator('.agent-md')).toContainText('Recovered cleanly after retry.');
    expect(retryBodies).toHaveLength(2);
    expect('messages' in retryBodies[0]).toBe(false);
    expect('messages' in retryBodies[1]).toBe(false);
    expect(retryBodies[1].sessionId).toBe('sess-err-1');
    expect(retryBodies[1].message).toEqual(retryBodies[0].message);

    // Attempt 3 fails -> Dismiss clears banner cleanly
    await textarea.fill('Check again');
    await textarea.press('Enter');
    await expect(errBanner).toBeVisible();
    await errBanner.getByRole('button', { name: 'Dismiss' }).click();
    await expect(errBanner).toHaveCount(0);

    // Attempt 4 fails -> clicking + New chat clears stale error cleanly
    await textarea.fill('Check one more time');
    await textarea.press('Enter');
    await expect(errBanner).toBeVisible();
    await drawer.getByRole('button', { name: 'New chat' }).click();
    await expect(errBanner).toHaveCount(0);
    await expect(drawer.getByTestId('agent-suggested-prompts')).toBeVisible();
  });

  test('hides Open wallet on active wallet summary card and opens cross-wallet, comparison, and trending links in new tabs', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const otherWallet = '0x00000000000000000000000000000000000e2e02';

    await mockAgentEndpoints(page, {
      chatChunks: [
        { type: 'start', messageId: 'asst-card-nav' },
        { type: 'start-step' },
        {
          type: 'data-ui-card',
          id: 'c-sum-self',
          data: {
            cardId: 'c-sum-self',
            cardType: 'wallet-summary',
            title: 'Current Wallet',
            payload: {
              address: WALLET.toUpperCase(),
              path: WALLET,
              label: 'Current Wallet',
              totalUsd: 10600,
              chainCount: 2,
              topChains: [{ id: 'eth', name: 'Ethereum', valueUsd: 10600, sharePct: 100 }],
            },
          },
        },
        {
          type: 'data-ui-card',
          id: 'c-sum-other',
          data: {
            cardId: 'c-sum-other',
            cardType: 'wallet-summary',
            title: 'vitalik.eth',
            payload: {
              address: otherWallet,
              path: 'vitalik.eth',
              label: 'vitalik.eth',
              totalUsd: 5200000,
              chainCount: 4,
              topChains: [{ id: 'eth', name: 'Ethereum', valueUsd: 5200000, sharePct: 100 }],
            },
          },
        },
        {
          type: 'data-ui-card',
          id: 'c-compare',
          data: {
            cardId: 'c-compare',
            cardType: 'wallet-compare',
            title: 'Wallet Comparison',
            payload: {
              first: { address: WALLET, path: WALLET, label: 'Current', totalUsd: 10600, chainCount: 2 },
              second: { address: otherWallet, path: 'vitalik.eth', label: 'vitalik.eth', totalUsd: 5200000, chainCount: 4 },
              sharedChains: ['eth'],
              sharedTokens: [{ symbol: 'ETH', firstUsd: 9600, secondUsd: 5000000 }],
            },
          },
        },
        {
          type: 'data-ui-card',
          id: 'c-trending',
          data: {
            cardId: 'c-trending',
            cardType: 'trending-wallets',
            title: 'Trending Wallets',
            payload: {
              wallets: [
                { address: otherWallet, name: 'vitalik.eth', totalUsd: 5200000, chainCount: 4 },
                { address: '0x00000000000000000000000000000000000e2e03', totalUsd: 980000, chainCount: 3 },
              ],
            },
          },
        },
        { type: 'text-start', id: 'txt-nav' },
        { type: 'text-delta', id: 'txt-nav', delta: 'Cross-wallet links stay non-destructive.' },
        { type: 'text-end', id: 'txt-nav' },
        { type: 'finish-step' },
        { type: 'finish', finishReason: 'stop' },
      ],
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();
    const drawer = await ensureDrawerOpen(page);

    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Compare with vitalik.eth and show trending wallets');
    await textarea.press('Enter');
    await expect(drawer.locator('.agent-md')).toContainText('Cross-wallet links stay non-destructive.');

    const summaryCards = drawer.locator('[data-card-type="wallet-summary"]');
    await expect(summaryCards).toHaveCount(2);

    // Active page wallet card omits Open wallet completely
    await expect(summaryCards.nth(0).locator('.agent-card-action-link')).toHaveCount(0);

    // Cross-wallet summary card opens in a new tab with safe anchor attributes
    const otherLink = summaryCards.nth(1).locator('a.agent-card-action-link');
    await expect(otherLink).toHaveText('Open wallet ↗');
    await expect(otherLink).toHaveAttribute('href', '/vitalik.eth');
    await expect(otherLink).toHaveAttribute('target', '_blank');
    await expect(otherLink).toHaveAttribute('rel', 'noopener noreferrer');

    // WalletCompareCard opens full VS page in a new tab
    const compareLink = drawer.locator('[data-card-type="wallet-compare"] a.agent-card-action-link');
    await expect(compareLink).toHaveText('Open full comparison ↗');
    await expect(compareLink).toHaveAttribute('href', `/${WALLET}/vs/vitalik.eth`);
    await expect(compareLink).toHaveAttribute('target', '_blank');
    await expect(compareLink).toHaveAttribute('rel', 'noopener noreferrer');

    // TrendingWalletsCard rows are new-tab links with subtle external arrows
    const trendingCard = drawer.locator('[data-card-type="trending-wallets"]');
    const trendingLinks = trendingCard.locator('a.agent-card-row-btn');
    await expect(trendingLinks).toHaveCount(2);
    await expect(trendingLinks.nth(0)).toHaveAttribute('href', '/vitalik.eth');
    await expect(trendingLinks.nth(0)).toHaveAttribute('target', '_blank');
    await expect(trendingLinks.nth(0)).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(trendingLinks.nth(0).locator('.agent-card-ext-arrow')).toHaveText('↗');
    await expect(trendingLinks.nth(1)).toHaveAttribute(
      'href',
      '/0x00000000000000000000000000000000000e2e03',
    );
    await expect(trendingLinks.nth(1)).toHaveAttribute('target', '_blank');
    expect(await trendingCard.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  });

  test('unlocks host scroll cleanly across 390px -> 768px -> 1280px -> 390px breakpoint transitions while keeping docked scroll independent at >= 768px', async ({ page }) => {
    await mockAgentEndpoints(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    const drawer = page.getByTestId('agent-drawer');
    const backdrop = page.locator('.agent-backdrop');
    await expect(drawer).toBeHidden();

    // Scroll host page down past PAST_LEAD (260px) and wait for sticky .scrolled TopBar layout to settle before recording scrollY
    await page.evaluate(() => {
      const y = Math.min(360, Math.max(280, document.documentElement.scrollHeight - window.innerHeight));
      window.scrollTo(0, y);
    });
    await expect(page.locator('.scrolled .top')).toBeVisible();
    const targetScrollY = await page.evaluate(() => window.scrollY);
    expect(targetScrollY).toBeGreaterThan(260);

    // 390x844 phone: floating-card overlay mode + html.agent-overlay-open scroll lock
    await page.getByTestId('ask-ai-trigger').click();
    await expect(drawer).toBeVisible();
    await expect(backdrop).toBeVisible();
    await expect(page.locator('html')).toHaveClass(/agent-overlay-open/);
    await expect(page.locator('body')).toHaveCSS('position', 'static');
    await expect(page.locator('body')).toHaveCSS('padding-right', '0px');
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - targetScrollY)).toBeLessThanOrEqual(1);

    // Resize up to 768x900 docked split-pane while open -> overlay lock & backdrop clear, exact scrollY stays intact, host scrolls independently
    await page.setViewportSize({ width: 768, height: 900 });
    await expect(drawer).toBeVisible();
    await expect(backdrop).toBeHidden();
    await expect(page.locator('html')).not.toHaveClass(/agent-overlay-open/);
    await expect(page.locator('body')).toHaveCSS('position', 'static');
    await expect(async () => {
      const y = await page.evaluate(() => window.scrollY);
      expect(Math.abs(y - targetScrollY)).toBeLessThanOrEqual(2);
    }).toPass();

    const narrowSheetBox = (await page.locator('.sheet').boundingBox())!;
    const beforeNarrowWheelY = await page.evaluate(() => window.scrollY);
    await page.mouse.move(narrowSheetBox.x + 60, Math.min(narrowSheetBox.y + 40, 400));
    await page.mouse.wheel(0, 160);
    await expect(async () => {
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(beforeNarrowWheelY + 20);
    }).toPass();

    // Resize up to 1280x800 wide docked split-pane -> remains unlocked and independently scrollable
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(drawer).toBeVisible();
    await expect(backdrop).toBeHidden();
    await expect(page.locator('html')).not.toHaveClass(/agent-overlay-open/);

    const sheetBox = (await page.locator('.sheet').boundingBox())!;
    const beforeDesktopWheelY = await page.evaluate(() => window.scrollY);
    await page.mouse.move(sheetBox.x + 80, Math.min(sheetBox.y + 40, 400));
    await page.mouse.wheel(0, 200);
    await expect(async () => {
      const afterWheelY = await page.evaluate(() => window.scrollY);
      expect(afterWheelY).toBeGreaterThan(beforeDesktopWheelY + 20);
    }).toPass();
    const scrolledDesktopY = await page.evaluate(() => window.scrollY);

    // Resize back into phone overlay mode (390x844) while open -> floating-card overlay & scroll lock re-engage with zero right-edge gap
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(drawer).toBeVisible();
    await expect(backdrop).toBeVisible();
    await expect(page.locator('html')).toHaveClass(/agent-overlay-open/);
    await expect(page.locator('body')).toHaveCSS('position', 'static');
    await expect(page.locator('body')).toHaveCSS('padding-right', '0px');
    const phoneHostBox = (await page.locator('.agent-host').boundingBox())!;
    const phoneTopBox = (await page.locator('.top').boundingBox())!;
    expect(Math.abs((phoneHostBox.x + phoneHostBox.width) - 390)).toBeLessThanOrEqual(1);
    expect(Math.abs((phoneTopBox.x + phoneTopBox.width) - 390)).toBeLessThanOrEqual(1);

    // Closing overlay keeps exact scrollY with zero jump
    await drawer.getByRole('button', { name: 'Close Assistant' }).click();
    await expect(drawer).toBeHidden();
    await expect(page.locator('html')).not.toHaveClass(/agent-overlay-open/);
    await expect(async () => {
      const restoredY = await page.evaluate(() => window.scrollY);
      expect(Math.abs(restoredY - scrolledDesktopY)).toBeLessThanOrEqual(2);
    }).toPass();
  });

  test('renders data cards above streaming prose, defers web-sources below prose, and preserves upward wheel scroll on desktop without snap-back', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await installControlledSseChat(page);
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

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    const drawer = await ensureDrawerOpen(page);
    const bodyEl = drawer.locator('.agent-body');
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Analyze 7-day trend and latest catalysts');
    await textarea.press('Enter');

    await expect(drawer.getByRole('button', { name: 'Stop generating' })).toBeVisible();

    // 1. Tools finish and emit both a data card (value-trend) and a citation card (web-sources) before prose starts.
    await pushSse(page, [
      { type: 'start', messageId: 'asst-desk-stream' },
      { type: 'start-step' },
      {
        type: 'tool-input-available',
        toolCallId: 'tc-desk-trend',
        toolName: 'get_value_history',
        input: {},
      },
      {
        type: 'data-ui-card',
        id: 'card-desk-trend',
        data: {
          cardId: 'card-desk-trend',
          cardType: 'value-trend',
          title: '7-Day Value Trend',
          payload: {
            startUsd: 10200,
            endUsd: 10600,
            deltaUsd: 400,
            deltaPct: 3.92,
            high: { time: '2026-12-30T12:00:00Z', valueUsd: 10740 },
            low: { time: '2026-12-26T08:00:00Z', valueUsd: 10080 },
            points: [
              { time: '2026-12-25T00:00:00Z', value: 10200 },
              { time: '2026-12-26T08:00:00Z', value: 10080 },
              { time: '2026-12-28T00:00:00Z', value: 10420 },
              { time: '2026-12-30T12:00:00Z', value: 10740 },
              { time: '2026-12-31T00:00:00Z', value: 10600 },
            ],
          },
        },
      },
      {
        type: 'tool-output-available',
        toolCallId: 'tc-desk-trend',
        output: { pointsCount: 5 },
      },
      {
        type: 'tool-input-available',
        toolCallId: 'tc-desk-web',
        toolName: 'web_search',
        input: { query: 'Ethereum catalysts' },
      },
      {
        type: 'data-ui-card',
        id: 'card-desk-web',
        data: {
          cardId: 'card-desk-web',
          cardType: 'web-sources',
          title: 'Web Sources',
          payload: {
            query: 'Ethereum catalysts',
            results: [
              {
                title: 'Ethereum Staking Flows Climb Into Year End',
                domain: 'theblock.co',
                url: 'https://www.theblock.co/post/345999/eth-flows',
                publishedAt: '2026-12-30',
              },
            ],
          },
        },
      },
      {
        type: 'tool-output-available',
        toolCallId: 'tc-desk-web',
        output: { count: 1 },
      },
      { type: 'finish-step' },
    ]);

    // Data card renders immediately above the Stage A pulsing dot, while web-sources waits for prose.
    const trendCard = drawer.locator('[data-card-type="value-trend"]');
    const waitDot = drawer.getByTestId('agent-stream-dot');
    await expect(trendCard).toBeVisible();
    await expect(waitDot).toBeVisible();
    await expect(drawer.locator('[data-card-type="web-sources"]')).toHaveCount(0);

    const trendBoxPre = (await trendCard.boundingBox())!;
    const dotBoxPre = (await waitDot.boundingBox())!;
    expect(trendBoxPre.y + trendBoxPre.height).toBeLessThanOrEqual(dotBoxPre.y + 1);

    // 2. First prose chunk arrives -> body overflows and stays pinned at bottom; web-sources appears BELOW prose.
    const chunk1 = Array.from(
      { length: 16 },
      (_, i) => `- Desktop stream insight ${i + 1}: Portfolio valuation expanded steadily with low drawdown.`,
    ).join('\n');

    await pushSse(page, [
      { type: 'start-step' },
      { type: 'text-start', id: 'txt-desk' },
      { type: 'text-delta', id: 'txt-desk', delta: `${chunk1}\n` },
    ]);

    await expect(drawer.locator('.agent-md')).toContainText('Desktop stream insight 16');
    const sourcesCard = drawer.locator('[data-card-type="web-sources"]');
    await expect(sourcesCard).toBeVisible();

    // Strict chronological DOM & visual order: Activity Trace -> value-trend -> SafeMarkdown prose -> web-sources.
    const order = await drawer.evaluate((el) => {
      const tools = el.querySelector('[data-testid="agent-activity-trace"]');
      const dataCard = el.querySelector('[data-card-type="value-trend"]');
      const prose = el.querySelector('.agent-md');
      const citations = el.querySelector('[data-card-type="web-sources"]');
      if (!tools || !dataCard || !prose || !citations) return null;
      return {
        toolsBeforeCard: Boolean(tools.compareDocumentPosition(dataCard) & Node.DOCUMENT_POSITION_FOLLOWING),
        cardBeforeProse: Boolean(dataCard.compareDocumentPosition(prose) & Node.DOCUMENT_POSITION_FOLLOWING),
        proseBeforeCitations: Boolean(prose.compareDocumentPosition(citations) & Node.DOCUMENT_POSITION_FOLLOWING),
        cardTop: dataCard.getBoundingClientRect().top,
        proseTop: prose.getBoundingClientRect().top,
        citationsTop: citations.getBoundingClientRect().top,
      };
    });
    expect(order).not.toBeNull();
    expect(order!.toolsBeforeCard).toBe(true);
    expect(order!.cardBeforeProse).toBe(true);
    expect(order!.proseBeforeCitations).toBe(true);
    expect(order!.cardTop).toBeLessThan(order!.proseTop);
    expect(order!.proseTop).toBeLessThan(order!.citationsTop);

    // Pinned at bottom -> jump button stays hidden.
    await expect(async () => {
      const dist = await bodyEl.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
      expect(dist).toBeLessThanOrEqual(4);
    }).toPass();
    await expect(drawer.getByTestId('agent-scroll-bottom')).toHaveCount(0);

    // 3. User wheels UP during active streaming -> unpins immediately, reveals jump button, zero layout shift.
    const bodyHeightBefore = (await bodyEl.boundingBox())!.height;
    const bodyBox = (await bodyEl.boundingBox())!;
    await page.mouse.move(bodyBox.x + bodyBox.width / 2, bodyBox.y + bodyBox.height / 2);
    await page.mouse.wheel(0, -320);

    const jumpBtn = drawer.getByTestId('agent-scroll-bottom');
    await expect(jumpBtn).toBeVisible();
    await expect(jumpBtn).toHaveCSS('border-radius', '0px');
    await expect(jumpBtn).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    expect(Math.abs((await bodyEl.boundingBox())!.height - bodyHeightBefore)).toBeLessThanOrEqual(1);

    // Verify clean dark-mode surface contrast on jump-to-bottom button, then return to light mode.
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(jumpBtn).toHaveCSS('background-color', 'rgb(24, 32, 28)');
    await expect(jumpBtn).toHaveCSS('color', 'rgb(230, 238, 233)');
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    const jumpBox = (await jumpBtn.boundingBox())!;
    const composerBox = (await drawer.getByTestId('agent-composer').boundingBox())!;
    expect(jumpBox.y + jumpBox.height).toBeLessThanOrEqual(composerBox.y);

    const lockedTop = await bodyEl.evaluate((el) => el.scrollTop);
    const heightBeforeMore = await bodyEl.evaluate((el) => el.scrollHeight);

    // 4. Push 2 more streaming batches -> scrollHeight grows, scrollTop stays locked (zero snap-back!).
    for (const batch of [2, 3]) {
      const lines = Array.from(
        { length: 8 },
        (_, i) => `- Desktop batch ${batch} line ${i + 1}: Additional on-chain commentary while user reads above.`,
      ).join('\n');
      await pushSse(page, [{ type: 'text-delta', id: 'txt-desk', delta: `${lines}\n` }]);
      await expect(drawer.locator('.agent-md')).toContainText(`Desktop batch ${batch} line 8`);
    }

    const afterGrowth = await bodyEl.evaluate((el) => ({
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
    }));
    expect(afterGrowth.scrollHeight).toBeGreaterThan(heightBeforeMore + 150);
    expect(Math.abs(afterGrowth.scrollTop - lockedTop)).toBeLessThanOrEqual(2);
    await expect(jumpBtn).toBeVisible();

    // 5. Clicking jump-to-bottom scrolls back to bottom, hides the button, and resumes following final chunks.
    await jumpBtn.click();
    await expect(jumpBtn).toHaveCount(0);
    await expect(async () => {
      const dist = await bodyEl.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
      expect(dist).toBeLessThanOrEqual(4);
    }).toPass();

    await pushSse(page, [
      { type: 'text-delta', id: 'txt-desk', delta: '- Desktop final closing note after re-pinning.\n' },
      { type: 'text-end', id: 'txt-desk' },
      { type: 'finish-step' },
      { type: 'finish', finishReason: 'stop' },
    ]);
    await closeSse(page);

    await expect(drawer.locator('.agent-md')).toContainText('Desktop final closing note after re-pinning.');
    await expect(drawer.getByRole('button', { name: 'Send' })).toBeVisible();
    await expect(async () => {
      const dist = await bodyEl.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
      expect(dist).toBeLessThanOrEqual(4);
    }).toPass();
    await expect(jumpBtn).toHaveCount(0);
  });
});

test.describe('Mobile Assistant Drawer Scroll Isolation', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  async function dispatchTouchMove(
    page: Page,
    selector: string,
    deltaY: number,
    options?: { deltaX?: number; offsetX?: number; offsetY?: number },
  ): Promise<boolean> {
    return page.evaluate(
      ({ sel, dy, dx, offsetX, offsetY }) => {
        const el = document.querySelector(sel);
        if (!el) throw new Error(`Missing element: ${sel}`);
        const rect = el.getBoundingClientRect();
        const x = offsetX !== undefined ? rect.left + offsetX : rect.left + rect.width / 2;
        const y = offsetY !== undefined ? rect.top + offsetY : rect.top + rect.height / 2;
        const startTouch = new Touch({
          identifier: 1,
          target: el,
          clientX: x,
          clientY: y,
          pageX: x,
          pageY: y,
        });
        const moveTouch = new Touch({
          identifier: 1,
          target: el,
          clientX: x + dx,
          clientY: y + dy,
          pageX: x + dx,
          pageY: y + dy,
        });
        el.dispatchEvent(
          new TouchEvent('touchstart', {
            bubbles: true,
            cancelable: true,
            touches: [startTouch],
            targetTouches: [startTouch],
            changedTouches: [startTouch],
          }),
        );
        const moveEvent = new TouchEvent('touchmove', {
          bubbles: true,
          cancelable: true,
          touches: [moveTouch],
          targetTouches: [moveTouch],
          changedTouches: [moveTouch],
        });
        el.dispatchEvent(moveEvent);
        return moveEvent.defaultPrevented;
      },
      {
        sel: selector,
        dy: deltaY,
        dx: options?.deltaX ?? 0,
        offsetX: options?.offsetX,
        offsetY: options?.offsetY,
      },
    );
  }

  test('locks host scroll on mobile overlay, isolates touch/wheel across chrome, empty/overflowing body, sparkline, and History, and restores exact scrollY on dismiss', async ({ page }) => {
    const longMarkdown = Array.from(
      { length: 26 },
      (_, i) => `- Mobile audit point ${i + 1}: Breakdown of wallet exposure across chains and liquidity venues.`,
    ).join('\n');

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
      const sessions = Array.from({ length: 12 }, (_, idx) => ({
        id: `sess-mob-${idx + 1}`,
        ownerUserId: null,
        ownerAnonId: 'anon-e2e',
        scopeKey: `wallet:${WALLET}`,
        title: `Mobile Session #${idx + 1}`,
        createdAt: `2026-01-${String(12 - idx).padStart(2, '0')}T00:00:00.000Z`,
        updatedAt: `2026-01-${String(12 - idx).padStart(2, '0')}T00:00:00.000Z`,
      }));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ sessions }),
      });
    });

    await page.route('**/api/agent/chat', async (route) => {
      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'x-vercel-ai-ui-message-stream': 'v1',
          'X-Agent-Session-Id': 'sess-mob-live',
        },
        body: sseStream([
          { type: 'start', messageId: 'asst-mob-1' },
          { type: 'start-step' },
          {
            type: 'data-ui-card',
            id: 'card-mob-price',
            data: {
              cardId: 'card-mob-price',
              cardType: 'token-price',
              title: 'ETH Price',
              payload: {
                symbol: 'ETH',
                name: 'Ether',
                chain: 'eth',
                chainName: 'Ethereum',
                source: 'market',
                priceUsd: 2450,
                price24hAgoUsd: 2400,
                change24hUsd: 50,
                change24hPct: 2.08,
                history7d: {
                  highUsd: 2520,
                  lowUsd: 2310,
                  volume24h: 12000,
                  points: [
                    { time: '2026-12-25T00:00:00Z', close: 2320 },
                    { time: '2026-12-27T00:00:00Z', close: 2390 },
                    { time: '2026-12-29T00:00:00Z', close: 2510 },
                    { time: '2026-12-31T00:00:00Z', close: 2450 },
                  ],
                },
              },
            },
          },
          { type: 'text-start', id: 'txt-mob-1' },
          { type: 'text-delta', id: 'txt-mob-1', delta: longMarkdown },
          { type: 'text-end', id: 'txt-mob-1' },
          { type: 'finish-step' },
          { type: 'finish', finishReason: 'stop' },
        ]),
      });
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    // 1. Pre-scroll host page past PAST_LEAD (260px) and wait for sticky .scrolled TopBar (+32px phone row) to settle
    await page.evaluate(() => {
      const y = Math.min(400, Math.max(280, document.documentElement.scrollHeight - window.innerHeight));
      window.scrollTo(0, y);
    });
    await expect(page.locator('.scrolled .top')).toBeVisible();
    const savedScrollY = await page.evaluate(() => window.scrollY);
    expect(savedScrollY).toBeGreaterThan(260);

    // 2. Open Assistant via Ask -> detached floating card (8px inset, ~75% height leaving generous Strata visible), html.agent-overlay-open, body static with 0 right padding, window.scrollY unchanged
    await page.getByTestId('ask-ai-trigger').click();
    const drawer = page.getByTestId('agent-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer).toBeInViewport({ ratio: 1 });
    await expect(drawer).toHaveCSS('border-radius', '2px');

    const drawerBox = (await drawer.boundingBox())!;
    expect(Math.abs(drawerBox.x - 8)).toBeLessThanOrEqual(1);
    expect(Math.abs((drawerBox.x + drawerBox.width) - (390 - 8))).toBeLessThanOrEqual(1);
    expect(Math.abs((drawerBox.y + drawerBox.height) - (844 - 8))).toBeLessThanOrEqual(1);
    expect(drawerBox.y).toBeGreaterThan(60);
    expect(Math.abs(drawerBox.height - 844 * 0.75)).toBeLessThanOrEqual(2);

    await expect(page.locator('html')).toHaveClass(/agent-overlay-open/);
    await expect(page.locator('html')).toHaveCSS('overflow', 'hidden');
    await expect(page.locator('body')).toHaveCSS('position', 'static');
    await expect(page.locator('body')).toHaveCSS('padding-right', '0px');
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - savedScrollY)).toBeLessThanOrEqual(1);

    const hostBox = (await page.locator('.agent-host').boundingBox())!;
    const topBox = (await page.locator('.top').boundingBox())!;
    expect(Math.abs((hostBox.x + hostBox.width) - 390)).toBeLessThanOrEqual(1);
    expect(Math.abs((topBox.x + topBox.width) - 390)).toBeLessThanOrEqual(1);
    await expect(page.locator('.scrolled .top')).toBeVisible();

    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await expect(textarea).toHaveCSS('font-size', '16px');
    await expect(textarea).not.toBeFocused();
    await expect(drawer.locator('.agent-body')).toHaveCSS('overscroll-behavior', 'contain');
    await expect(page.locator('.agent-backdrop')).toHaveCSS('touch-action', 'none');

    // 3. Empty non-overflowing .agent-body + chrome (.agent-header, .agent-composer, .agent-backdrop top & 8px margin) cancel all vertical touchmoves
    const emptyOverflows = await drawer
      .locator('.agent-body')
      .evaluate((el) => el.scrollHeight > el.clientHeight + 1);
    expect(emptyOverflows).toBe(false);

    for (const sel of ['.agent-body', '.agent-header', '.agent-composer', '.agent-backdrop']) {
      const offsetY = sel === '.agent-backdrop' ? 24 : undefined;
      expect(await dispatchTouchMove(page, sel, -60, { offsetY })).toBe(true);
      expect(await dispatchTouchMove(page, sel, 60, { offsetY })).toBe(true);
    }
    // 8px left breathing margin beside the floating card also blocks touch bleed-through
    expect(await dispatchTouchMove(page, '.agent-backdrop', -60, { offsetX: 3, offsetY: 420 })).toBe(true);
    expect(await dispatchTouchMove(page, '.agent-backdrop', 60, { offsetX: 3, offsetY: 420 })).toBe(true);
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - savedScrollY)).toBeLessThanOrEqual(1);

    // 4. Populate overflowing conversation + TokenPriceCard with EditorialSparkline
    await textarea.fill('Audit my portfolio and ETH price');
    await drawer.getByRole('button', { name: 'Send' }).click();
    const priceCard = drawer.locator('[data-card-type="token-price"]');
    await expect(priceCard).toBeVisible();
    await expect(priceCard.locator('svg[data-token-mark="ethereum"]')).toBeVisible();
    await expect(priceCard.locator('.agent-card-monogram')).toHaveCount(0);
    await expect(drawer.locator('.agent-md')).toContainText('Mobile audit point 26');

    const bodyEl = drawer.locator('.agent-body');
    const bodyMetrics = await bodyEl.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(bodyMetrics.scrollHeight).toBeGreaterThan(bodyMetrics.clientHeight + 40);

    // Overflowing body at bottom blocks downward scroll (finger up: dy < 0), allows upward scroll (finger down: dy > 0)
    await bodyEl.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    expect(await dispatchTouchMove(page, '.agent-body', -60)).toBe(true);
    expect(await dispatchTouchMove(page, '.agent-body', 60)).toBe(false);

    // Scroll to top -> blocks upward overscroll (finger down: dy > 0), allows scrolling down over .agent-body and sparkline
    await bodyEl.evaluate((el) => {
      el.scrollTop = 0;
    });
    expect(await dispatchTouchMove(page, '.agent-body', 60)).toBe(true);
    expect(await dispatchTouchMove(page, '.agent-body', -60)).toBe(false);

    // Vertical touch over sparkline allows .agent-body to scroll; horizontal touch over sparkline (CSS touch-action: pan-y) is allowed for scrubbing
    const sparkBox = priceCard.locator('.agent-spark-box');
    await expect(sparkBox).toHaveCSS('touch-action', 'pan-y');
    expect(await dispatchTouchMove(page, '.agent-spark-box', -60)).toBe(false);
    expect(await dispatchTouchMove(page, '.agent-spark-box', 0, { deltaX: 48 })).toBe(false);

    // Touch horizontal scrub updates readout and clears cleanly on pointerup (no stuck scrub state on iOS)
    await page.evaluate(() => {
      const el = document.querySelector('.agent-spark-box');
      if (!el) throw new Error('Missing spark box');
      const rect = el.getBoundingClientRect();
      const y = rect.top + rect.height / 2;
      el.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerId: 7,
          pointerType: 'touch',
          clientX: rect.left + 8,
          clientY: y,
        }),
      );
      el.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          pointerId: 7,
          pointerType: 'touch',
          clientX: rect.left + 32,
          clientY: y,
        }),
      );
    });
    await expect(priceCard.getByTestId('spark-scrub-tag')).toBeVisible();
    await page.evaluate(() => {
      const el = document.querySelector('.agent-spark-box');
      el?.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          pointerId: 7,
          pointerType: 'touch',
        }),
      );
    });
    await expect(priceCard.getByTestId('spark-scrub-tag')).toHaveCount(0);

    // Wheel inside .agent-body scrolls internally while window.scrollY remains untouched
    const bodyBox = (await bodyEl.boundingBox())!;
    await page.mouse.move(bodyBox.x + bodyBox.width / 2, bodyBox.y + bodyBox.height / 2);
    await page.mouse.wheel(0, 180);
    await expect(async () => {
      expect(await bodyEl.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    }).toPass();
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - savedScrollY)).toBeLessThanOrEqual(1);

    // 5. History popover on mobile (390x844 and short 320x640): fits above composer, isolates .agent-body & host
    const bodyTopBeforeHistory = await bodyEl.evaluate((el) => {
      el.scrollTop = 120;
      return el.scrollTop;
    });
    await drawer.getByRole('button', { name: 'History' }).click();
    const historyPopover = drawer.getByTestId('agent-history-panel');
    const historyList = historyPopover.locator('.agent-history-list');
    await expect(historyList.locator('.agent-history-item')).toHaveCount(12);

    for (const vp of [
      { width: 390, height: 844 },
      { width: 320, height: 640 },
    ]) {
      await page.setViewportSize(vp);
      const popBox = (await historyPopover.boundingBox())!;
      const compBox = (await drawer.getByTestId('agent-composer').boundingBox())!;
      expect(popBox.y + popBox.height).toBeLessThanOrEqual(compBox.y + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({ width: 390, height: 844 });

    // Inside History: scrim blocks touch; History list scrolls internally and blocks top/bottom boundary bleed
    expect(await dispatchTouchMove(page, '.agent-history-scrim', -60, { offsetY: 360 })).toBe(true);
    expect(await dispatchTouchMove(page, '.agent-history-list', 60)).toBe(true);
    expect(await dispatchTouchMove(page, '.agent-history-list', -60)).toBe(false);
    await historyList.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    expect(await dispatchTouchMove(page, '.agent-history-list', -60)).toBe(true);
    expect(await bodyEl.evaluate((el) => el.scrollTop)).toBe(bodyTopBeforeHistory);

    // First Escape closes History only (overlay lock remains active); second Escape closes drawer and keeps exact scrollY
    await page.keyboard.press('Escape');
    await expect(historyPopover).toHaveCount(0);
    await expect(drawer).toBeVisible();
    await expect(page.locator('html')).toHaveClass(/agent-overlay-open/);

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(page.locator('html')).not.toHaveClass(/agent-overlay-open/);
    await expect(page.locator('body')).toHaveCSS('position', 'static');
    await expect(page.getByTestId('ask-ai-trigger')).toBeFocused();
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - savedScrollY)).toBeLessThanOrEqual(1);

    // 6. Close button and backdrop tap both restore exact scrollY
    await page.getByTestId('ask-ai-trigger').click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'Close Assistant' }).click();
    await expect(drawer).toBeHidden();
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - savedScrollY)).toBeLessThanOrEqual(1);

    await page.getByTestId('ask-ai-trigger').click();
    await expect(drawer).toBeVisible();
    await page.locator('.agent-backdrop').click({ position: { x: 20, y: 20 } });
    await expect(drawer).toBeHidden();
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - savedScrollY)).toBeLessThanOrEqual(1);
  });

  test('sends compact single-message chat payloads without messages[] across multi-turn sends and renders GFM, TeX arrows, CJK bold quotes, and USD prices cleanly in a narrow docked drawer', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    const receivedBodies: Array<Record<string, unknown>> = [];
    const termA = '\u201c\u91d1\u878d\u7ed3\u7b97\u5c42\u201d';
    const termB = '\u201c\u673a\u6784\u914d\u7f6e\u201d';
    const conj = '\u548c';
    const tail = '\u4e3a\u4e3b\u3002';

    const richMarkdown = [
      'Wallet net worth moved from $1,500 to $2,000 (-$63.54 intraday delta).',
      '',
      '---',
      '',
      '#### Allocation & Flow Summary',
      '',
      '| Metric | Direction | Range | Details |',
      '| --- | --- | --- | --- |',
      '| Supply | $\\downarrow$ | $1,500 $\\leftrightarrow$ $2,000 | Buffer $\\ge 1.5$ |',
      '| Net Flow | $\\rightarrow$ | $\\uparrow$ 4.02% | Code: `$\\rightarrow$` |',
      '',
      `1. **${termA}**${conj}**${termB}**${tail}`,
      '2. Verify [Open Portfolio](https://openportfolio.io) and block [Unsafe](javascript:alert(1)).',
    ].join('\n');

    let turn = 0;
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

    await page.route('**/api/agent/chat', async (route) => {
      turn += 1;
      receivedBodies.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'x-vercel-ai-ui-message-stream': 'v1',
          'X-Agent-Session-Id': 'sess-slim-md-1',
        },
        body: sseStream(
          turn === 1
            ? [
                { type: 'start', messageId: 'asst-md-1' },
                { type: 'start-step' },
                {
                  type: 'data-ui-card',
                  id: 'card-heavy-1',
                  data: {
                    cardId: 'card-heavy-1',
                    cardType: 'wallet-summary',
                    title: '0x0000…2e01',
                    payload: {
                      address: WALLET,
                      totalUsd: 10600,
                      chainCount: 2,
                      topChains: [{ id: 'eth', name: 'Ethereum', valueUsd: 9600, sharePct: 90.6 }],
                    },
                  },
                },
                { type: 'text-start', id: 'txt-md-1' },
                { type: 'text-delta', id: 'txt-md-1', delta: richMarkdown },
                { type: 'text-end', id: 'txt-md-1' },
                { type: 'finish-step' },
                { type: 'finish', finishReason: 'stop' },
              ]
            : [
                { type: 'start', messageId: 'asst-md-2' },
                { type: 'start-step' },
                { type: 'text-start', id: 'txt-md-2' },
                { type: 'text-delta', id: 'txt-md-2', delta: 'Second turn confirmed.' },
                { type: 'text-end', id: 'txt-md-2' },
                { type: 'finish-step' },
                { type: 'finish', finishReason: 'stop' },
              ],
        ),
      });
    });

    await page.addInitScript(() => {
      window.localStorage.setItem('op-agent-width', '300');
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();
    const drawer = await ensureDrawerOpen(page);
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });

    // Turn 1: sends compact { message: { id, text }, pageContext } without messages[]
    await textarea.fill('Compare flows and allocation');
    await textarea.press('Enter');

    const md = drawer.locator('.agent-md').first();
    await expect(md.locator('hr')).toHaveCount(1);
    await expect(md.locator('h5')).toHaveText('Allocation & Flow Summary');
    await expect(md.locator('.agent-md-table-wrap table.agent-md-table')).toBeVisible();

    // TeX arrows normalized to Unicode outside code spans; inline code preserved; USD prices untouched
    await expect(md).toContainText('from $1,500 to $2,000 (-$63.54 intraday delta)');
    await expect(md).toContainText('\u2193');
    await expect(md).toContainText('\u2194');
    await expect(md).toContainText('\u2192');
    await expect(md).toContainText('\u2191 4.02%');
    await expect(md).toContainText('\u2265 1.5');
    await expect(md.locator('code')).toHaveText('$\\rightarrow$');

    // CJK curly-quote bolding renders two distinct <strong> spans with zero bold bleed onto the rest of the item
    const strongTexts = await md.locator('ol li strong').allTextContents();
    expect(strongTexts).toEqual([termA, termB]);
    await expect(md.locator('ol li').first()).toHaveText(`${termA}${conj}${termB}${tail}`);

    // Safe external link keeps target="_blank" rel="noopener noreferrer"; javascript: link stripped to plain span
    const extLink = md.locator('a', { hasText: 'Open Portfolio' });
    await expect(extLink).toHaveAttribute('target', '_blank');
    await expect(extLink).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(md.locator('a', { hasText: 'Unsafe' })).toHaveCount(0);
    await expect(md).toContainText('Unsafe');

    // Narrow 300px docked drawer keeps zero horizontal overflow across the viewport and drawer body,
    // and GFM table headers never collide (overrides global table-layout: fixed) while scrolling inside .agent-md-table-wrap
    const tableMetrics = await md.locator('.agent-md-table').evaluate((table) => {
      const headers = [...table.querySelectorAll('th')];
      const boxes = headers.map((th) => {
        const rect = th.getBoundingClientRect();
        return {
          x: rect.x,
          right: rect.right,
          scrollWidth: th.scrollWidth,
          clientWidth: th.clientWidth,
        };
      });
      return {
        tableLayout: getComputedStyle(table).tableLayout,
        boxes,
      };
    });
    expect(tableMetrics.tableLayout).toBe('auto');
    for (let i = 0; i < tableMetrics.boxes.length; i += 1) {
      expect(tableMetrics.boxes[i].scrollWidth).toBeLessThanOrEqual(
        tableMetrics.boxes[i].clientWidth + 1,
      );
      if (i + 1 < tableMetrics.boxes.length) {
        expect(tableMetrics.boxes[i].right).toBeLessThanOrEqual(tableMetrics.boxes[i + 1].x + 0.5);
      }
    }

    const drawerOverflow = await drawer.locator('.agent-body').evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    );
    expect(drawerOverflow).toBeLessThanOrEqual(1);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(1);

    // Turn 2: sends { sessionId, message: { id, text }, pageContext } and NEVER sends messages[]
    await textarea.fill('Follow up without re-uploading history');
    await textarea.press('Enter');
    await expect(drawer.getByText('Second turn confirmed.')).toBeVisible();

    expect(receivedBodies).toHaveLength(2);
    expect('messages' in receivedBodies[0]).toBe(false);
    expect(receivedBodies[0].sessionId).toBeUndefined();
    expect(receivedBodies[0].message).toMatchObject({
      id: expect.any(String),
      text: 'Compare flows and allocation',
    });
    expect(receivedBodies[0].pageContext).toBeTruthy();

    expect('messages' in receivedBodies[1]).toBe(false);
    expect(receivedBodies[1].sessionId).toBe('sess-slim-md-1');
    expect(receivedBodies[1].message).toMatchObject({
      id: expect.any(String),
      text: 'Follow up without re-uploading history',
    });
    expect(receivedBodies[1].pageContext).toBeTruthy();
  });

  test('renders multi-step collapsible Thought blocks collapsed by default, expandable on click, with zero frontend reasoning controls', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    const receivedBodies: Array<Record<string, unknown>> = [];
    await mockAgentEndpoints(page, {
      onChatRequest: (body) => receivedBodies.push(body),
      chatChunks: [
        { type: 'start', messageId: 'asst-multi-thought' },
        { type: 'start-step' },
        { type: 'reasoning-start', id: 'r-step-1' },
        { type: 'reasoning-delta', id: 'r-step-1', delta: 'Step 1 thought: check live ETH spot price first.' },
        { type: 'reasoning-end', id: 'r-step-1' },
        {
          type: 'tool-input-available',
          toolCallId: 'tc-eth-price',
          toolName: 'get_token_price',
          input: { query: 'ETH' },
        },
        {
          type: 'data-tool-status',
          id: 'tc-eth-price:status',
          data: { toolCallId: 'tc-eth-price', toolName: 'get_token_price', phase: 'completed', durationMs: 180 },
        },
        {
          type: 'tool-output-available',
          toolCallId: 'tc-eth-price',
          output: { symbol: 'ETH', source: 'market', chainName: 'Ethereum', priceUsd: 2450, change24hPct: 1.5 },
        },
        { type: 'finish-step' },
        { type: 'start-step' },
        { type: 'reasoning-start', id: 'r-step-2' },
        { type: 'reasoning-delta', id: 'r-step-2', delta: 'Step 2 thought: synthesize valuation with ETH at $2,450.' },
        { type: 'reasoning-end', id: 'r-step-2' },
        { type: 'text-start', id: 'txt-final' },
        { type: 'text-delta', id: 'txt-final', delta: 'ETH is trading at $2,450 (+1.5% over 24h).' },
        { type: 'text-end', id: 'txt-final' },
        { type: 'finish-step' },
        { type: 'finish', finishReason: 'stop' },
      ],
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();
    const drawer = await ensureDrawerOpen(page);

    // Zero frontend reasoning effort / mode toggles in the header or composer
    await expect(drawer.getByRole('button', { name: /reason|effort|model|deep|fast/i })).toHaveCount(0);
    await expect(drawer.locator('select')).toHaveCount(0);

    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Check ETH price and summarize');
    await textarea.press('Enter');

    await expect(drawer.locator('.agent-md')).toContainText('ETH is trading at $2,450');

    // Outgoing chat payload carries no frontend reasoning/model toggle field
    expect(receivedBodies).toHaveLength(1);
    expect('reasoningEffort' in receivedBodies[0]).toBe(false);
    expect('reasoning' in receivedBodies[0]).toBe(false);
    expect('model' in receivedBodies[0]).toBe(false);

    // Multi-step reasoning + tool consolidate into ONE single Activity Trace collapsed by default, revealing all thoughts + tool in order on click
    const trace = drawer.getByTestId('agent-activity-trace');
    await expect(trace).toHaveCount(1);
    await expect(trace).not.toHaveAttribute('open', '');
    await expect(trace.locator('summary')).toContainText('Checked ETH price');

    await trace.locator('summary').click();
    await expect(trace).toHaveAttribute('open', '');
    const thoughts = trace.getByTestId('agent-trace-thought');
    await expect(thoughts).toHaveCount(2);
    await expect(thoughts.nth(0)).toContainText('Step 1 thought: check live ETH spot price first.');
    await expect(thoughts.nth(1)).toContainText('Step 2 thought: synthesize valuation with ETH at $2,450.');
  });

  test('consolidates retries into ONE Activity Trace with zero warning badge when recovered and strips leaked DSML markup', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    await mockAgentEndpoints(page, {
      chatChunks: [
        { type: 'start', messageId: 'asst-v10-retry-dsml' },
        { type: 'start-step' },
        { type: 'reasoning-start', id: 'r-1' },
        { type: 'reasoning-delta', id: 'r-1', delta: 'Attempt 1 patch.' },
        { type: 'reasoning-end', id: 'r-1' },
        { type: 'tool-input-available', toolCallId: 'tc-p1', toolName: 'patch_portfolio_page', input: { ops: [] } },
        { type: 'tool-output-available', toolCallId: 'tc-p1', output: { error: 'Invalid ops' } },
        { type: 'finish-step' },
        { type: 'start-step' },
        { type: 'reasoning-start', id: 'r-2' },
        { type: 'reasoning-delta', id: 'r-2', delta: 'Attempt 2 patch.' },
        { type: 'reasoning-end', id: 'r-2' },
        { type: 'tool-input-available', toolCallId: 'tc-p2', toolName: 'patch_portfolio_page', input: { ops: [] } },
        { type: 'tool-output-available', toolCallId: 'tc-p2', output: { error: 'Invalid block' } },
        { type: 'finish-step' },
        { type: 'start-step' },
        { type: 'reasoning-start', id: 'r-3' },
        { type: 'reasoning-delta', id: 'r-3', delta: 'Attempt 3 patch.' },
        { type: 'reasoning-end', id: 'r-3' },
        { type: 'tool-input-available', toolCallId: 'tc-p3', toolName: 'patch_portfolio_page', input: { ops: [] } },
        { type: 'tool-output-available', toolCallId: 'tc-p3', output: { error: 'Invalid theme' } },
        { type: 'finish-step' },
        { type: 'start-step' },
        { type: 'reasoning-start', id: 'r-4' },
        { type: 'reasoning-delta', id: 'r-4', delta: 'Final clean patch succeeded.' },
        { type: 'reasoning-end', id: 'r-4' },
        { type: 'tool-input-available', toolCallId: 'tc-p4', toolName: 'patch_portfolio_page', input: { ops: [{ op: 'set_meta', title: 'ETH Desk' }] } },
        { type: 'tool-output-available', toolCallId: 'tc-p4', output: { title: 'ETH Desk', revision: 2 } },
        {
          type: 'text-start',
          id: 'txt-dsml',
        },
        {
          type: 'text-delta',
          id: 'txt-dsml',
          delta:
            '< | DSML | function_calls>< | DSML | invoke name="patch_portfolio_page">< | DSML | parameter name="ops">[]</ | DSML | parameter></ | DSML | invoke></ | DSML | function_calls>Updated your Folio cleanly.',
        },
        { type: 'text-end', id: 'txt-dsml' },
        { type: 'finish-step' },
        { type: 'finish', finishReason: 'stop' },
      ],
    });

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();
    const drawer = await ensureDrawerOpen(page);
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Update the folio theme and layout');
    await textarea.press('Enter');

    await expect(drawer.locator('.agent-md')).toContainText('Updated your Folio cleanly.');
    await expect(drawer).not.toContainText('DSML');
    await expect(drawer).not.toContainText('function_calls');

    const trace = drawer.getByTestId('agent-activity-trace');
    await expect(trace).toHaveCount(1);
    await expect(trace.locator('summary')).toHaveText('Updated folio');
    await expect(trace.getByTestId('agent-tools-warning')).toHaveCount(0);

    await trace.locator('summary').click();
    const rail = trace.getByTestId('agent-step-rail');
    await expect(rail.getByTestId('agent-trace-thought')).toHaveCount(4);
    await expect(rail.locator('.agent-step-pill-retried')).toHaveCount(3);
    await expect(rail.locator('.agent-tools-ok')).toHaveCount(1);
  });

  test('on 390x844 mobile streaming, places data card above prose, never snaps back when scrolled up across chunks, and re-pins via jump-to-bottom', async ({ page }) => {
    await installControlledSseChat(page);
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

    await page.goto(`/${WALLET}`);
    await expect(page.locator('.layer').first()).toBeVisible();

    // Pre-scroll host page past PAST_LEAD and wait for sticky .scrolled TopBar (+32px phone row) to settle before recording scrollY.
    await page.evaluate(() => {
      window.scrollTo(0, Math.min(400, Math.max(280, document.documentElement.scrollHeight - window.innerHeight)));
    });
    await expect(page.locator('.scrolled .top')).toBeVisible();
    const hostScrollY = await page.evaluate(() => window.scrollY);
    expect(hostScrollY).toBeGreaterThan(260);

    await page.getByTestId('ask-ai-trigger').click();
    const drawer = page.getByTestId('agent-drawer');
    await expect(drawer).toBeVisible();

    const bodyEl = drawer.locator('.agent-body');
    const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
    await textarea.fill('Show 7-day trend and summarize key drivers');
    await drawer.getByRole('button', { name: 'Send' }).click();
    await expect(drawer.getByRole('button', { name: 'Stop generating' })).toBeVisible();

    // 1. Tools emit value-trend (data card) + web-sources (citation card) before prose begins.
    await pushSse(page, [
      { type: 'start', messageId: 'asst-mob-stream' },
      { type: 'start-step' },
      {
        type: 'tool-input-available',
        toolCallId: 'tc-mob-trend',
        toolName: 'get_value_history',
        input: {},
      },
      {
        type: 'data-ui-card',
        id: 'card-mob-trend',
        data: {
          cardId: 'card-mob-trend',
          cardType: 'value-trend',
          title: '7-Day Value Trend',
          payload: {
            startUsd: 10120,
            endUsd: 10600,
            deltaUsd: 480,
            deltaPct: 4.74,
            high: { time: '2026-12-30T12:00:00Z', valueUsd: 10740 },
            low: { time: '2026-12-26T04:00:00Z', valueUsd: 9980 },
            points: [
              { time: '2026-12-25T00:00:00Z', value: 10120 },
              { time: '2026-12-26T04:00:00Z', value: 9980 },
              { time: '2026-12-27T16:00:00Z', value: 10310 },
              { time: '2026-12-29T08:00:00Z', value: 10540 },
              { time: '2026-12-30T12:00:00Z', value: 10740 },
              { time: '2026-12-31T00:00:00Z', value: 10600 },
            ],
          },
        },
      },
      {
        type: 'tool-output-available',
        toolCallId: 'tc-mob-trend',
        output: { pointsCount: 6 },
      },
      {
        type: 'tool-input-available',
        toolCallId: 'tc-mob-web',
        toolName: 'web_search',
        input: { query: 'Ethereum weekly flows' },
      },
      {
        type: 'data-ui-card',
        id: 'card-mob-web',
        data: {
          cardId: 'card-mob-web',
          cardType: 'web-sources',
          title: 'Web Sources',
          payload: {
            query: 'Ethereum weekly flows',
            results: [
              {
                title: 'Weekly On-Chain Liquidity Recap',
                domain: 'theblock.co',
                url: 'https://www.theblock.co/post/346001/liquidity-recap',
                publishedAt: '2026-12-31',
              },
            ],
          },
        },
      },
      {
        type: 'tool-output-available',
        toolCallId: 'tc-mob-web',
        output: { count: 1 },
      },
      { type: 'finish-step' },
    ]);

    await expect(drawer.locator('[data-card-type="value-trend"]')).toBeVisible();
    await expect(drawer.getByTestId('agent-stream-dot')).toBeVisible();
    await expect(drawer.locator('[data-card-type="web-sources"]')).toHaveCount(0);

    // 2. First streaming prose wave overflows the mobile floating card and stays pinned at bottom.
    const wave1 = Array.from(
      { length: 14 },
      (_, i) => `- Mobile stream point ${i + 1}: Chain balances and liquidity remained concentrated on Ethereum.`,
    ).join('\n');

    await pushSse(page, [
      { type: 'start-step' },
      { type: 'text-start', id: 'txt-mob-stream' },
      { type: 'text-delta', id: 'txt-mob-stream', delta: `${wave1}\n` },
    ]);

    await expect(drawer.locator('.agent-md')).toContainText('Mobile stream point 14');
    await expect(drawer.locator('[data-card-type="web-sources"]')).toBeVisible();

    const domOrder = await drawer.evaluate((el) => {
      const card = el.querySelector('[data-card-type="value-trend"]');
      const prose = el.querySelector('.agent-md');
      const citations = el.querySelector('[data-card-type="web-sources"]');
      if (!card || !prose || !citations) return null;
      return {
        cardAboveProse: Boolean(card.compareDocumentPosition(prose) & Node.DOCUMENT_POSITION_FOLLOWING),
        proseAboveCitations: Boolean(prose.compareDocumentPosition(citations) & Node.DOCUMENT_POSITION_FOLLOWING),
      };
    });
    expect(domOrder).toEqual({ cardAboveProse: true, proseAboveCitations: true });

    await expect(async () => {
      const dist = await bodyEl.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
      expect(dist).toBeLessThanOrEqual(4);
    }).toPass();
    await expect(drawer.getByTestId('agent-scroll-bottom')).toHaveCount(0);

    // 3. Downward finger drag (scrolling UP) inside .agent-body is allowed natively (never blocked by scroll-lock) and unpins.
    const bodyHeightBefore = (await bodyEl.boundingBox())!.height;
    expect(await dispatchTouchMove(page, '.agent-body', 60)).toBe(false);
    await bodyEl.evaluate((el) => {
      el.scrollTop = 48;
    });

    const jumpBtn = drawer.getByTestId('agent-scroll-bottom');
    await expect(jumpBtn).toBeVisible();
    await expect(jumpBtn).toHaveCSS('border-radius', '0px');
    await expect(jumpBtn).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    expect(Math.abs((await bodyEl.boundingBox())!.height - bodyHeightBefore)).toBeLessThanOrEqual(1);

    const drawerBox = (await drawer.boundingBox())!;
    const jumpBox = (await jumpBtn.boundingBox())!;
    const composerBox = (await drawer.getByTestId('agent-composer').boundingBox())!;
    expect(jumpBox.y + jumpBox.height).toBeLessThanOrEqual(composerBox.y);
    const drawerCenterX = drawerBox.x + drawerBox.width / 2;
    const jumpCenterX = jumpBox.x + jumpBox.width / 2;
    expect(Math.abs(jumpCenterX - drawerCenterX)).toBeLessThanOrEqual(2);

    const scrollTopLocked = await bodyEl.evaluate((el) => el.scrollTop);
    const scrollHeightBefore = await bodyEl.evaluate((el) => el.scrollHeight);

    // 4. Multiple subsequent streaming chunks arrive while user is scrolled up -> ZERO snap-back hijacking!
    for (const wave of [2, 3, 4]) {
      const lines = Array.from(
        { length: 6 },
        (_, i) => `- Mobile wave ${wave} item ${i + 1}: Streaming delta appended smoothly below current viewport.`,
      ).join('\n');
      await pushSse(page, [{ type: 'text-delta', id: 'txt-mob-stream', delta: `${lines}\n` }]);
      await expect(drawer.locator('.agent-md')).toContainText(`Mobile wave ${wave} item 6`);
    }

    const afterChunks = await bodyEl.evaluate((el) => ({
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
    }));
    expect(afterChunks.scrollHeight).toBeGreaterThan(scrollHeightBefore + 200);
    expect(Math.abs(afterChunks.scrollTop - scrollTopLocked)).toBeLessThanOrEqual(2);
    await expect(jumpBtn).toBeVisible();
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - hostScrollY)).toBeLessThanOrEqual(1);

    // 5. Clicking jump-to-bottom scrolls back to bottom, hides the button, and follows the final streamed chunk.
    await jumpBtn.click();
    await expect(jumpBtn).toHaveCount(0);
    await expect(async () => {
      const dist = await bodyEl.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
      expect(dist).toBeLessThanOrEqual(4);
    }).toPass();

    await pushSse(page, [
      { type: 'text-delta', id: 'txt-mob-stream', delta: '- Mobile final chunk followed automatically.\n' },
      { type: 'text-end', id: 'txt-mob-stream' },
      { type: 'finish-step' },
      { type: 'finish', finishReason: 'stop' },
    ]);
    await closeSse(page);

    await expect(drawer.locator('.agent-md')).toContainText('Mobile final chunk followed automatically.');
    await expect(drawer.getByRole('button', { name: 'Send' })).toBeVisible();
    await expect(async () => {
      const dist = await bodyEl.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
      expect(dist).toBeLessThanOrEqual(4);
    }).toPass();
    await expect(jumpBtn).toHaveCount(0);
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - hostScrollY)).toBeLessThanOrEqual(1);
  });
});

test('TokenLogo renders built-in SVG brand marks for omitted and failed image URLs on TokenPriceCard', async ({ page }) => {
  await page.route('**/broken-btc-logo.png', async (route) => {
    await route.fulfill({ status: 404, body: '' });
  });

  await mockAgentEndpoints(page, {
    chatChunks: [
      { type: 'start', messageId: 'msg-token-marks' },
      { type: 'start-step' },
      {
        type: 'data-ui-card',
        id: 'card-eth-null',
        data: {
          cardId: 'card-eth-null',
          cardType: 'token-price',
          title: 'ETH Price',
          payload: {
            symbol: 'ETH',
            name: 'Ethereum',
            logoUrl: null,
            priceUsd: 3120,
            change24hPct: 2.1,
          },
        },
      },
      {
        type: 'data-ui-card',
        id: 'card-btc-404',
        data: {
          cardId: 'card-btc-404',
          cardType: 'token-price',
          title: 'BTC Price',
          payload: {
            symbol: 'BTC',
            name: 'Bitcoin',
            logoUrl: '/broken-btc-logo.png',
            priceUsd: 96200,
            change24hPct: 1.4,
          },
        },
      },
      { type: 'text-start', id: 'txt-marks' },
      { type: 'text-delta', id: 'txt-marks', delta: 'ETH and BTC quotes loaded.' },
      { type: 'text-end', id: 'txt-marks' },
      { type: 'finish-step' },
      { type: 'finish', finishReason: 'stop' },
    ],
  });

  await page.goto(`/${WALLET}`);
  await expect(page.locator('.layer').first()).toBeVisible();
  const drawer = await ensureDrawerOpen(page);

  const textarea = drawer.getByRole('textbox', { name: 'Ask Assistant' });
  await textarea.fill('Show ETH and BTC prices');
  await textarea.press('Enter');

  const cards = drawer.locator('[data-card-type="token-price"]');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0).locator('svg[data-token-mark="ethereum"]')).toBeVisible();
  await expect(cards.nth(0).locator('.agent-card-monogram')).toHaveCount(0);

  // Broken image URL triggers onError and recovers immediately into the Bitcoin SVG mark
  await expect(cards.nth(1).locator('svg[data-token-mark="bitcoin"]')).toBeVisible();
  await expect(cards.nth(1).locator('.agent-card-monogram')).toHaveCount(0);
});
