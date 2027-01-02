import 'server-only';
import { isAddress } from 'viem';
import { buildChaintableClientHeaders } from './chaintable-headers';
import { API_ORIGIN } from './data-sources';

export { buildChaintableClientHeaders, type ChaintableClientHeaders } from './chaintable-headers';

const BASE = process.env.CHAINTABLE_API_BASE ?? API_ORIGIN;
// 403 with 40200/40201 means the key's account is out of balance or quota and anonymous access still works; other 403s are permission errors that anonymous access would not fix.
const KEY_FALLBACK_CODES = new Set([40200, 40201]);
// Rendering waits on the server, so a longer Retry-After fails at once and the page shows the partial result.
const MAX_RETRY_AFTER_SECONDS = 5;
// A stuck request fails only its chain instead of holding the page until the function times out.
const REQUEST_TIMEOUT_MS = 10000;

export class ChaintableError extends Error {
  constructor(public status: number, public code: number, message: string) {
    super(message);
    this.name = 'ChaintableError';
  }
}

type Envelope<T> = { code: number; message: string; data: T };

// Every request goes through one token bucket: at most RATE per second per function instance. The account's own limit is a
// quota setting the API does not expose; measured, it tolerates 20 requests a second and rejects bursts of 30 and more, so the
// site paces below it rather than discovering it through 429s. Wallet reads and reference data share this single limiter.
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// Overridable so the pace can follow the account's limit without a code change.
const RATE = Number(process.env.CHAINTABLE_RATE ?? 20);
let tokens = RATE;
let refilled = Date.now();
let queue: Promise<void> = Promise.resolve();

function take(): Promise<void> {
  queue = queue.then(async () => {
    for (;;) {
      const now = Date.now();
      tokens = Math.min(RATE, tokens + ((now - refilled) / 1000) * RATE);
      refilled = now;
      if (tokens >= 1) {
        tokens -= 1;
        return;
      }
      await sleep(((1 - tokens) / RATE) * 1000);
    }
  });
  return queue;
}

// API keys are limited per account per second and a 429 has no Retry-After but clears within a second: back off with jitter so concurrent requests do not retry together.
const MAX_RETRIES = 3;
const BACKOFF_MS = 150;

export function parseRetryAfterMs(header: string | null, nowMs = Date.now()): number | null {
  if (header === null) return null;
  const trimmed = header.trim();
  if (!trimmed) return NaN;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return Number(trimmed) * 1000;
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isFinite(dateMs)) return NaN;
  return Math.max(0, dateMs - nowMs);
}

async function request<T>(path: string, body?: unknown, useKey = true, attempt = 0): Promise<T> {
  await take();
  const key = useKey ? process.env.CHAINTABLE_API_KEY : undefined;
  const headers: Record<string, string> = { ...buildChaintableClientHeaders() };
  if (key) headers['API-Key'] = key;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  // Only a body that is not JSON counts as empty; a timeout or dropped connection while reading it must surface as itself.
  const payload = (await res.json().catch((error) => {
    if (error instanceof SyntaxError) return null;
    throw error;
  })) as Envelope<T> | null;
  const code = payload?.code ?? -1;
  if (res.ok && code === 0) return payload!.data;

  if (res.status === 403 && key && KEY_FALLBACK_CODES.has(code)) return request(path, body, false, attempt);
  if (res.status === 429 && attempt < MAX_RETRIES) {
    const parsedWait = parseRetryAfterMs(res.headers.get('Retry-After'));
    const wait = parsedWait === null ? BACKOFF_MS * 2 ** attempt + Math.random() * 100 : parsedWait;
    if (Number.isFinite(wait) && wait <= MAX_RETRY_AFTER_SECONDS * 1000) {
      await sleep(wait);
      return request(path, body, useKey, attempt + 1);
    }
  }
  throw new ChaintableError(res.status, code, `${path} ${res.status} ${code}: ${payload?.message || res.statusText || 'no message'}`);
}

export async function rowGet<T>(tableId: string, pks: string[]): Promise<T[]> {
  const data = await request<{ rows: (T | null)[] }>('/v1/table/row/get', { table_id: tableId, pks });
  return data.rows.filter((row): row is T => row !== null);
}

