'use client';

import { memo } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkCjkFriendly from 'remark-cjk-friendly';
import remarkGfm from 'remark-gfm';
import { stripModelControlMarkup } from './chat-state';

const TEX_SYMBOL_MAP: Record<string, string> = {
  // Arrows
  rightarrow: '\u2192',
  to: '\u2192',
  longrightarrow: '\u2192',
  leftarrow: '\u2190',
  gets: '\u2190',
  longleftarrow: '\u2190',
  uparrow: '\u2191',
  downarrow: '\u2193',
  leftrightarrow: '\u2194',
  longleftrightarrow: '\u2194',
  updownarrow: '\u2195',
  Rightarrow: '\u21d2',
  implies: '\u21d2',
  Leftarrow: '\u21d0',
  Leftrightarrow: '\u21d4',
  iff: '\u21d4',
  Uparrow: '\u21d1',
  Downarrow: '\u21d3',
  nearrow: '\u2197',
  searrow: '\u2198',
  nwarrow: '\u2196',
  swarrow: '\u2199',
  mapsto: '\u21a6',
  // Comparisons & math operators
  approx: '\u2248',
  sim: '~',
  simeq: '\u2243',
  cong: '\u2243',
  ge: '\u2265',
  geq: '\u2265',
  geqslant: '\u2265',
  le: '\u2264',
  leq: '\u2264',
  leqslant: '\u2264',
  ne: '\u2260',
  neq: '\u2260',
  equiv: '\u2261',
  gg: '\u226b',
  ll: '\u226a',
  times: '\u00d7',
  div: '\u00f7',
  pm: '\u00b1',
  mp: '\u2213',
  cdot: '\u00b7',
  cdots: '\u2026',
  dots: '\u2026',
  ldots: '\u2026',
  infty: '\u221e',
  propto: '\u221d',
  minus: '\u2212',
  // Greek letters common in finance/crypto analysis
  Delta: '\u0394',
  delta: '\u03b4',
  Sigma: '\u03a3',
  sigma: '\u03c3',
  alpha: '\u03b1',
  beta: '\u03b2',
  gamma: '\u03b3',
  lambda: '\u03bb',
  mu: '\u03bc',
  pi: '\u03c0',
  rho: '\u03c1',
  tau: '\u03c4',
  omega: '\u03c9',
  Omega: '\u03a9',
  // Escaped punctuation inside math spans
  '%': '%',
};

const TEX_PASSTHROUGH_ESCAPES: Record<string, string> = {
  $: '$',
  '&': '&',
  ',': ' ',
  ';': ' ',
  ':': ' ',
  '!': '',
  quad: ' ',
  qquad: ' ',
};

const TEX_WRAPPER_RE = /\\(?:text|mathrm|mathbf|textbf|operatorname)\{([^{}]+)\}/g;
const TEX_COMMAND_RE = /\\([A-Za-z]+|[%$&,;:!])/g;

// Disjoint character classes keep matching strictly linear-time while requiring a TeX command inside $...$ so USD prices are never consumed.
const DOUBLE_DOLLAR_TEX_RE = /\$\$((?:[^$\n\\]|\\\$)*\\(?:[A-Za-z]+|%)(?:[^$\n\\]|\\[^\n])*)\$\$/g;
const SINGLE_DOLLAR_TEX_RE =
  /(?<!\\)\$(?!\$)((?:[^$\n\\]|\\\$)*\\(?:[A-Za-z]+|%)(?:[^$\n\\]|\\[^\n])*)(?<!\\)\$(?!\$)/g;
const PAREN_TEX_RE = /\\\(((?:[^\\\n]|\\(?!\)))*\\(?:[A-Za-z]+|%)(?:[^\\\n]|\\(?!\)))*)\\\)/g;
const BRACKET_TEX_RE = /\\\[((?:[^\\\n]|\\(?!\]))*\\(?:[A-Za-z]+|%)(?:[^\\\n]|\\(?!\]))*)\\\]/g;

// Trim stray whitespace that LLMs sometimes place after CJK terminal punctuation right before closing emphasis delimiters.
const CJK_BOLD_TRAILING_SPACE_RE =
  /\*\*(?!\s|\*)([^*\n]*[\u3002\uff01\uff1f\uff1a\uff1b\uff0c\uff09\u300d\u300f\u3011\u201d])[ \t]+\*\*/g;
const CJK_ITALIC_TRAILING_SPACE_RE =
  /(?<!\*)\*(?!\s|\*)([^*\n]*[\u3002\uff01\uff1f\uff1a\uff1b\uff0c\uff09\u300d\u300f\u3011\u201d])[ \t]+\*(?!\*)/g;

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

function convertTexBody(rawInner: string): string | null {
  const unwrapped = rawInner.replace(TEX_WRAPPER_RE, '$1');
  let matchedSymbol = false;
  let hasUnknownCommand = false;

  const converted = unwrapped.replace(TEX_COMMAND_RE, (_full, cmd: string) => {
    if (Object.prototype.hasOwnProperty.call(TEX_SYMBOL_MAP, cmd)) {
      matchedSymbol = true;
      return TEX_SYMBOL_MAP[cmd];
    }
    if (Object.prototype.hasOwnProperty.call(TEX_PASSTHROUGH_ESCAPES, cmd)) {
      return TEX_PASSTHROUGH_ESCAPES[cmd];
    }
    hasUnknownCommand = true;
    return `\\${cmd}`;
  });

  if (hasUnknownCommand || !matchedSymbol) return null;
  return converted.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+%/g, '%').trim();
}

