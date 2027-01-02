import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  ChainLogo,
  TokenLogo,
  resolveChainBrand,
  resolveTokenBrand,
  type KnownTokenBrand,
} from './logo';

describe('TokenLogo', () => {
  const MAJOR_TOKEN_CASES: readonly [string, KnownTokenBrand, string][] = [
    ['ETH', 'ethereum', 'ET'],
    ['WETH', 'ethereum', 'WE'],
    ['stETH', 'ethereum', 'ST'],
    ['wstETH', 'ethereum', 'WS'],
    ['cbETH', 'ethereum', 'CB'],
    ['rETH', 'ethereum', 'RE'],
    ['BTC', 'bitcoin', 'BT'],
    ['WBTC', 'bitcoin', 'WB'],
    ['cbBTC', 'bitcoin', 'CB'],
    ['tBTC', 'bitcoin', 'TB'],
    ['SOL', 'solana', 'SO'],
    ['WSOL', 'solana', 'WS'],
    ['JITO', 'solana', 'JI'],
    ['JitoSOL', 'solana', 'JI'],
    ['USDC', 'usdc', 'US'],
    ['USDC.e', 'usdc', 'US'],
    ['USDbC', 'usdc', 'US'],
    ['USDT', 'usdt', 'US'],
    ['USDT0', 'usdt', 'US'],
    ['DAI', 'dai', 'DA'],
    ['USDS', 'dai', 'US'],
    ['sUSDS', 'dai', 'SU'],
    ['USDe', 'usde', 'US'],
    ['sUSDe', 'usde', 'SU'],
    ['AAVE', 'aave', 'AA'],
    ['UNI', 'uni', 'UN'],
    ['LINK', 'link', 'LI'],
    ['BNB', 'bnb', 'BN'],
    ['WBNB', 'bnb', 'WB'],
    ['ARB', 'arb', 'AR'],
    ['OP', 'op', 'OP'],
    ['MATIC', 'polygon', 'MA'],
    ['POL', 'polygon', 'PO'],
    ['AVAX', 'avax', 'AV'],
  ];

  it('resolves major symbols, leading dollar signs, and wrapped/LST variants', () => {
    for (const [symbol, expectedBrand] of MAJOR_TOKEN_CASES) {
      expect(resolveTokenBrand(symbol)).toBe(expectedBrand);
      expect(resolveTokenBrand(`$${symbol}`)).toBe(expectedBrand);
    }
    expect(resolveTokenBrand('UNKNOWNCOIN')).toBeNull();
    expect(resolveTokenBrand('')).toBeNull();
    expect(resolveTokenBrand(null)).toBeNull();
  });

  it('renders crisp inline SVG brand marks (never 2-letter monograms) when src is omitted', () => {
    for (const [symbol, expectedBrand, badMonogram] of MAJOR_TOKEN_CASES) {
      const html = renderToStaticMarkup(
        createElement(TokenLogo, { src: null, symbol, size: 20 }),
      );
      expect(html, `${symbol} should render inline SVG`).toContain('<svg');
      expect(html, `${symbol} should emit data-token-mark="${expectedBrand}"`).toContain(
        `data-token-mark="${expectedBrand}"`,
      );
      expect(html, `${symbol} should preserve aria-hidden`).toContain('aria-hidden="true"');
      expect(html, `${symbol} must not fall back to text monogram`).not.toContain(
        'agent-card-monogram',
      );
      expect(html, `${symbol} must not emit >${badMonogram}<`).not.toContain(`>${badMonogram}<`);
    }
  });

  it('renders an img element when a valid src is provided', () => {
    const html = renderToStaticMarkup(
      createElement(TokenLogo, {
        src: 'https://assets.example.com/eth.png',
        symbol: 'ETH',
        size: 24,
      }),
    );
    expect(html).toContain('<img');
    expect(html).toContain('src="https://assets.example.com/eth.png"');
    expect(html).toContain('width="24"');
    expect(html).toContain('height="24"');
  });

  it('generates distinct linearGradient IDs when rendering multiple AAVE logos in one tree', () => {
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(TokenLogo, { src: null, symbol: 'AAVE', size: 20 }),
        createElement(TokenLogo, { src: null, symbol: 'AAVE', size: 24 }),
      ),
    );
    const ids = [...html.matchAll(/linearGradient id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
    expect(html).toContain(`fill="url(#${ids[0]})"`);
    expect(html).toContain(`fill="url(#${ids[1]})"`);
  });

  it('falls back gracefully to a 2-letter monogram for unknown symbols', () => {
    const cardHtml = renderToStaticMarkup(
      createElement(TokenLogo, { src: null, symbol: 'FOOBAR', size: 20 }),
    );
    expect(cardHtml).toContain('agent-card-monogram');
    expect(cardHtml).toContain('>FO<');
    expect(cardHtml).not.toContain('<svg');

    const tableHtml = renderToStaticMarkup(
      createElement(TokenLogo, {
        src: null,
        symbol: '$ZORP',
        size: 24,
        className: 'logo',
      }),
    );
    expect(tableHtml).toContain('class="logo monogram"');
    expect(tableHtml).toContain('>ZO<');
    expect(tableHtml).not.toContain('<svg');
  });
});

describe('ChainLogo', () => {
  it('renders built-in inline SVG marks for major chains and falls back to initial for unknown chains', () => {
    expect(resolveChainBrand('Ethereum', 'eth')).toBe('ethereum');
    expect(resolveChainBrand('Base', 'base')).toBe('base');

    const baseHtml = renderToStaticMarkup(
      createElement(ChainLogo, { src: null, name: 'Base', chainId: 'base', size: 16 }),
    );
    expect(baseHtml).toContain('data-chain-mark="base"');
    expect(baseHtml).not.toContain('monogram');

    const unknownHtml = renderToStaticMarkup(
      createElement(ChainLogo, { src: null, name: 'CustomNet', chainId: 'custom', size: 16 }),
    );
    expect(unknownHtml).toContain('monogram');
    expect(unknownHtml).toContain('>C<');
  });
});