// row/get fails with too many keys (50106 from about 1,500), so keys go in batches of 500.
const ROW_BATCH = 500;
export async function rowGetAll<T>(tableId: string, pks: string[]): Promise<T[]> {
  const batches = Array.from({ length: Math.ceil(pks.length / ROW_BATCH) }, (_, i) => pks.slice(i * ROW_BATCH, (i + 1) * ROW_BATCH));
  return (await Promise.all(batches.map((batch) => rowGet<T>(tableId, batch)))).flat();
}

export async function rowQuery<T>(tableId: string, sql: string): Promise<T[]> {
  const data = await request<{ rows: T[] }>('/v1/table/row/query', { table_id: tableId, sql });
  return data.rows;
}

export async function leafage<T>(chainId: number, method: string, params: unknown[]): Promise<T> {
  const data = await request<{ result?: T; error?: { code: number; message: string } }>(
    `/v1/leafage/${chainId}`, { jsonrpc: '2.0', id: 1, method, params });
  if (data.error) throw new ChaintableError(200, data.error.code, `${method} on chain ${chainId}: ${data.error.message}`);
  return data.result as T;
}

// A function call holds a platform executor for its whole run, and too many at once makes every call run past its time
// limit, so calls beyond this many wait for a free slot. The rate limiter above paces starts; this caps what runs.
const MAX_RUNNING = 24;
let running = 0;
const waiting: (() => void)[] = [];

