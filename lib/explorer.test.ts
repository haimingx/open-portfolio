import { describe, expect, it } from 'vitest';
import { explorerTxUrl } from './explorer';

const VALID_HASH = '0x71d50c1234567890abcdef1234567890abcdef1234567890abcdef12345ed31b';

describe('explorerTxUrl', () => {
  it('builds verified HTTPS explorer URLs for allowlisted chains and 66-char 0x tx hashes', () => {
    expect(explorerTxUrl('eth', VALID_HASH)).toBe(`https://etherscan.io/tx/${VALID_HASH}`);
    expect(explorerTxUrl('BASE', VALID_HASH)).toBe(`https://basescan.org/tx/${VALID_HASH}`);
    expect(explorerTxUrl('arb', VALID_HASH)).toBe(`https://arbiscan.io/tx/${VALID_HASH}`);
    expect(explorerTxUrl('op', VALID_HASH)).toBe(`https://optimistic.etherscan.io/tx/${VALID_HASH}`);
    expect(explorerTxUrl('matic', VALID_HASH)).toBe(`https://polygonscan.com/tx/${VALID_HASH}`);
    expect(explorerTxUrl('bsc', VALID_HASH)).toBe(`https://bscscan.com/tx/${VALID_HASH}`);
    expect(explorerTxUrl('avax', VALID_HASH)).toBe(`https://snowtrace.io/tx/${VALID_HASH}`);
    expect(explorerTxUrl('linea', VALID_HASH)).toBe(`https://lineascan.build/tx/${VALID_HASH}`);
    expect(explorerTxUrl('sonic', VALID_HASH)).toBe(`https://sonicscan.org/tx/${VALID_HASH}`);
  });

  it('rejects unknown chains, prototype keys, short/internal UUIDs, and non-hex or injection strings', () => {
    expect(explorerTxUrl('unknown', VALID_HASH)).toBeNull();
    expect(explorerTxUrl('toString', VALID_HASH)).toBeNull();
    expect(explorerTxUrl('constructor', VALID_HASH)).toBeNull();
    expect(explorerTxUrl('', VALID_HASH)).toBeNull();
    expect(explorerTxUrl(null, VALID_HASH)).toBeNull();

    // Missing 0x prefix or short/internal UUID
    expect(explorerTxUrl('eth', VALID_HASH.slice(2))).toBeNull();
    expect(explorerTxUrl('eth', '0x1234')).toBeNull();
    expect(explorerTxUrl('eth', 'a1b2c3d4e5f60718293a4b5c6d7e8f90')).toBeNull();

    // Non-hex characters / injection payloads
    expect(explorerTxUrl('eth', `${VALID_HASH}?evil=1`)).toBeNull();
    expect(explorerTxUrl('eth', 'javascript:alert(1)')).toBeNull();
    expect(explorerTxUrl('eth', `${VALID_HASH.slice(0, -1)}g`)).toBeNull();
  });
});
