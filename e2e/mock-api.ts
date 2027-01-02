import { createServer } from 'node:http';
import {
  BALANCES,
  CHAINS,
  PAGE_TREASURY_WALLET,
  PAGE_VAULT_WALLET,
  POOLS,
  PRICES,
  SLOW_PREFIX,
  STORY_WALLET,
  USDC,
  WALLET,
} from './fixture';

// Stands in for the Chaintable API so these tests depend neither on live data nor on its rate limits and timeouts.
const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11';
const SLOW_MS = 1200;
const hex = (n: bigint) => `0x${n.toString(16).padStart(64, '0')}`;
const isSlow = (key: string) => key.startsWith(SLOW_PREFIX);

// Real allowlisted token contracts from data/tokens.json used exclusively for PAGE_TREASURY_WALLET & PAGE_VAULT_WALLET.
const TREASURY_ETH_TOKENS: Record<string, string> = {
  '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': (28n * 10n ** 18n).toString(), // WETH
  '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599': (52n * 10n ** 6n).toString(), // 0.52 WBTC
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': (42_000n * 10n ** 6n).toString(), // USDC
  '0xbe9895146f7af43049ca1c1ae358b0541ea49704': (9n * 10n ** 18n).toString(), // cbETH
  '0x6b175474e89094c44da98b954eedeac495271d0f': (14_500n * 10n ** 18n).toString(), // DAI
  '0x514910771af9ca656af840dff83e8264ecf986ca': (620n * 10n ** 18n).toString(), // LINK
  '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9': (38n * 10n ** 18n).toString(), // AAVE
  '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984': (840n * 10n ** 18n).toString(), // UNI
  '0x5a98fcbea516cf06857215779fd812ca3bef1b32': (2_900n * 10n ** 18n).toString(), // LDO
  '0x4c9edd5852cd905f086c759e8383e09bff1e68b3': (6_400n * 10n ** 18n).toString(), // USDe
};

const TREASURY_ETH_PRICES: Record<string, number> = {
  '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': 3120,
  '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599': 96_200,
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': 1,
  '0xbe9895146f7af43049ca1c1ae358b0541ea49704': 3390,
  '0x6b175474e89094c44da98b954eedeac495271d0f': 1,
  '0x514910771af9ca656af840dff83e8264ecf986ca': 21.4,
  '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9': 285,
  '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984': 12.2,
  '0x5a98fcbea516cf06857215779fd812ca3bef1b32': 1.85,
  '0x4c9edd5852cd905f086c759e8383e09bff1e68b3': 1,
};

const TREASURY_BASE_TOKENS: Record<string, string> = {
  '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': (36_000n * 10n ** 6n).toString(), // USDC
  '0x2ae3f1ec7f1f5012cfeab0185bfc7aa3cf0dec22': (7n * 10n ** 18n).toString(), // cbETH
};

const TREASURY_BASE_PRICES: Record<string, number> = {
  '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': 1,
  '0x2ae3f1ec7f1f5012cfeab0185bfc7aa3cf0dec22': 3390,
};

const TREASURY_ARB_TOKENS: Record<string, string> = {
  '0xaf88d065e77c8cc2239327c5edb3a432268e5831': (18_500n * 10n ** 6n).toString(), // USDC
  '0x912ce59144191c1204e64559fe8253a0e49e6548': (14_000n * 10n ** 18n).toString(), // ARB
};

const TREASURY_ARB_PRICES: Record<string, number> = {
  '0xaf88d065e77c8cc2239327c5edb3a432268e5831': 1,
  '0x912ce59144191c1204e64559fe8253a0e49e6548': 0.82,
  '0xda10009cbd5d07dd0cecc66161fc93d7c9000da1': 1,
};

const VAULT_ETH_TOKENS: Record<string, string> = {
  '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': (12n * 10n ** 18n).toString(), // WETH
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': (22_000n * 10n ** 6n).toString(), // USDC
};

const VAULT_BASE_TOKENS: Record<string, string> = {
  '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': (16_500n * 10n ** 6n).toString(), // USDC
};

