'use client';

import { useId, useState, type ReactNode } from 'react';

export type KnownChainBrand =
  | 'ethereum'
  | 'base'
  | 'arbitrum'
  | 'optimism'
  | 'polygon'
  | 'bsc'
  | 'avalanche'
  | 'solana'
  | 'linea'
  | 'scroll'
  | 'zksync'
  | 'gnosis';

export type KnownTokenBrand =
  | 'ethereum'
  | 'bitcoin'
  | 'solana'
  | 'usdc'
  | 'usdt'
  | 'dai'
  | 'usde'
  | 'aave'
  | 'uni'
  | 'link'
  | 'bnb'
  | 'arb'
  | 'op'
  | 'polygon'
  | 'avax';

const CHAIN_BRAND_ALIASES: Record<string, KnownChainBrand> = {
  eth: 'ethereum',
  ethereum: 'ethereum',
  mainnet: 'ethereum',
  base: 'base',
  arb: 'arbitrum',
  arbitrum: 'arbitrum',
  'arbitrum one': 'arbitrum',
  op: 'optimism',
  opt: 'optimism',
  optimism: 'optimism',
  'op mainnet': 'optimism',
  matic: 'polygon',
  pol: 'polygon',
  polygon: 'polygon',
  'polygon pos': 'polygon',
  bsc: 'bsc',
  bnb: 'bsc',
  'bnb chain': 'bsc',
  'bnb smart chain': 'bsc',
  avax: 'avalanche',
  avalanche: 'avalanche',
  sol: 'solana',
  solana: 'solana',
  linea: 'linea',
  scrl: 'scroll',
  scroll: 'scroll',
  era: 'zksync',
  zksync: 'zksync',
  'zksync era': 'zksync',
  xdai: 'gnosis',
  gno: 'gnosis',
  gnosis: 'gnosis',
  'gnosis chain': 'gnosis',
};

const TOKEN_BRAND_ALIASES: Record<string, KnownTokenBrand> = {
  eth: 'ethereum',
  weth: 'ethereum',
  steth: 'ethereum',
  wsteth: 'ethereum',
  cbeth: 'ethereum',
  reth: 'ethereum',
  btc: 'bitcoin',
  wbtc: 'bitcoin',
  cbbtc: 'bitcoin',
  tbtc: 'bitcoin',
  sol: 'solana',
  wsol: 'solana',
  jito: 'solana',
  jitosol: 'solana',
  usdc: 'usdc',
  'usdc.e': 'usdc',
  usdbc: 'usdc',
  usdt: 'usdt',
  usdt0: 'usdt',
  dai: 'dai',
  usds: 'dai',
  susds: 'dai',
  usde: 'usde',
  susde: 'usde',
  aave: 'aave',
  uni: 'uni',
  link: 'link',
  bnb: 'bnb',
  wbnb: 'bnb',
  arb: 'arb',
  op: 'op',
  matic: 'polygon',
  pol: 'polygon',
  wmatic: 'polygon',
  wpol: 'polygon',
  avax: 'avax',
  wavax: 'avax',
};

const TOKEN_TO_CHAIN_BRAND: Partial<Record<KnownTokenBrand, KnownChainBrand>> = {
  ethereum: 'ethereum',
  solana: 'solana',
  bnb: 'bsc',
  arb: 'arbitrum',
  op: 'optimism',
  polygon: 'polygon',
  avax: 'avalanche',
};

export function resolveChainBrand(
  name?: string | null,
  chainId?: string | null,
): KnownChainBrand | null {
  for (const raw of [chainId, name]) {
    if (!raw) continue;
    const key = raw.trim().toLowerCase();
    if (!key) continue;
    const hit = CHAIN_BRAND_ALIASES[key];
    if (hit) return hit;
  }
  return null;
}

export function resolveTokenBrand(symbol?: string | null): KnownTokenBrand | null {
  if (!symbol) return null;
  const key = symbol.trim().replace(/^\$/, '').toLowerCase();
  if (!key) return null;
  return TOKEN_BRAND_ALIASES[key] ?? null;
}

