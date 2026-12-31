import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  ChaintableError,
  getCexDailyKlines,
  getCexPairRates,
  getOnchainTokenDetail,
  getOnchainTokenHistoryPrice,
  getOnchainTokenPrices,
  getRecentTokenTransfers,
  leafage,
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

  it('sets the User-Agent', async () => {
    replies(ok({ rows: [] }));
    await rowQuery('balance.pool_balance.eth', 'SELECT * FROM balance.pool_balance.eth LIMIT 1');
    expect(headersOf(0).get('User-Agent')).toMatch(/^open-portfolio\//);
  });

  it.each([40200, 40201])('retries anonymously on 403 %i', async (code) => {
    vi.stubEnv('CHAINTABLE_API_KEY', 'k');
    replies(fail(403, code), ok({ rows: [{ id: 'a' }] }));
    expect(await rowGet('token.token.eth', ['a'])).toEqual([{ id: 'a' }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(headersOf(1).has('API-Key')).toBe(false);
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
});