function normalizeTexMathSpans(prose: string): string {
  const replaceSpan = (
    fullMatch: string,
    inner: string,
    offset: number,
    source: string,
    isSingleDollar: boolean,
  ): string => {
    if (isSingleDollar) {
      const trailing = source.slice(offset + fullMatch.length);
      if (/[ \t]$/.test(inner) && /^\d/.test(trailing)) {
        return fullMatch;
      }
    }
    const converted = convertTexBody(inner);
    return converted ?? fullMatch;
  };

  return prose
    .replace(DOUBLE_DOLLAR_TEX_RE, (m, inner: string, offset: number, src: string) =>
      replaceSpan(m, inner, offset, src, false),
    )
    .replace(BRACKET_TEX_RE, (m, inner: string, offset: number, src: string) =>
      replaceSpan(m, inner, offset, src, false),
    )
    .replace(PAREN_TEX_RE, (m, inner: string, offset: number, src: string) =>
      replaceSpan(m, inner, offset, src, false),
    )
    .replace(SINGLE_DOLLAR_TEX_RE, (m, inner: string, offset: number, src: string) =>
      replaceSpan(m, inner, offset, src, true),
    );
}

function normalizeProseChunk(prose: string): string {
  return normalizeTexMathSpans(prose)
    .replace(CJK_BOLD_TRAILING_SPACE_RE, '**$1**')
    .replace(CJK_ITALIC_TRAILING_SPACE_RE, '*$1*');
}

function normalizeNonFencedSegment(segment: string): string {
  let out = '';
  let proseStart = 0;
  let i = 0;

  while (i < segment.length) {
    if (segment[i] !== '`') {
      i += 1;
      continue;
    }

    const openStart = i;
    while (i < segment.length && segment[i] === '`') i += 1;
    const tickLen = i - openStart;

    let closeStart = -1;
    let scan = i;
    while (scan < segment.length) {
      if (segment[scan] !== '`') {
        scan += 1;
        continue;
      }
      const runStart = scan;
      while (scan < segment.length && segment[scan] === '`') scan += 1;
      if (scan - runStart === tickLen) {
        closeStart = runStart;
        break;
      }
    }

    if (closeStart !== -1) {
      if (openStart > proseStart) {
        out += normalizeProseChunk(segment.slice(proseStart, openStart));
      }
      const closeEnd = closeStart + tickLen;
      out += segment.slice(openStart, closeEnd);
      proseStart = closeEnd;
      i = closeEnd;
    }
  }

  if (proseStart < segment.length) {
    out += normalizeProseChunk(segment.slice(proseStart));
  }
  return out;
}

/**
 * Normalizes unambiguous TeX math symbol spans into plain Unicode outside fenced code blocks
 * and inline code spans while leaving USD prices and literal code untouched.
 */
export function preprocessMarkdown(content: string): string {
  const sanitized = stripModelControlMarkup(content);
  const normalized = sanitized.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const outSegments: string[] = [];
  let proseLines: string[] = [];
  let activeFence: { char: string; len: number } | null = null;

  const flushProse = () => {
    if (proseLines.length === 0) return;
    outSegments.push(normalizeNonFencedSegment(proseLines.join('\n')));
    proseLines = [];
  };

  for (const line of lines) {
    if (activeFence) {
      outSegments.push(line);
      const closeRe = new RegExp(`^ {0,3}${activeFence.char}{${activeFence.len},}[ \\t]*$`);
      if (closeRe.test(line)) {
        activeFence = null;
      }
      continue;
    }

    const openMatch = FENCE_OPEN_RE.exec(line);
    if (openMatch) {
      const marker = openMatch[1];
      const info = openMatch[2];
      const fenceChar = marker[0];
      if (fenceChar === '~' || !info.includes('`')) {
        flushProse();
        activeFence = { char: fenceChar, len: marker.length };
        outSegments.push(line);
        continue;
      }
    }

    proseLines.push(line);
  }

  flushProse();
  return outSegments.join('\n');
}

export function sanitizeMarkdownHref(rawHref?: string): string | null {
  if (!rawHref) return null;
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('#')) return trimmed;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'mailto:'
    ) {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

function safeUrlTransform(url: string): string {
  return sanitizeMarkdownHref(url) ?? '';
}

const REMARK_PLUGINS = [remarkGfm, remarkCjkFriendly];

// Shift Markdown headings h1..h6 -> h2..h6 so the drawer never emits a competing page-level <h1>.
const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => <h2>{children}</h2>,
  h2: ({ children }) => <h3>{children}</h3>,
  h3: ({ children }) => <h4>{children}</h4>,
  h4: ({ children }) => <h5>{children}</h5>,
  h5: ({ children }) => <h6>{children}</h6>,
  h6: ({ children }) => <h6>{children}</h6>,
  a: ({ href, children }) => {
    const safeHref = sanitizeMarkdownHref(href);
    if (!safeHref) return <span>{children}</span>;
    const isExternal = /^https?:\/\//i.test(safeHref);
    return (
      <a
        href={safeHref}
        {...(isExternal ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {children}
      </a>
    );
  },
  // Block remote Markdown images in assistant replies to prevent prompt-injected tracking beacons.
  img: ({ alt }) => (alt ? <span>{alt}</span> : null),
  table: ({ children }) => (
    <div className="agent-md-table-wrap">
      <table className="agent-md-table">{children}</table>
    </div>
  ),
};

export const SafeMarkdown = memo(function SafeMarkdown({
  content,
  isStreaming = false,
}: {
  content: string;
  isStreaming?: boolean;
}) {
  const prepared = preprocessMarkdown(content);
  return (
    <div className="agent-md" data-streaming={isStreaming ? 'true' : undefined}>
      <Markdown
        remarkPlugins={REMARK_PLUGINS}
        components={MARKDOWN_COMPONENTS}
        urlTransform={safeUrlTransform}
      >
        {prepared}
      </Markdown>
    </div>
  );
});