interface BrandGlyph {
  bg: string;
  body: ReactNode;
}

const CHAIN_GLYPHS: Record<KnownChainBrand, BrandGlyph> = {
  ethereum: {
    bg: '#627EEA',
    body: (
      <>
        <path d="M12 4.5 7.4 12.1 12 14.8l4.6-2.7L12 4.5Z" fill="#FFFFFF" fillOpacity="0.95" />
        <path d="M12 4.5v10.3l4.6-2.7L12 4.5Z" fill="#C7D2FE" />
        <path d="M12 15.8 7.4 13.1 12 19.5l4.6-6.4-4.6 2.7Z" fill="#FFFFFF" fillOpacity="0.9" />
      </>
    ),
  },
  base: {
    bg: '#0052FF',
    body: (
      <path d="M12 5.4a6.6 6.6 0 1 1-6.56 7.35h6.56v-1.5H5.44A6.6 6.6 0 0 1 12 5.4Z" fill="#FFFFFF" />
    ),
  },
  arbitrum: {
    bg: '#213147',
    body: (
      <>
        <path d="M12 5.2 6.8 17.5h2.5l2.7-6.6 2.7 6.6h2.5L12 5.2Z" fill="#FFFFFF" />
        <path d="M13.7 13.2 15.6 17.5h2.1l-2.6-6.1-1.4 1.8Z" fill="#12AAFF" />
      </>
    ),
  },
  optimism: {
    bg: '#FF0420',
    body: (
      <>
        <circle cx="9.2" cy="12" r="2.7" stroke="#FFFFFF" strokeWidth="1.9" />
        <path d="M13.8 15V9h2.2a1.9 1.9 0 0 1 0 3.8h-2.2" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),
  },
  polygon: {
    bg: '#8247E5',
    body: (
      <>
        <path d="M15.4 9.2 12.9 7.8a1.4 1.4 0 0 0-1.4 0L8.8 9.3a1.4 1.4 0 0 0-.7 1.2v3a1.4 1.4 0 0 0 .7 1.2l2.5 1.4a1.4 1.4 0 0 0 1.4 0l2.7-1.5" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M12.2 12l2.7-1.5a1.2 1.2 0 0 1 1.2 0l1.4.8a1.2 1.2 0 0 1 .6 1v1.6a1.2 1.2 0 0 1-.6 1l-1.4.8a1.2 1.2 0 0 1-1.2 0" stroke="#E9D5FF" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),
  },
  bsc: {
    bg: '#F0B90B',
    body: (
      <>
        <path d="M12 5.6 8.9 8.7l1.3 1.3L12 8.2l1.8 1.8 1.3-1.3L12 5.6Z" fill="#FFFFFF" />
        <path d="M12 18.4 8.9 15.3l1.3-1.3 1.8 1.8 1.8-1.8 1.3 1.3-3.1 3.1Z" fill="#FFFFFF" />
        <path d="M12 10.2 10.2 12 12 13.8 13.8 12 12 10.2Z" fill="#FFFFFF" />
        <path d="M7.4 10.6 6 12l1.4 1.4L8.8 12l-1.4-1.4ZM16.6 10.6 15.2 12l1.4 1.4L18 12l-1.4-1.4Z" fill="#FFFFFF" />
      </>
    ),
  },
  avalanche: {
    bg: '#E84142',
    body: (
      <>
        <path d="M11.6 6.4 6.5 16.2h3.1l2-3.9 2 3.9h.9l-2.9-9.8Z" fill="#FFFFFF" />
        <path d="M15.4 12.1 13.3 16.2h4.2l-2.1-4.1Z" fill="#FFFFFF" />
      </>
    ),
  },
  solana: {
    bg: '#14141F',
    body: (
      <>
        <path d="M7.3 9.2h8.6l1.2-1.8H8.5L7.3 9.2Z" fill="#14F195" />
        <path d="M6.9 12.9h8.6l1.2-1.8H8.1l-1.2 1.8Z" fill="#00C2FF" />
        <path d="M7.3 16.6h8.6l1.2-1.8H8.5l-1.2 1.8Z" fill="#9945FF" />
      </>
    ),
  },
  linea: {
    bg: '#121212',
    body: (
      <>
        <path d="M8 7.5v8.8h8v-2h-5.8V7.5H8Z" fill="#FFFFFF" />
        <circle cx="15.2" cy="8.7" r="1.5" fill="#61DFFF" />
      </>
    ),
  },
  scroll: {
    bg: '#FFEEDA',
    body: (
      <path d="M8.5 7.5h6.5a2 2 0 0 1 0 4H10a2 2 0 0 0 0 4h5.5" stroke="#101010" strokeWidth="2.1" strokeLinecap="round" />
    ),
  },
  zksync: {
    bg: '#1E2336',
    body: (
      <>
        <path d="M16.8 11.4h-5.1l2.8-2.6v-2L9.2 11.4l5.3 4.6v-2l-2.8-2.6" fill="#FFFFFF" />
        <path d="M7.2 12.6h5.1l-2.8 2.6v2l5.3-4.6-5.3-4.6v2l2.8 2.6" fill="#8C8DFC" />
      </>
    ),
  },
  gnosis: {
    bg: '#04795B',
    body: (
      <>
        <path d="M7.5 11.5a4.5 4.5 0 0 1 9 0v1.2a4.5 4.5 0 0 1-9 0v-1.2Z" stroke="#FFFFFF" strokeWidth="1.7" />
        <circle cx="10.2" cy="11.6" r="1.1" fill="#FFFFFF" />
        <circle cx="13.8" cy="11.6" r="1.1" fill="#FFFFFF" />
      </>
    ),
  },
};

const UNIQUE_TOKEN_GLYPHS: Partial<Record<KnownTokenBrand, BrandGlyph>> = {
  bitcoin: {
    bg: '#F7931A',
    body: (
      <g transform="rotate(10 12 12)" fill="#FFFFFF">
        <rect x="10.05" y="5.1" width="1.25" height="2.1" rx="0.45" />
        <rect x="12.35" y="5.1" width="1.25" height="2.1" rx="0.45" />
        <rect x="10.05" y="16.8" width="1.25" height="2.1" rx="0.45" />
        <rect x="12.35" y="16.8" width="1.25" height="2.1" rx="0.45" />
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M8.4 7h4.5c1.75 0 2.85 1 2.85 2.45 0 1-.52 1.75-1.35 2.15 1.08.35 1.75 1.22 1.75 2.42 0 1.7-1.22 2.88-3.15 2.88H8.4V7Zm2.15 1.65v2.2h1.95c.75 0 1.2-.42 1.2-1.1 0-.68-.45-1.1-1.2-1.1h-1.95Zm0 3.8v2.75h2.25c.88 0 1.38-.48 1.38-1.38 0-.88-.5-1.37-1.38-1.37h-2.25Z"
        />
      </g>
    ),
  },
  usdc: {
    bg: '#2775CA',
    body: (
      <>
        <path d="M8.6 7.3a5.8 5.8 0 0 0 0 9.4M15.4 7.3a5.8 5.8 0 0 1 0 9.4" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M12 6.6v10.8M13.9 9.5c0-.9-.85-1.5-1.9-1.5s-1.9.6-1.9 1.45c0 .9.75 1.3 1.9 1.55s1.95.65 1.95 1.6c0 .95-.85 1.6-1.95 1.6s-1.95-.65-1.95-1.55" stroke="#FFFFFF" strokeWidth="1.45" strokeLinecap="round" />
      </>
    ),
  },
  usdt: {
    bg: '#26A17B',
    body: (
      <>
        <path d="M7.5 7.2h9v2.1h-3.45v8.2h-2.1V9.3H7.5V7.2Z" fill="#FFFFFF" />
        <ellipse cx="12" cy="12.5" rx="5.3" ry="1.45" stroke="#FFFFFF" strokeWidth="1.35" />
      </>
    ),
  },
  dai: {
    bg: '#F5AC37',
    body: (
      <>
        <path d="M8.6 7.4h3.5a4.6 4.6 0 1 1 0 9.2H8.6V7.4Z" stroke="#FFFFFF" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M6.8 10.6h10.4M6.8 13.4h10.4" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" />
      </>
    ),
  },
  usde: {
    bg: '#141418',
    body: (
      <>
        <circle cx="12" cy="12" r="11" stroke="#383842" strokeWidth="0.9" />
        <path d="M16.2 7.8H8.6l3.4 4.2-3.4 4.2h7.6M9.2 12h6.2" stroke="#FFFFFF" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),
  },
  uni: {
    bg: '#FF007A',
    body: (
      <>
        <path d="M16.4 6.4 12.1 10.6c-1.8.4-3.2 1.7-3.8 3.6l-.6 1.8h4.5l1.6-2.3c1.1-.4 2-1.4 2.2-2.7l.9-1.1-1.6-.6 1.1-2.9Z" fill="#FFFFFF" />
        <circle cx="12.6" cy="11.7" r="0.85" fill="#FF007A" />
      </>
    ),
  },
  link: {
    bg: '#375BD2',
    body: (
      <path d="M12 6.2 17 9.1v5.8l-5 2.9-5-2.9V9.1l5-2.9Z" stroke="#FFFFFF" strokeWidth="2.1" strokeLinejoin="round" />
    ),
  },
};

function BrandBadgeSvg({
  bg,
  defs,
  size,
  className,
  chainMark,
  tokenMark,
  children,
}: {
  bg: string;
  defs?: ReactNode;
  size: number;
  className?: string;
  chainMark?: KnownChainBrand;
  tokenMark?: KnownTokenBrand;
  children: ReactNode;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      style={{ width: size, height: size, flexShrink: 0, display: 'block' }}
      aria-hidden="true"
      data-chain-mark={tokenMark ? undefined : chainMark}
      data-token-mark={tokenMark}
    >
      {defs}
      <circle cx="12" cy="12" r="12" fill={bg} />
      {children}
    </svg>
  );
}

function ChainBrandSvg({
  brand,
  size,
  className,
  tokenMark,
}: {
  brand: KnownChainBrand;
  size: number;
  className?: string;
  tokenMark?: KnownTokenBrand;
}) {
  const glyph = CHAIN_GLYPHS[brand];
  return (
    <BrandBadgeSvg bg={glyph.bg} size={size} className={className} chainMark={brand} tokenMark={tokenMark}>
      {glyph.body}
    </BrandBadgeSvg>
  );
}

function TokenBrandSvg({
  brand,
  size,
  className,
}: {
  brand: KnownTokenBrand;
  size: number;
  className?: string;
}) {
  const gradId = useId();
  const chainAlias = TOKEN_TO_CHAIN_BRAND[brand];
  if (chainAlias) {
    return <ChainBrandSvg brand={chainAlias} size={size} className={className} tokenMark={brand} />;
  }

  if (brand === 'aave') {
    return (
      <BrandBadgeSvg
        bg={`url(#${gradId})`}
        size={size}
        className={className}
        tokenMark="aave"
        defs={
          <defs>
            <linearGradient id={gradId} x1="3" y1="21" x2="21" y2="3" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#2EBAC6" />
              <stop offset="100%" stopColor="#B6509E" />
            </linearGradient>
          </defs>
        }
      >
        <path d="M7.8 17.2 11.45 7.4a.6.6 0 0 1 1.1 0l3.65 9.8" stroke="#FFFFFF" strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M9.4 13.5h3.2" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
      </BrandBadgeSvg>
    );
  }

  const glyph = UNIQUE_TOKEN_GLYPHS[brand];
  if (!glyph) return null;
  return (
    <BrandBadgeSvg bg={glyph.bg} size={size} className={className} tokenMark={brand}>
      {glyph.body}
    </BrandBadgeSvg>
  );
}

// Native lazy-loaded img with per-src failure tracking; falls back cleanly to caller-provided UI.
function SafeImg({
  src,
  size,
  className,
  inlineSize,
  fallback,
}: {
  src?: string | null;
  size: number;
  className: string;
  inlineSize?: boolean;
  fallback: ReactNode;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) return <>{fallback}</>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- third-party logos are small and many, so they skip Next image optimization
    <img
      className={className}
      src={src}
      alt=""
      width={size}
      height={size}
      style={inlineSize ? { width: size, height: size } : undefined}
      loading="lazy"
      decoding="async"
      onError={() => setFailedSrc(src)}
    />
  );
}

