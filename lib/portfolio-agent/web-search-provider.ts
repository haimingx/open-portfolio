import 'server-only';

import { sanitizeWebText } from './tools/server/shared';

export interface WebSearchResultItem {
  title: string;
  url: string;
  domain: string;
  summary: string;
}

export interface WebSearchResponse {
  query: string;
  results: WebSearchResultItem[];
  error?: string;
}

export interface WebSearchProvider {
  search(input: {
    query: string;
    contextSize?: 'low' | 'medium';
    maxResults?: number;
    signal?: AbortSignal;
  }): Promise<WebSearchResponse>;
}

const DEFAULT_BASE_URL = 'https://api.prod.adaptionlabs.ai/api/v1';
const DEFAULT_MODEL = 'gemma-4-31b-it';
const DEFAULT_TIMEOUT_MS = 12_000;
const DEFAULT_MAX_RESULTS = 5;

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const INTERNAL_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa'];

/**
 * Strictly validates an external web URL against SSRF, credential injection, and non-HTTPS schemes.
 */
export function safeHttpsUrl(raw: unknown): { url: string; domain: string; dedupeKey: string } | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;

  const rawHost = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!rawHost || !rawHost.includes('.')) return null;
  // Reject IPv6 literals, raw IPv4 addresses (including 127.*, 10.*, 192.168.*, 169.254.*), and local/internal hosts.
  if (rawHost.includes(':') || rawHost.includes('[') || rawHost.includes(']')) return null;
  if (IPV4_RE.test(rawHost)) return null;
  if (rawHost === 'localhost' || INTERNAL_HOST_SUFFIXES.some((s) => rawHost.endsWith(s))) {
    return null;
  }

  const domain = rawHost.replace(/^www\./i, '');
  if (!domain || !domain.includes('.')) return null;

  const cleanPath = parsed.pathname.replace(/\/+$/, '') || '/';
  const dedupeKey = `${domain}${cleanPath}${parsed.search}`.toLowerCase();

  return {
    url: parsed.toString(),
    domain,
    dedupeKey,
  };
}

interface RawSourceCandidate {
  title?: unknown;
  url?: unknown;
  summary?: unknown;
  snippet?: unknown;
  highlights?: unknown;
  text?: unknown;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function extractSummary(candidate: RawSourceCandidate): string {
  if (typeof candidate.summary === 'string' && candidate.summary.trim()) {
    return sanitizeWebText(candidate.summary, 280);
  }
  if (typeof candidate.snippet === 'string' && candidate.snippet.trim()) {
    return sanitizeWebText(candidate.snippet, 280);
  }
  if (Array.isArray(candidate.highlights)) {
    const joined = candidate.highlights
      .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
      .join(' ');
    if (joined) return sanitizeWebText(joined, 280);
  }
  if (typeof candidate.text === 'string' && candidate.text.trim()) {
    return sanitizeWebText(candidate.text, 280);
  }
  return '';
}

function extractCandidatesFromResponsesPayload(json: unknown): RawSourceCandidate[] {
  const root = asRecord(json);
  const output = Array.isArray(root?.output) ? root.output : [];
  const primary: RawSourceCandidate[] = [];
  const actionSources: RawSourceCandidate[] = [];
  const citations: RawSourceCandidate[] = [];

  for (const item of output) {
    const rec = asRecord(item);
    if (!rec) continue;

    if (rec.type === 'web_search_call') {
      if (Array.isArray(rec.results)) {
        for (const r of rec.results) {
          const rRec = asRecord(r);
          if (rRec) primary.push(rRec as RawSourceCandidate);
        }
      }
      const action = asRecord(rec.action);
      if (Array.isArray(action?.sources)) {
        for (const s of action.sources) {
          const sRec = asRecord(s);
          if (sRec) actionSources.push(sRec as RawSourceCandidate);
        }
      }
    } else if (rec.type === 'message' && Array.isArray(rec.content)) {
      for (const part of rec.content) {
        const partRec = asRecord(part);
        if (!partRec || !Array.isArray(partRec.annotations)) continue;
        for (const ann of partRec.annotations) {
          const annRec = asRecord(ann);
          if (!annRec) continue;
          if (annRec.type === 'url_citation') {
            const nested = asRecord(annRec.url_citation);
            citations.push({
              title: nested?.title ?? annRec.title,
              url: nested?.url ?? annRec.url,
              summary: nested?.summary ?? annRec.summary ?? '',
            });
          }
        }
      }
    }
  }

  if (primary.length > 0) return primary;
  if (actionSources.length > 0) return actionSources;
  return citations;
}

function buildCompositeSignal(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!callerSignal) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([callerSignal, timeoutSignal]);
  }
  return callerSignal.aborted ? callerSignal : timeoutSignal;
}