const VAULT_ARB_TOKENS: Record<string, string> = {
  '0xaf88d065e77c8cc2239327c5edb3a432268e5831': (9_500n * 10n ** 6n).toString(), // USDC
  '0xda10009cbd5d07dd0cecc66161fc93d7c9000da1': (4_200n * 10n ** 18n).toString(), // DAI
};

const TREASURY_POOLS = [
  {
    pool_id: '0x0e2e000000000000000000000000000000000001',
    usd_value: 28_400,
    positions: [
      {
        name: 'Lending',
        stats: { usd_value: 28_400, debt_usd_value: 14_200 },
        detail: {
          health_rate: 1.42,
          supply_token_list: [{ id: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', symbol: 'WETH', amount: 13.65, price: 3120 }],
          borrow_token_list: [{ id: USDC.eth, symbol: 'USDC', amount: 14_200, price: 1 }],
        },
      },
    ],
  },
  {
    pool_id: '0x0e2e000000000000000000000000000000000002',
    usd_value: 16_000,
    positions: [
      {
        name: 'Lending',
        stats: { usd_value: 16_000, debt_usd_value: 4_000 },
        detail: {
          health_rate: 2.85,
          supply_token_list: [{ id: USDC.eth, symbol: 'USDC', amount: 20_000, price: 1 }],
          borrow_token_list: [{ id: '0x6b175474e89094c44da98b954eedeac495271d0f', symbol: 'DAI', amount: 4_000, price: 1 }],
        },
      },
    ],
  },
];

function rows(table: string, keys: string[]): unknown[] {
  const [space, name, chain] = table.split('.');
  if (table === 'address.address_used_chain') {
    if (keys.includes(PAGE_TREASURY_WALLET)) {
      return [{ id: PAGE_TREASURY_WALLET, eth: '2019-06-14T00:00:00Z', base: '2023-08-12T00:00:00Z', arb: '2021-10-04T00:00:00Z' }];
    }
    if (keys.includes(PAGE_VAULT_WALLET)) {
      return [{ id: PAGE_VAULT_WALLET, eth: '2021-04-20T00:00:00Z', base: '2023-09-01T00:00:00Z', arb: '2024-02-15T00:00:00Z' }];
    }
    if (keys.includes(STORY_WALLET)) {
      return [{ id: STORY_WALLET, eth: '2019-03-05T00:00:00Z', base: '2023-08-10T00:00:00Z', arb: '2023-09-12T00:00:00Z' }];
    }
    return [{ id: keys.find(isSlow) ?? WALLET, eth: '2019-03-05T00:00:00Z', base: '2023-08-10T00:00:00Z', arb: '1970-01-01T00:00:01Z' }];
  }
  if (table === 'chain.chain') return CHAINS.filter((c) => keys.includes(c.id));
  if (space === 'price') return keys.flatMap((id) => (id in (PRICES[chain] ?? {}) ? [{ id, value: PRICES[chain][id] }] : []));
  if (space === 'balance' && name === 'pool') return chain === 'eth' ? POOLS.map((p) => ({ id: p.pool_id, function_id: 'balance.parse.aave3.lending' })) : [];
  return [];
}

function query(table: string, sql = ''): unknown[] {
  if (table === 'protocol.protocol') return [{ id: 'aave3', name: 'Aave V3', logo_url: null, site_url: null }];
  if (table === 'balance.pool_balance.eth') {
    if (sql.includes(PAGE_TREASURY_WALLET)) return TREASURY_POOLS;
    if (sql.includes(PAGE_VAULT_WALLET)) return [];
    return POOLS;
  }
  return [];
}

// Calls that are not wallet balances are ENS lookups, which revert: the wallet has no primary name.
function multicall(chainId: string, calls: { to: string; data: string }[]) {
  return { results: calls.map(({ to, data }) => {
    if (to.toLowerCase() === MULTICALL3) return { code: 0, result: hex(0n), err: '' };
    if (data.startsWith('0x70a08231')) return { code: 0, result: hex(BALANCES[chainId]?.[to.toLowerCase()] ?? 0n), err: '' };
    return { code: -39000, result: '0x', err: 'execution revert' };
  }) };
}

// The project's own functions: the allowlist, one chain's balances and prices, and a wallet's past marks.
function invoke(body: { id: string; arguments: unknown[] }): unknown {
  if (body.id === 'openportfolio.listed_tokens') {
    return Object.fromEntries(CHAINS.map((c) => [c.id, Object.keys(BALANCES[c.evm_chain_id] ?? {})]));
  }
  if (body.id === 'openportfolio.chain_state') {
    const [address, chainId] = body.arguments as [string, string];
    if (address === PAGE_TREASURY_WALLET) {
      if (chainId === 'eth') return { native: '0', tokens: TREASURY_ETH_TOKENS, prices: TREASURY_ETH_PRICES };
      if (chainId === 'base') return { native: '0', tokens: TREASURY_BASE_TOKENS, prices: TREASURY_BASE_PRICES };
      if (chainId === 'arb') return { native: '0', tokens: TREASURY_ARB_TOKENS, prices: TREASURY_ARB_PRICES };
    }
    if (address === PAGE_VAULT_WALLET) {
      if (chainId === 'eth') return { native: '0', tokens: VAULT_ETH_TOKENS, prices: TREASURY_ETH_PRICES };
      if (chainId === 'base') return { native: '0', tokens: VAULT_BASE_TOKENS, prices: TREASURY_BASE_PRICES };
      if (chainId === 'arb') return { native: '0', tokens: VAULT_ARB_TOKENS, prices: TREASURY_ARB_PRICES };
    }
    const chain = CHAINS.find((c) => c.id === chainId)!;
    const held = Object.entries(BALANCES[chain.evm_chain_id] ?? {}).filter(([, raw]) => raw > 0n);
    // Keep Base under MIN_LAYER_SHARE on STORY_WALLET so Portfolio view also exercises the folded Other N chains pile.
    const tokens = Object.fromEntries(
      held.map(([token, raw]) => [token, address === STORY_WALLET && chain.id === 'base' ? (100n * 10n ** 6n).toString() : raw.toString()])
    );
    return { native: '0', tokens, prices: PRICES[chain.id] ?? {} };
  }
  // openportfolio.value_at
  const [address, chainId, timesCsv] = body.arguments as [string, string, string];
  const times = String(timesCsv).split(',');
  if (address === PAGE_TREASURY_WALLET || address === PAGE_VAULT_WALLET) {
    const isTreasury = address === PAGE_TREASURY_WALLET;
    // Derive smooth multi-day drift + gentle oscillation directly from each UTC timestamp
    // because getHistory invokes value_at one UTC day (6 marks) at a time.
    const endByChain: Record<string, number> = isTreasury
      ? { eth: 314_905, base: 59_730, arb: 29_980 }
      : { eth: 59_440, base: 16_500, arb: 13_700 };
    const endVal = endByChain[chainId] ?? 10_000;
    const nowMs = Date.now();
    const weekMs = 7 * 86_400_000;
    return {
      points: times.map((time) => {
        const ts = Date.parse(time);
        const progress = Number.isFinite(ts)
          ? Math.min(1, Math.max(0, 1 - (nowMs - ts) / weekMs))
          : 0.5;
        const drift = (progress - 1) * (isTreasury ? 0.068 : 0.036);
        const wave =
          Math.sin(progress * Math.PI * 3.2 - 0.6) * (isTreasury ? 0.016 : 0.011) +
          Math.cos(progress * Math.PI * 7.0) * 0.005;
        return { time, value: Math.round(endVal * (1 + drift + wave)) };
      }),
      skipped: 0,
    };
  }
  // Every chain is worth the same at every mark for standard WALLET / STORY_WALLET fixtures.
  return { points: times.map((time: string) => ({ time, value: 125 })), skipped: 0 };
}

createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/health') return res.end('{}');
    const body = JSON.parse(raw);
    const data = req.url === '/v1/table/row/get' ? { rows: rows(body.table_id, body.pks) }
      : req.url === '/v1/table/row/query' ? { rows: query(body.table_id, body.sql) }
        : req.url === '/v1/function/invoke' ? { success: true, error: null, result: invoke(body) }
          : { result: multicall(req.url!.split('/').pop()!, body.params[0]) };
    setTimeout(() => res.end(JSON.stringify({ code: 0, message: 'ok', data })), body.pks?.some(isSlow) ? SLOW_MS : 0);
  });
}).listen(Number(process.env.PORT));