/**
 * Token logo with crisp built-in inline SVG brand fallbacks for major crypto assets
 * (ETH, BTC, SOL, USDC, USDT, DAI, USDe, AAVE, UNI, LINK, BNB, ARB, OP, POL, AVAX
 * and common liquid-staking/wrapped variants) before ever degrading to a 2-letter monogram.
 */
export function TokenLogo({
  src,
  symbol,
  size = 20,
  className = 'agent-card-logo',
}: {
  src?: string | null;
  symbol: string;
  size?: number;
  className?: string;
}) {
  const brand = resolveTokenBrand(symbol);
  const clean = symbol.trim().replace(/^\$/, '');
  const monogram = (clean.slice(0, 2) || '?').toUpperCase();
  const isCardLogo = className === 'agent-card-logo';

  return (
    <SafeImg
      src={src}
      size={size}
      className={className}
      inlineSize
      fallback={
        brand ? (
          <TokenBrandSvg brand={brand} size={size} className={className} />
        ) : (
          <span
            className={isCardLogo ? 'agent-card-monogram' : `${className} monogram`}
            style={{
              width: size,
              height: size,
              ...(!isCardLogo && monogram.length > 1 ? { fontSize: '9.5px' } : {}),
            }}
            aria-hidden="true"
          >
            {monogram}
          </span>
        )
      }
    />
  );
}