export interface AdaptionWebSearchProviderOptions {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class AdaptionWebSearchProvider implements WebSearchProvider {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: AdaptionWebSearchProviderOptions = {}) {
    this.baseUrl = (options.baseUrl?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.apiKey = options.apiKey?.trim() || '';
    this.model = options.model?.trim() || DEFAULT_MODEL;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  async search(input: {
    query: string;
    contextSize?: 'low' | 'medium';
    maxResults?: number;
    signal?: AbortSignal;
  }): Promise<WebSearchResponse> {
    const cleanQuery = sanitizeWebText(input.query, 160);
    if (!cleanQuery) {
      return { query: '', results: [], error: 'Search query cannot be empty.' };
    }
    if (!this.apiKey) {
      return {
        query: cleanQuery,
        results: [],
        error: 'Web search is not configured.',
      };
    }

    const maxResults = Math.max(1, Math.min(8, Math.floor(input.maxResults ?? DEFAULT_MAX_RESULTS)));
    const contextSize = input.contextSize === 'medium' ? 'medium' : 'low';
    const endpoint = `${this.baseUrl}/responses`;

    let res: Response;
    try {
      res = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          input: `Use web_search to find factual, up-to-date information for: ${cleanQuery}. Reply briefly.`,
          tools: [{ type: 'web_search', search_context_size: contextSize }],
          tool_choice: 'required',
          max_output_tokens: 96,
          store: false,
        }),
        signal: buildCompositeSignal(input.signal, this.timeoutMs),
      });
    } catch (err) {
      const isAbort =
        err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
      return {
        query: cleanQuery,
        results: [],
        error: isAbort ? 'Web search timed out.' : 'Web search request failed.',
      };
    }

    if (!res.ok) {
      return {
        query: cleanQuery,
        results: [],
        error: `Web search returned HTTP ${res.status}.`,
      };
    }

    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      return {
        query: cleanQuery,
        results: [],
        error: 'Web search returned invalid JSON.',
      };
    }

    const candidates = extractCandidatesFromResponsesPayload(payload);
    const seen = new Set<string>();
    const results: WebSearchResultItem[] = [];

    for (const candidate of candidates) {
      if (results.length >= maxResults) break;
      const safe = safeHttpsUrl(candidate.url);
      if (!safe) continue;
      if (seen.has(safe.dedupeKey)) continue;
      seen.add(safe.dedupeKey);

      const title =
        sanitizeWebText(typeof candidate.title === 'string' ? candidate.title : '', 100) ||
        safe.domain;
      const summary = extractSummary(candidate);

      results.push({
        title,
        url: safe.url,
        domain: safe.domain,
        summary,
      });
    }

    return {
      query: cleanQuery,
      results,
    };
  }
}

export function createDefaultWebSearchProvider(
  env: Record<string, string | undefined> = process.env,
): WebSearchProvider {
  return new AdaptionWebSearchProvider({
    baseUrl: env.AI_BASE_URL,
    apiKey: env.AI_API_KEY,
    model: env.AI_MODEL,
  });
}
