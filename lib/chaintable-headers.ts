// Builds RFC 9110 identification headers for outgoing Chaintable API requests.
// Kept separate from `lib/chaintable.ts` (which imports `server-only`) so CLI scripts share the exact same contract.
import pkg from '../package.json';

export type ChaintableClientHeaders = {
  'User-Agent': string;
  'X-OpenPortfolio-Version': string;
  'X-OpenPortfolio-Replica': string;
  'X-OpenPortfolio-Env': string;
};

const MAX_TOKEN_LENGTH = 64;
// Restrict dynamic tokens to RFC 9110 safe ASCII token characters to prevent CRLF injection and User-Agent comment breakout.
const UNSAFE_TOKEN_CHARS = /[^A-Za-z0-9._+-]/g;
const GIT_SHA_RE = /^[0-9a-f]{7,64}$/i;
const HTTP_SCHEME_RE = /^https?:\/\//i;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function sanitizeToken(value: string | undefined, maxLength = MAX_TOKEN_LENGTH): string | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(UNSAFE_TOKEN_CHARS, '').slice(0, maxLength);
  return cleaned.length > 0 ? cleaned : undefined;
}

function parseCommitShort(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed || !GIT_SHA_RE.test(trimmed)) return undefined;
  return trimmed.slice(0, 7).toLowerCase();
}

function extractHost(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  // Reject embedded control characters before URL parsing because WHATWG URL strips CR/LF/TAB internally.
  if (!trimmed || hasControlChar(trimmed)) return undefined;
  try {
    const url = new URL(HTTP_SCHEME_RE.test(trimmed) ? trimmed : `https://${trimmed}`);
    return sanitizeToken(url.hostname);
  } catch {
    return undefined;
  }
}

const PACKAGE_VERSION = sanitizeToken(pkg.version) ?? '0.0.0';

export function buildChaintableClientHeaders(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ChaintableClientHeaders {
  const envName = sanitizeToken(env.VERCEL_ENV) ?? sanitizeToken(env.NODE_ENV) ?? 'development';
  const commitShort = parseCommitShort(env.VERCEL_GIT_COMMIT_SHA) ?? parseCommitShort(env.GIT_COMMIT_SHA);
  const replica =
    sanitizeToken(env.CHAINTABLE_CLIENT_ID) ??
    sanitizeToken(env.VERCEL_DEPLOYMENT_ID) ??
    extractHost(env.VERCEL_PROJECT_PRODUCTION_URL) ??
    extractHost(env.VERCEL_URL) ??
    'local';

  const comment = commitShort ? `${envName}; ${commitShort}; ${replica}` : `${envName}; ${replica}`;
  const version = commitShort ? `${PACKAGE_VERSION}+${commitShort}` : PACKAGE_VERSION;

  return {
    'User-Agent': `open-portfolio/${PACKAGE_VERSION} (${comment})`,
    'X-OpenPortfolio-Version': version,
    'X-OpenPortfolio-Replica': replica,
    'X-OpenPortfolio-Env': envName,
  };
}
