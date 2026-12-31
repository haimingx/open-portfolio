const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;

const EXPLORER_TX_BASE: Record<string, string> = {
  eth: 'https://etherscan.io/tx/',
  base: 'https://basescan.org/tx/',
  arb: 'https://arbiscan.io/tx/',
  op: 'https://optimistic.etherscan.io/tx/',
  matic: 'https://polygonscan.com/tx/',
  bsc: 'https://bscscan.com/tx/',
  avax: 'https://snowtrace.io/tx/',
  linea: 'https://lineascan.build/tx/',
  scrl: 'https://scrollscan.com/tx/',
  era: 'https://era.zksync.network/tx/',
  xdai: 'https://gnosisscan.io/tx/',
  mnt: 'https://mantlescan.xyz/tx/',
  uni: 'https://uniscan.xyz/tx/',
  blast: 'https://blastscan.io/tx/',
  celo: 'https://celoscan.io/tx/',
  cro: 'https://cronoscan.com/tx/',
  ftm: 'https://ftmscan.com/tx/',
  metis: 'https://andromeda-explorer.metis.io/tx/',
  mode: 'https://modescan.io/tx/',
  sei: 'https://seitrace.com/tx/',
  sonic: 'https://sonicscan.org/tx/',
  taiko: 'https://taikoscan.io/tx/',
  zora: 'https://explorer.zora.energy/tx/',
  bera: 'https://berascan.com/tx/',
  hyper: 'https://purrsec.com/tx/',
  hyperevm: 'https://purrsec.com/tx/',
  plasma: 'https://plasmascan.to/tx/',
};

// Strictly allowlisted HTTPS block explorer URL builder: requires a known chain slug and exact 66-char 0x transaction hash.
export function explorerTxUrl(
  chain?: string | null,
  txHash?: string | null,
): string | null {
  if (typeof chain !== 'string' || typeof txHash !== 'string') return null;
  const key = chain.trim().toLowerCase();
  if (!key || !Object.prototype.hasOwnProperty.call(EXPLORER_TX_BASE, key)) {
    return null;
  }
  const hash = txHash.trim();
  if (!TX_HASH_RE.test(hash)) return null;
  return `${EXPLORER_TX_BASE[key]}${hash}`;
}
