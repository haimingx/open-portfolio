import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

import { StatusPage } from './status-page';
import { RateLimited } from './wallet-states';

describe('StatusPage', () => {
  it('renders branded error boundary UI with Brand, ThemeToggle, Strata accent, retry action, and address lookup', () => {
    const onRetry = vi.fn();
    const html = renderToStaticMarkup(
      createElement(StatusPage, {
        eyebrow: 'DATA UNAVAILABLE',
        title: 'Chain data could not be loaded',
        description: 'Live balances could not be fetched right now.',
        onRetry,
        showAddressLookup: true,
      }),
    );

    expect(html).toContain('data-testid="status-page"');
    expect(html).toContain('Open Portfolio');
    expect(html).toContain('src="/icon.svg"');
    expect(html).toContain('data-testid="theme-toggle"');
    expect(html).toContain('class="status-accent"');
    expect(html).toContain('DATA UNAVAILABLE');
    expect(html).toContain('Chain data could not be loaded');
    expect(html).toContain('>Try again<');
    expect(html).toContain('href="/"');
    expect(html).toContain('>Go home<');
    expect(html).toContain('href="/chat"');
    expect(html).toContain('>Open Chat<');
    expect(html).toContain('data-testid="status-address-lookup"');
  });

  it('renders 404 mode with Back to Home primary link and omits Try again when onRetry is absent', () => {
    const html = renderToStaticMarkup(
      createElement(StatusPage, {
        eyebrow: '404 · NOT FOUND',
        title: 'Page not found',
        description: 'This link does not match an active page.',
        primaryHref: '/',
        primaryLabel: 'Back to Home',
        showAddressLookup: true,
      }),
    );

    expect(html).toContain('404 · NOT FOUND');
    expect(html).toContain('Page not found');
    expect(html).toContain('>Back to Home<');
    expect(html).toContain('>Open Chat<');
    expect(html).not.toContain('>Try again<');
  });

  it('renders RateLimited through the unified branded StatusPage', () => {
    const html = renderToStaticMarkup(createElement(RateLimited));
    expect(html).toContain('data-testid="status-page"');
    expect(html).toContain('Open Portfolio');
    expect(html).toContain('RATE LIMITED');
    expect(html).toContain('Too many requests right now');
    expect(html).toContain('Deploy your own copy');
  });
});