async function slot<T>(run: () => Promise<T>): Promise<T> {
  if (running >= MAX_RUNNING) await new Promise<void>((resolve) => waiting.push(resolve));
  running += 1;
  try {
    return await run();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

// A Chaintable function's own failure comes back as success: false inside a 200 response.
export async function invoke<T>(functionId: string, args: unknown[]): Promise<T> {
  const data = await slot(() => request<{ success: boolean; error: string | null; result: T }>('/v1/function/invoke', { id: functionId, arguments: args }));
  if (!data.success) throw new ChaintableError(200, -1, `${functionId}: ${data.error ?? 'failed'}`);
  return data.result;
}

const CHAIN_ID_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
const MAX_TRANSFER_LIMIT = 60;

export interface TokenTransferRecord {
  timestamp: string;
  direction: 'in' | 'out';
  tokenId: string;
  symbol: string | null;
  amount: string;
  counterparty: string;
  txHash: string;
}

export interface RecentTokenTransfersResult {
  chain: string;
  address: string;
  transfers: TokenTransferRecord[];
  error?: string;
}

interface RawTransferRow {
  id?: string;
  tx_id?: string;
  tx_hash?: string;
  transaction_hash?: string;
  block_timestamp?: string;
  from_addr?: string;
  to_addr?: string;
  token_id?: string;
  symbol?: string | null;
  amount?: string | number | null;
  value?: string | number | null;
  raw_amount?: string | number | null;
}

const ISO_NO_TZ_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/;

export function normalizeTransferTimestamp(value: string | undefined): string {
  if (!value) return '';
  const normalized = String(value).trim().replace(' ', 'T').replace(/\+00:00$/, 'Z');
  // Append Z when no explicit timezone offset exists so Date.parse always interprets SQL UTC timestamps in UTC.
  return ISO_NO_TZ_RE.test(normalized) ? `${normalized}Z` : normalized;
}

function timestampToMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function formatTransferQueryError(chain: string, error: unknown): string {
  if (error instanceof ChaintableError && error.status === 429) {
    return `Transfer lookup on ${chain} is temporarily rate-limited.`;
  }
  if (
    error instanceof Error &&
    (error.name === 'AbortError' ||
      error.name === 'TimeoutError' ||
      /\b(timeout|timed out)\b/i.test(error.message))
  ) {
    return `Transfer lookup on ${chain} timed out.`;
  }
  return `Unable to read recent transfers on ${chain}.`;
}

// Controlled read-only query against token.token_transfer.{chain}: validates EVM address, chain whitelist, and hard limit before splicing SQL.
export async function getRecentTokenTransfers(params: {
  chain: string;
  address: string;
  limit?: number;
  allowedChains?: ReadonlySet<string>;
}): Promise<RecentTokenTransfersResult> {
  const rawChain = params.chain.trim().toLowerCase();
  const rawAddress = params.address.trim();

  if (!isAddress(rawAddress)) {
    return { chain: rawChain, address: rawAddress, transfers: [], error: 'Invalid EVM address.' };
  }
  const address = rawAddress.toLowerCase();

  if (!CHAIN_ID_PATTERN.test(rawChain) || (params.allowedChains && !params.allowedChains.has(rawChain))) {
    return { chain: rawChain, address, transfers: [], error: `Unsupported chain "${rawChain}".` };
  }

  const limit = Math.min(MAX_TRANSFER_LIMIT, Math.max(1, Math.floor(params.limit ?? 10)));
  const tableId = `token.token_transfer.${rawChain}`;

  try {
    const [outgoing, incoming] = await Promise.all([
      rowQuery<RawTransferRow>(
        tableId,
        `SELECT * FROM ${tableId} WHERE from_addr = '${address}' ORDER BY block_timestamp DESC LIMIT ${limit}`,
      ),
      rowQuery<RawTransferRow>(
        tableId,
        `SELECT * FROM ${tableId} WHERE to_addr = '${address}' ORDER BY block_timestamp DESC LIMIT ${limit}`,
      ),
    ]);

    const seen = new Set<string>();
    const combined: TokenTransferRecord[] = [];
    const pushRows = (rows: RawTransferRow[], direction: 'in' | 'out') => {
      for (const row of rows) {
        const txHash = String(row.tx_id || row.tx_hash || row.transaction_hash || row.id || '');
        const tokenId = String(row.token_id ?? '').toLowerCase();
        const timestamp = normalizeTransferTimestamp(row.block_timestamp);
        const dedupeKey = `${row.id || txHash}:${tokenId}:${direction}:${row.from_addr ?? ''}:${row.to_addr ?? ''}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        const rawAmount = row.amount ?? row.value ?? row.raw_amount ?? '0';
        const counterparty = String(direction === 'out' ? (row.to_addr ?? '') : (row.from_addr ?? '')).toLowerCase();
        combined.push({
          timestamp,
          direction,
          tokenId,
          symbol: row.symbol ?? null,
          amount: String(rawAmount),
          counterparty,
          txHash,
        });
      }
    };

    pushRows(outgoing, 'out');
    pushRows(incoming, 'in');
    combined.sort((a, b) => timestampToMs(b.timestamp) - timestampToMs(a.timestamp));

    return { chain: rawChain, address, transfers: combined.slice(0, limit) };
  } catch (error) {
    console.error(`open-portfolio: transfer query failed on ${rawChain}`, error);
    return {
      chain: rawChain,
      address,
      transfers: [],
      error: formatTransferQueryError(rawChain, error),
    };
  }
}

const SAFE_CHAIN_SLUG = /^[a-z0-9_-]{1,24}$/;
const SAFE_TOKEN_HEX = /^0x[a-f0-9]{40}$/;
const SAFE_SYMBOL_PATTERN = /^[A-Z0-9._-]{1,20}$/;

function sanitizeChainSlug(chain: string): string {
  const normalized = chain.trim().toLowerCase();
  if (!SAFE_CHAIN_SLUG.test(normalized)) {
    throw new Error(`Invalid chain id "${chain}".`);
  }
  return normalized;
}

function sanitizeTokenHex(tokenId: string): string {
  const normalized = tokenId.trim().toLowerCase();
  if (!SAFE_TOKEN_HEX.test(normalized)) {
    throw new Error(`Invalid token address "${tokenId}".`);
  }
  return normalized;
}

function sanitizeSymbol(symbol: string): string {
  const normalized = symbol.trim().toUpperCase();
  if (!SAFE_SYMBOL_PATTERN.test(normalized)) {
    throw new Error(`Invalid token symbol "${symbol}".`);
  }
  return normalized;
}

export interface OnchainTokenPrice {
  id: string;
  priceUsd: number;
  timeAt: string;
}

export async function getOnchainTokenPrices(
  chain: string,
  tokenIds: string[],
): Promise<Map<string, OnchainTokenPrice>> {
  const safeChain = sanitizeChainSlug(chain);
  const safeIds = [...new Set(tokenIds.map((id) => sanitizeTokenHex(id)))];
  if (!safeIds.length) return new Map();

  const rows = await rowGetAll<{ id: string; value?: number | null; time_at?: string }>(
    `price.price.${safeChain}`,
    safeIds,
  );
  const result = new Map<string, OnchainTokenPrice>();
  for (const row of rows) {
    const id = String(row.id ?? '').toLowerCase();
    if (typeof row.value === 'number' && Number.isFinite(row.value) && row.value > 0) {
      result.set(id, {
        id,
        priceUsd: row.value,
        timeAt: row.time_at ? String(row.time_at) : '',
      });
    }
  }
  return result;
}

export interface OnchainTokenDetail {
  chainId: string;
  id: string;
  symbol: string;
  name: string;
  decimals: number;
  priceUsd: number | null;
  logoUrl: string | null;
}

export async function getOnchainTokenDetail(
  chain: string,
  tokenId: string,
): Promise<OnchainTokenDetail | null> {
  const safeChain = sanitizeChainSlug(chain);
  const safeId = sanitizeTokenHex(tokenId);

  const raw = await invoke<{
    chain_id?: string;
    id?: string;
    symbol?: string;
    name?: string;
    decimals?: number;
    price?: number | null;
    logo_url?: string | null;
  } | null>('token.api.token', [safeChain, safeId]);

  if (!raw || !raw.id) return null;
  return {
    chainId: String(raw.chain_id ?? safeChain),
    id: String(raw.id).toLowerCase(),
    symbol: String(raw.symbol ?? '').trim() || safeId.slice(0, 8),
    name: String(raw.name ?? raw.symbol ?? '').trim(),
    decimals: typeof raw.decimals === 'number' ? raw.decimals : 18,
    priceUsd:
      typeof raw.price === 'number' && Number.isFinite(raw.price) && raw.price > 0
        ? raw.price
        : null,
    logoUrl: typeof raw.logo_url === 'string' && raw.logo_url ? raw.logo_url : null,
  };
}

export async function getOnchainTokenHistoryPrice(
  chain: string,
  tokenId: string,
  timestampSec: number,
): Promise<{ priceUsd: number | null }> {
  const safeChain = sanitizeChainSlug(chain);
  const safeId = sanitizeTokenHex(tokenId);
  const safeTs = Math.floor(timestampSec);
  if (!Number.isFinite(safeTs) || safeTs <= 0) {
    throw new Error(`Invalid timestamp "${timestampSec}".`);
  }

  const raw = await invoke<{ price?: number | null } | null>('token.api.token.history_price', [
    safeChain,
    safeId,
    safeTs,
  ]);
  const price =
    raw && typeof raw.price === 'number' && Number.isFinite(raw.price) && raw.price > 0
      ? raw.price
      : null;
  return { priceUsd: price };
}

export interface CexPairRateEntry {
  cexId: string;
  rate: number;
  updatedAt: string;
}

export interface CexPairRatesResult {
  baseSymbol: string;
  quoteSymbol: string;
  medianRate: number | null;
  updatedAt: string | null;
  rates: CexPairRateEntry[];
}

export async function getCexPairRates(
  baseSymbol: string,
  quoteSymbol = 'USDT',
): Promise<CexPairRatesResult> {
  const safeBase = sanitizeSymbol(baseSymbol);
  const safeQuote = sanitizeSymbol(quoteSymbol);

  const rows = await rowQuery<{
    cex_id?: string;
    rate?: number | null;
    token_multiplier?: number | null;
    updated_at?: string;
  }>(
    'cex.cex_pair_rate',
    `SELECT * FROM cex.cex_pair_rate WHERE base_symbol = '${safeBase}' AND quote_symbol = '${safeQuote}' LIMIT 10`,
  );

  const rates: CexPairRateEntry[] = [];
  for (const row of rows) {
    if (typeof row.rate !== 'number' || !Number.isFinite(row.rate) || row.rate <= 0) continue;
    const mult =
      typeof row.token_multiplier === 'number' && row.token_multiplier > 0
        ? row.token_multiplier
        : 1;
    rates.push({
      cexId: String(row.cex_id ?? 'cex'),
      rate: row.rate / mult,
      updatedAt: row.updated_at ? String(row.updated_at) : '',
    });
  }

  rates.sort((a, b) => a.rate - b.rate);
  let medianRate: number | null = null;
  if (rates.length > 0) {
    const mid = Math.floor(rates.length / 2);
    medianRate =
      rates.length % 2 === 1
        ? rates[mid].rate
        : (rates[mid - 1].rate + rates[mid].rate) / 2;
  }

  const latestUpdatedAt =
    rates
      .map((r) => r.updatedAt)
      .filter(Boolean)
      .sort()
      .at(-1) ?? null;

  return {
    baseSymbol: safeBase,
    quoteSymbol: safeQuote,
    medianRate,
    updatedAt: latestUpdatedAt,
    rates,
  };
}

export interface CexDailyKline {
  openTimeAt: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  cexId: string;
}

interface RawCexKlineRow {
  cex_id?: string;
  open_time_at?: string;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
  token_multiplier?: number | null;
}

async function queryCexKlines(
  tableId: 'cex.cex_pair_kline_1d' | 'cex.cex_pair_kline_1h',
  baseSymbol: string,
  limit: number,
  maxLimit: number,
  quoteSymbol = 'USDT',
): Promise<CexDailyKline[]> {
  const safeBase = sanitizeSymbol(baseSymbol);
  const safeQuote = sanitizeSymbol(quoteSymbol);
  const safeLimit = Math.min(maxLimit, Math.max(1, Math.floor(limit)));

  const parseRows = (rows: RawCexKlineRow[]): CexDailyKline[] => {
    const byTime = new Map<string, CexDailyKline>();
    for (const r of rows) {
      if (
        !r.open_time_at ||
        typeof r.close !== 'number' ||
        !Number.isFinite(r.close) ||
        r.close <= 0
      ) {
        continue;
      }
      const mult =
        typeof r.token_multiplier === 'number' && r.token_multiplier > 0
          ? r.token_multiplier
          : 1;
      const openTimeAt = normalizeTransferTimestamp(String(r.open_time_at));
      if (byTime.has(openTimeAt)) continue;
      byTime.set(openTimeAt, {
        openTimeAt,
        open: (typeof r.open === 'number' ? r.open : r.close) / mult,
        high: (typeof r.high === 'number' ? r.high : r.close) / mult,
        low: (typeof r.low === 'number' ? r.low : r.close) / mult,
        close: r.close / mult,
        volume: typeof r.volume === 'number' && Number.isFinite(r.volume) ? r.volume : 0,
        cexId: String(r.cex_id ?? 'cex'),
      });
    }
    return [...byTime.values()]
      .sort((a, b) => timestampToMs(b.openTimeAt) - timestampToMs(a.openTimeAt))
      .slice(0, safeLimit);
  };

  let rows = await rowQuery<RawCexKlineRow>(
    tableId,
    `SELECT * FROM ${tableId} WHERE cex_id = 'binance' AND base_symbol = '${safeBase}' AND quote_symbol = '${safeQuote}' ORDER BY open_time_at DESC LIMIT ${safeLimit}`,
  );

  if (rows.length === 0) {
    rows = await rowQuery<RawCexKlineRow>(
      tableId,
      `SELECT * FROM ${tableId} WHERE base_symbol = '${safeBase}' AND quote_symbol = '${safeQuote}' ORDER BY open_time_at DESC LIMIT ${Math.min(maxLimit * 2, safeLimit * 3)}`,
    );
  }

  return parseRows(rows);
}

export async function getCexDailyKlines(
  baseSymbol: string,
  limit = 7,
  quoteSymbol = 'USDT',
): Promise<CexDailyKline[]> {
  return queryCexKlines('cex.cex_pair_kline_1d', baseSymbol, limit, 30, quoteSymbol);
}

export async function getCexHourlyKlines(
  baseSymbol: string,
  limit = 28,
  quoteSymbol = 'USDT',
): Promise<CexDailyKline[]> {
  return queryCexKlines('cex.cex_pair_kline_1h', baseSymbol, limit, 48, quoteSymbol);
}
