import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import pkg from '../package.json';
import { buildChaintableClientHeaders as buildHeadersDirect } from './chaintable-headers';
import {
  buildChaintableClientHeaders,
  ChaintableError,
  getCexDailyKlines,
  getCexHourlyKlines,
  getCexPairRates,
  getOnchainTokenDetail,
  getOnchainTokenHistoryPrice,
  getOnchainTokenPrices,
  getRecentTokenTransfers,
  leafage,
  normalizeTransferTimestamp,
  parseRetryAfterMs,
  rowGet,
  rowGetAll,
  rowQuery,
} from './chaintable';

type Reply = { status?: number; body: unknown; headers?: Record<string, string> };
const ok = (data: unknown): Reply => ({ body: { code: 0, message: 'ok', data } });
const fail = (status: number, code: number, headers?: Record<string, string>): Reply => ({ status, body: { code, message: 'x', data: null }, headers });

let fetchMock: ReturnType<typeof vi.fn>;
function replies(...items: Reply[]) {
  for (const r of items) {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: r.headers }));
  }
}
const headersOf = (call: number) => new Headers((fetchMock.mock.calls[call][1] as RequestInit).headers);

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('CHAINTABLE_API_KEY', '');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('chaintable client', () => {
  it('sends API-Key when configured', async () => {
    vi.stubEnv('CHAINTABLE_API_KEY', 'k');
    replies(ok({ rows: [] }));
    await rowGet('token.token.eth', ['0x1']);
    expect(headersOf(0).get('API-Key')).toBe('k');
  });

  it('sends no credential without a key', async () => {
    replies(ok({ rows: [] }));
    await rowGet('token.token.eth', ['0x1']);
    expect(headersOf(0).has('API-Key')).toBe(false);
    expect(headersOf(0).has('Authorization')).toBe(false);
  });

  it('sets the User-Agent and OpenPortfolio replica/version headers', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', '61a55acc233b1389e6da672b3d4f65cd44f027ef');
    vi.stubEnv('VERCEL_DEPLOYMENT_ID', 'dpl_9xYz1234AbCdEfGh');
    vi.stubEnv('CHAINTABLE_CLIENT_ID', '');
    vi.stubEnv('CHAINTABLE_API_KEY', 'secret-key');
    replies(ok({ rows: [] }));
    await rowQuery('balance.pool_balance.eth', 'SELECT * FROM balance.pool_balance.eth LIMIT 1');

    const sent = headersOf(0);
    expect(sent.get('User-Agent')).toBe(`open-portfolio/${pkg.version} (production; 61a55ac; dpl_9xYz1234AbCdEfGh)`);
    expect(sent.get('X-OpenPortfolio-Version')).toBe(`${pkg.version}+61a55ac`);
    expect(sent.get('X-OpenPortfolio-Replica')).toBe('dpl_9xYz1234AbCdEfGh');
    expect(sent.get('X-OpenPortfolio-Env')).toBe('production');
    expect(sent.get('API-Key')).toBe('secret-key');
    expect(sent.get('Content-Type')).toBe('application/json');
    expect(sent.has('Authorization')).toBe(false);
  });

  it.each([40200, 40201])('retries anonymously on 403 %i while keeping client headers', async (code) => {
    vi.stubEnv('CHAINTABLE_API_KEY', 'k');
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('CHAINTABLE_CLIENT_ID', 'preview-replica');
    replies(fail(403, code), ok({ rows: [{ id: 'a' }] }));
    expect(await rowGet('token.token.eth', ['a'])).toEqual([{ id: 'a' }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(headersOf(1).has('API-Key')).toBe(false);
    expect(headersOf(1).has('Authorization')).toBe(false);
    expect(headersOf(1).get('X-OpenPortfolio-Replica')).toBe('preview-replica');
    expect(headersOf(1).get('X-OpenPortfolio-Env')).toBe('preview');
  });

  it('does not retry anonymously on 403 40140', async () => {
    vi.stubEnv('CHAINTABLE_API_KEY', 'k');
    replies(fail(403, 40140));
    await expect(rowGet('token.token.eth', ['a'])).rejects.toMatchObject({ status: 403, code: 40140 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries a 429 up to 3 times, then gives up', async () => {
    replies(...Array.from({ length: 4 }, () => fail(429, 40080, { 'Retry-After': '0' })));
    const err = await rowGet('token.token.eth', ['a']).catch((e) => e);
    expect(err).toBeInstanceOf(ChaintableError);
    expect(err).toMatchObject({ status: 429, code: 40080 });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('backs off on a 429 without Retry-After, the per-second key limit', async () => {
    replies(fail(429, 40080), fail(429, 40080), ok({ rows: [{ id: 'a' }] }));
    const started = Date.now();
    expect(await rowGet('token.token.eth', ['a'])).toEqual([{ id: 'a' }]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(Date.now() - started).toBeGreaterThanOrEqual(400);
  });

  it('gives up at once when Retry-After is longer than 5 seconds', async () => {
    replies(fail(429, 40080, { 'Retry-After': '30' }));
    await expect(rowGet('token.token.eth', ['a'])).rejects.toMatchObject({ status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('parses both numeric and RFC 9110 HTTP-date Retry-After headers cleanly', async () => {
    const now = Date.UTC(2026, 11, 31, 15, 0, 0);
    expect(parseRetryAfterMs(null, now)).toBeNull();
    expect(parseRetryAfterMs('2', now)).toBe(2000);
    expect(parseRetryAfterMs('Thu, 31 Dec 2026 15:00:02 GMT', now)).toBe(2000);
    expect(parseRetryAfterMs('Thu, 31 Dec 2026 14:59:58 GMT', now)).toBe(0);
    expect(Number.isNaN(parseRetryAfterMs('not-a-date', now))).toBe(true);

    // Past HTTP-date Retry-After triggers an immediate retry instead of failing on NaN
    replies(
      fail(429, 40080, { 'Retry-After': 'Thu, 01 Jan 2026 00:00:00 GMT' }),
      ok({ rows: [{ id: 'recovered' }] }),
    );
    expect(await rowGet('token.token.eth', ['recovered'])).toEqual([{ id: 'recovered' }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives every request a timeout', async () => {
    replies(ok({ rows: [] }));
    await rowGet('token.token.eth', ['a']);
    expect((fetchMock.mock.calls[0][1] as RequestInit).signal).toBeInstanceOf(AbortSignal);
  });

  it('reports a timeout while reading the body as itself', async () => {
    const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({ start: (controller) => controller.error(timeout) })));
    await expect(rowGet('token.token.eth', ['0x1'])).rejects.toBe(timeout);
  });

  it('treats a body that is not JSON as an error with the HTTP status', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 502 }));
    await expect(rowGet('token.token.eth', ['0x1'])).rejects.toMatchObject({ status: 502, code: -1 });
  });

  it('names the status and code in the error message', async () => {
    replies(fail(502, 50106));
    await expect(rowGet('token.token.eth', ['a'])).rejects.toThrow('/v1/table/row/get 502 50106');
  });

  it('reads many ids in batches of 500', async () => {
    replies(ok({ rows: [] }), ok({ rows: [] }), ok({ rows: [] }));
    await rowGetAll('token.token.eth', Array.from({ length: 1200 }, (_, i) => `0x${i}`));
    const sizes = fetchMock.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string).pks.length);
    expect(sizes).toEqual([500, 500, 200]);
  });

  it('paces all requests to the per-second budget', async () => {
    for (let i = 0; i < 70; i++) replies(ok({ rows: [] }));
    const started = Date.now();
    await Promise.all(Array.from({ length: 70 }, () => rowGet('token.token.eth', ['a'])));
    expect(Date.now() - started).toBeGreaterThanOrEqual(140);
  });

  it('throws ChaintableError on a non-zero code', async () => {
    replies(fail(404, 40400));
    await expect(rowGet('nope', ['a'])).rejects.toMatchObject({ status: 404, code: 40400 });
  });

  it('drops missing rows from row/get', async () => {
    replies(ok({ rows: [{ id: 'a' }, null] }));
    expect(await rowGet('token.token.eth', ['a', 'b'])).toEqual([{ id: 'a' }]);
    expect(JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)).toEqual({ table_id: 'token.token.eth', pks: ['a', 'b'] });
  });

  it('returns the JSON-RPC result', async () => {
    replies(ok({ jsonrpc: '2.0', id: 1, result: '0x10' }));
    expect(await leafage<string>(1, 'eth_blockNumber', [])).toBe('0x10');
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.chaintable.com/v1/leafage/1');
  });

  it('throws when JSON-RPC returns an error', async () => {
    replies(ok({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'execution reverted' } }));
    await expect(leafage(1, 'eth_call', [])).rejects.toBeInstanceOf(ChaintableError);
  });

  it('reads on-chain token prices, detail, and historical price with strict input guards', async () => {
    const ethId = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
    replies(
      ok({ rows: [{ id: ethId, value: 1628.98, time_at: '2026-12-31T09:22:00Z' }] }),
      ok({ success: true, error: null, result: { chain_id: 'eth', id: ethId, symbol: 'ETH', name: 'ETH', decimals: 18, price: 1630.63, logo_url: 'https://static.chaintable.com/eth.png' } }),
      ok({ success: true, error: null, result: { price: 1570.55 } }),
    );

    const prices = await getOnchainTokenPrices('eth', [ethId]);
    expect(prices.get(ethId)).toEqual({ id: ethId, priceUsd: 1628.98, timeAt: '2026-12-31T09:22:00Z' });

    const detail = await getOnchainTokenDetail('eth', ethId);
    expect(detail?.symbol).toBe('ETH');
    expect(detail?.priceUsd).toBe(1630.63);

    const hist = await getOnchainTokenHistoryPrice('eth', ethId, 1798622520);
    expect(hist.priceUsd).toBe(1570.55);

    await expect(getOnchainTokenPrices('eth; DROP TABLE', [ethId])).rejects.toThrow('Invalid chain id');
    await expect(getOnchainTokenDetail('eth', 'not-an-address')).rejects.toThrow('Invalid token address');
    await expect(getOnchainTokenHistoryPrice('eth', ethId, -5)).rejects.toThrow('Invalid timestamp');
  });

  it('reads CEX pair median rates and daily klines with fallback and symbol validation', async () => {
    replies(
      ok({
        rows: [
          { cex_id: 'okx', rate: 50827.3, updated_at: '2026-12-31T09:23:03Z' },
          { cex_id: 'coinbase', rate: 50796.71, updated_at: '2026-12-31T09:22:20Z' },
          { cex_id: 'bybit', rate: 50833.1, updated_at: '2026-12-31T09:23:04Z' },
        ],
      }),
      // First query (binance) empty -> falls back to all exchanges
      ok({ rows: [] }),
      ok({
        rows: [
          { cex_id: 'okx', open_time_at: '2026-12-31T00:00:00Z', open: 50000, high: 51000, low: 49800, close: 50827, volume: 12000 },
          { cex_id: 'okx', open_time_at: '2026-12-30T00:00:00Z', open: 49500, high: 50200, low: 49000, close: 50000, volume: 11000 },
        ],
      }),
    );

    const rates = await getCexPairRates('btc');
    expect(rates.baseSymbol).toBe('BTC');
    expect(rates.medianRate).toBe(50827.3);
    expect(rates.rates).toHaveLength(3);

    const klines = await getCexDailyKlines('btc', 7);
    expect(klines).toHaveLength(2);
    expect(klines[0].close).toBe(50827);

    await expect(getCexPairRates("BTC' OR 1=1")).rejects.toThrow('Invalid token symbol');
    await expect(getCexDailyKlines('ETH; DROP TABLE')).rejects.toThrow('Invalid token symbol');
  });

  it('prefers real 66-char tx_id over internal 32-char id in getRecentTokenTransfers', async () => {
    const addr = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';
    const realTxId = '0x71d50c1234567890abcdef1234567890abcdef1234567890abcdef12345ed31b';
    replies(
      ok({
        rows: [
          {
            id: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
            tx_id: realTxId,
            block_timestamp: '2026-12-31 10:00:00+00:00',
            from_addr: addr,
            to_addr: '0x00000000000000000000000000000000000000bb',
            token_id: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
            symbol: 'USDC',
            amount: '500',
          },
        ],
      }),
      ok({ rows: [] }),
    );

    const res = await getRecentTokenTransfers({ chain: 'eth', address: addr, limit: 24 });
    expect(res.transfers).toHaveLength(1);
    expect(res.transfers[0].txHash).toBe(realTxId);
  });

  it('appends Z to timezone-less SQL transfer timestamps, sorts numerically, and sanitizes upstream transfer errors', async () => {
    expect(normalizeTransferTimestamp('2026-12-31 12:00:00')).toBe('2026-12-31T12:00:00Z');
    expect(normalizeTransferTimestamp('2026-12-31 12:00:00.250')).toBe('2026-12-31T12:00:00.250Z');
    expect(normalizeTransferTimestamp('2026-12-31 12:00:00+00:00')).toBe('2026-12-31T12:00:00Z');

    const addr = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';
    replies(
      ok({
        rows: [
          {
            id: 'r1',
            tx_id: '0x1111',
            block_timestamp: '2026-12-31 23:59:59',
            from_addr: addr,
            to_addr: '0x00000000000000000000000000000000000000bb',
            token_id: '0xusdc',
            symbol: 'USDC',
            amount: '10',
          },
        ],
      }),
      ok({
        rows: [
          {
            id: 'r2',
            tx_id: '0x2222',
            block_timestamp: '2027-01-01 00:00:01.500',
            from_addr: '0x00000000000000000000000000000000000000bb',
            to_addr: addr,
            token_id: '0xusdc',
            symbol: 'USDC',
            amount: '20',
          },
        ],
      }),
    );

    const sorted = await getRecentTokenTransfers({ chain: 'eth', address: addr, limit: 10 });
    expect(sorted.transfers.map((t) => t.timestamp)).toEqual([
      '2027-01-01T00:00:01.500Z',
      '2026-12-31T23:59:59Z',
    ]);

    // Upstream 502 error must NOT leak raw /v1/table/row/query path
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      replies(fail(502, 50106), fail(502, 50106));
      const failed = await getRecentTokenTransfers({ chain: 'eth', address: addr, limit: 10 });
      expect(failed.transfers).toEqual([]);
      expect(failed.error).toBe('Unable to read recent transfers on eth.');
      expect(failed.error).not.toContain('/v1/table/row/query');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('reads CEX 1h klines with binance preference, fallback, and UTC numeric ordering', async () => {
    replies(
      ok({ rows: [] }),
      ok({
        rows: [
          { cex_id: 'okx', open_time_at: '2026-12-31 14:00:00', open: 50700, high: 50900, low: 50500, close: 50800, volume: 1200 },
          { cex_id: 'okx', open_time_at: '2026-12-31 15:00:00', open: 50800, high: 51000, low: 50750, close: 50950, volume: 900 },
        ],
      }),
    );

    const hourly = await getCexHourlyKlines('btc', 28);
    expect(hourly).toHaveLength(2);
    expect(hourly[0].openTimeAt).toBe('2026-12-31T15:00:00Z');
    expect(hourly[1].openTimeAt).toBe('2026-12-31T14:00:00Z');
  });
});

describe('buildChaintableClientHeaders', () => {
  it('re-exports the pure header builder from chaintable.ts', () => {
    expect(buildChaintableClientHeaders).toBe(buildHeadersDirect);
  });

  it('builds production headers with Vercel env, short commit SHA, and deployment ID', () => {
    const headers = buildChaintableClientHeaders({
      VERCEL_ENV: 'production',
      VERCEL_GIT_COMMIT_SHA: 'A1B2C3D4E5F60718293A4B5C6D7E8F9012345678',
      VERCEL_DEPLOYMENT_ID: 'dpl_9xYz1234AbCdEfGh',
      VERCEL_PROJECT_PRODUCTION_URL: 'portfolio.example.com',
      VERCEL_URL: 'portfolio-git-main.vercel.app',
    });

    expect(headers).toEqual({
      'User-Agent': `open-portfolio/${pkg.version} (production; a1b2c3d; dpl_9xYz1234AbCdEfGh)`,
      'X-OpenPortfolio-Version': `${pkg.version}+a1b2c3d`,
      'X-OpenPortfolio-Replica': 'dpl_9xYz1234AbCdEfGh',
      'X-OpenPortfolio-Env': 'production',
    });
  });

  it('builds preview headers and local development fallback cleanly', () => {
    const preview = buildChaintableClientHeaders({
      VERCEL_ENV: 'preview',
      GIT_COMMIT_SHA: 'f00ba1234567890',
      VERCEL_URL: 'open-portfolio-git-feat.vercel.app',
    });
    expect(preview).toEqual({
      'User-Agent': `open-portfolio/${pkg.version} (preview; f00ba12; open-portfolio-git-feat.vercel.app)`,
      'X-OpenPortfolio-Version': `${pkg.version}+f00ba12`,
      'X-OpenPortfolio-Replica': 'open-portfolio-git-feat.vercel.app',
      'X-OpenPortfolio-Env': 'preview',
    });

    const local = buildChaintableClientHeaders({});
    expect(local).toEqual({
      'User-Agent': `open-portfolio/${pkg.version} (development; local)`,
      'X-OpenPortfolio-Version': pkg.version,
      'X-OpenPortfolio-Replica': 'local',
      'X-OpenPortfolio-Env': 'development',
    });

    const nodeOnly = buildChaintableClientHeaders({ NODE_ENV: 'production' });
    expect(nodeOnly['X-OpenPortfolio-Env']).toBe('production');
    expect(nodeOnly['User-Agent']).toBe(`open-portfolio/${pkg.version} (production; local)`);
  });

  it('prefers explicit CHAINTABLE_CLIENT_ID override over Vercel identifiers', () => {
    const headers = buildChaintableClientHeaders({
      CHAINTABLE_CLIENT_ID: 'acme-fork-eu1',
      VERCEL_ENV: 'production',
      VERCEL_GIT_COMMIT_SHA: '1234567890abcdef1234567890abcdef12345678',
      VERCEL_DEPLOYMENT_ID: 'dpl_should_not_win',
      VERCEL_PROJECT_PRODUCTION_URL: 'fork.acme.example',
      VERCEL_URL: 'fork-preview.vercel.app',
    });

    expect(headers).toEqual({
      'User-Agent': `open-portfolio/${pkg.version} (production; 1234567; acme-fork-eu1)`,
      'X-OpenPortfolio-Version': `${pkg.version}+1234567`,
      'X-OpenPortfolio-Replica': 'acme-fork-eu1',
      'X-OpenPortfolio-Env': 'production',
    });

    // Empty after sanitization falls through to the next replica identifier.
    const fallback = buildChaintableClientHeaders({
      CHAINTABLE_CLIENT_ID: ' \r\n;() ',
      VERCEL_DEPLOYMENT_ID: 'dpl_fallback99',
    });
    expect(fallback['X-OpenPortfolio-Replica']).toBe('dpl_fallback99');
  });

  it('extracts hostnames from VERCEL_PROJECT_PRODUCTION_URL and VERCEL_URL with fallback', () => {
    const prodHost = buildChaintableClientHeaders({
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'https://user:secret@Fork.Example.com:8443/wallet/demo?tab=story#top',
      VERCEL_URL: 'ignored-preview.vercel.app',
    });
    expect(prodHost['X-OpenPortfolio-Replica']).toBe('fork.example.com');
    expect(prodHost['User-Agent']).toBe(`open-portfolio/${pkg.version} (production; fork.example.com)`);

    const bareHostWithPath = buildChaintableClientHeaders({
      VERCEL_URL: 'preview-abc.vercel.app/api/health?ok=1',
    });
    expect(bareHostWithPath['X-OpenPortfolio-Replica']).toBe('preview-abc.vercel.app');

    const invalidProdUrlFallsBack = buildChaintableClientHeaders({
      VERCEL_PROJECT_PRODUCTION_URL: ':::invalid-url:::',
      VERCEL_URL: 'https://fallback-preview.vercel.app/path',
    });
    expect(invalidProdUrlFallsBack['X-OpenPortfolio-Replica']).toBe('fallback-preview.vercel.app');
  });

  it('sanitizes CRLF, comment delimiters, whitespace, non-ASCII, and overlong tokens', () => {
    const longId = `fork-${'a'.repeat(80)}`;
    const injected = buildChaintableClientHeaders({
      VERCEL_ENV: 'prod\r\nX-Injected: true; (evil)\\ \u4e2d\u6587',
      VERCEL_GIT_COMMIT_SHA: '1234567\r\nX-Evil: 1',
      CHAINTABLE_CLIENT_ID: `${longId}\r\nX-Bad: 1; (comment)\\ \t\u00e9`,
    });

    expect(injected['X-OpenPortfolio-Env']).toBe('prodX-Injectedtrueevil');
    expect(injected['X-OpenPortfolio-Version']).toBe(pkg.version);
    expect(injected['X-OpenPortfolio-Replica']).toBe(longId.slice(0, 64));
    expect(injected['X-OpenPortfolio-Replica']).toHaveLength(64);

    for (const value of Object.values(injected)) {
      expect(value).not.toMatch(/[\r\n\t\0]/);
      expect(value).toMatch(/^[\x20-\x7e]+$/);
    }
    // User-Agent has exactly one parenthesized comment with safe tokens.
    expect(injected['User-Agent']).toBe(
      `open-portfolio/${pkg.version} (prodX-Injectedtrueevil; ${longId.slice(0, 64)})`,
    );

    // Embedded CRLF inside VERCEL_URL is rejected instead of poisoning the host token.
    const badUrl = buildChaintableClientHeaders({
      VERCEL_URL: 'https://preview.example.com\r\nX-Evil:1',
    });
    expect(badUrl['X-OpenPortfolio-Replica']).toBe('local');
    expect(badUrl['User-Agent']).toBe(`open-portfolio/${pkg.version} (development; local)`);

    // Malformed commit SHAs (too short or non-hex) are omitted cleanly.
    const badSha = buildChaintableClientHeaders({
      VERCEL_GIT_COMMIT_SHA: 'abc123',
      GIT_COMMIT_SHA: 'zzzzzzz',
    });
    expect(badSha['X-OpenPortfolio-Version']).toBe(pkg.version);
    expect(badSha['User-Agent']).toBe(`open-portfolio/${pkg.version} (development; local)`);
  });

  it('never emits Authorization or credential headers on its own', () => {
    const headers = buildChaintableClientHeaders({
      CHAINTABLE_API_KEY: 'super-secret-key',
      VERCEL_ENV: 'production',
    });
    expect(Object.keys(headers).sort()).toEqual([
      'User-Agent',
      'X-OpenPortfolio-Env',
      'X-OpenPortfolio-Replica',
      'X-OpenPortfolio-Version',
    ]);
    expect(JSON.stringify(headers)).not.toContain('super-secret-key');
  });
});