// Native lazy-loaded img; a missing or failed image shows an initial instead of a gap.
export function Logo({
  src,
  label,
  className = 'logo',
  size = 24,
}: {
  src: string | null;
  label: string;
  className?: string;
  size?: number;
}) {
  return (
    <SafeImg
      src={src}
      size={size}
      className={className}
      fallback={
        <span className={`${className} monogram`} style={{ width: size, height: size }} aria-hidden="true">
          {label.slice(0, 1).toUpperCase()}
        </span>
      }
    />
  );
}

/**
 * Chain logo with crisp built-in inline SVG brand fallbacks for major EVM + Solana chains
 * before ever degrading to a single-letter monogram.
 */
export function ChainLogo({
  src,
  name,
  chainId,
  size = 20,
  className = 'chain-logo',
}: {
  src: string | null;
  name: string;
  chainId?: string | null;
  size?: number;
  className?: string;
}) {
  const brand = resolveChainBrand(name, chainId);
  return (
    <SafeImg
      src={src}
      size={size}
      className={className}
      fallback={
        brand ? (
          <ChainBrandSvg brand={brand} size={size} className={className} />
        ) : (
          <span className={`${className} monogram`} style={{ width: size, height: size }} aria-hidden="true">
            {name.slice(0, 1).toUpperCase()}
          </span>
        )
      }
    />
  );
}

export function ChainPile({
  chains,
}: {
  chains: { id: string; name: string; logoUrl: string | null }[];
}) {
  return (
    <span className="chain-pile" aria-hidden="true">
      {chains.map((c) => (
        <ChainLogo key={c.id} src={c.logoUrl} name={c.name} chainId={c.id} />
      ))}
    </span>
  );
}
