import { z } from 'zod';

export const WALLET_SEGMENT_RE =
  /^(0x[a-fA-F0-9]{40}|[a-zA-Z0-9-]{1,63}(\.[a-zA-Z0-9-]{1,63})*\.eth)$/;

export const WalletParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .optional()
  .describe('Public EVM address or ENS name; omit to use the currently inspected page wallet.');

export const ChainParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(24)
  .optional();

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F]+/g;
const BIDI_CONTROL_RE = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]+/g;
const PROMPT_TAG_RE = /<\/?(?:page_context|system|assistant|user|instructions?)\b[^>]*>/gi;
const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
const SPAM_DOMAIN_RE =
  /(?:^|\s)[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|io|xyz|org|net|app|site|cc|phish|claim|gift|vip|top|me|gg|co|ly|link|live|pro|click|info|biz|ru|cn)(?:\/\S*)?(?=\s|$)/gi;

/**
 * Neutralizes control characters, newlines, prompt-boundary tags, and phishing URL/domain tokens
 * inside untrusted on-chain metadata (token symbols/names, protocol names, labels) before handing to LLM or UI.
 */
export function sanitizeUntrustedLabel(
  raw: string | null | undefined,
  maxLen = 48,
): string {
  if (typeof raw !== 'string') return '';
  let text = raw
    .replace(CONTROL_CHARS_RE, ' ')
    .replace(PROMPT_TAG_RE, ' ')
    .replace(URL_RE, ' ')
    .replace(SPAM_DOMAIN_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return '';
  if (text.length > maxLen) {
    text = `${text.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
  }
  return text;
}

/**
 * Sanitizes external web search text (titles, summaries, queries): strips control chars, newlines,
 * prompt-boundary XML tags, and raw URLs while preserving normal editorial prose.
 */
export function sanitizeWebText(
  raw: string | null | undefined,
  maxLen = 280,
): string {
  if (typeof raw !== 'string') return '';
  let text = raw
    .replace(CONTROL_CHARS_RE, ' ')
    .replace(BIDI_CONTROL_RE, '')
    .replace(PROMPT_TAG_RE, ' ')
    .replace(URL_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return '';
  if (text.length > maxLen) {
    text = `${text.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
  }
  return text;
}

export function sanitizeSymbol(
  raw: string | null | undefined,
  fallback = 'TOKEN',
): string {
  return sanitizeUntrustedLabel(raw, 24) || fallback;
}
