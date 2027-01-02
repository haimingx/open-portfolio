import { describe, expect, it } from 'vitest';
import {
  distinctWalletBadgeName,
  isAddressLikeLabel,
  isRawContractSymbol,
  stripLeadingWalletPrefix,
} from './wallet-identity';

const RAW_ADDR = '0xa9d1e08c7793af67e9d92fe308d5697fb81d3e43';
const OTHER_ADDR = '0x1111111111111111111111111111111111111111';

describe('wallet-identity deduplication helpers', () => {
  it('identifies full and truncated address strings regardless of ellipsis style or casing', () => {
    expect(isAddressLikeLabel(RAW_ADDR, RAW_ADDR)).toBe(true);
    expect(isAddressLikeLabel(RAW_ADDR.toUpperCase(), RAW_ADDR)).toBe(true);
    expect(isAddressLikeLabel('0xa9d1...3e43', RAW_ADDR)).toBe(true);
    expect(isAddressLikeLabel('0xa9d1…3e43', RAW_ADDR)).toBe(true);
    expect(isAddressLikeLabel('0xA9D1..3E43', RAW_ADDR)).toBe(true);
    expect(isAddressLikeLabel('0xa9d1e0...3e43', RAW_ADDR)).toBe(true);

    expect(isAddressLikeLabel('vitalik.eth', RAW_ADDR)).toBe(false);
    expect(isAddressLikeLabel('Core Treasury', RAW_ADDR)).toBe(false);
    expect(isAddressLikeLabel('0x1111...1111', RAW_ADDR)).toBe(false);
    expect(isAddressLikeLabel('', RAW_ADDR)).toBe(false);
    expect(isAddressLikeLabel(null, RAW_ADDR)).toBe(false);
  });

  it('picks only human-readable badge names distinct from the wallet address', () => {
    expect(distinctWalletBadgeName(RAW_ADDR, null, null)).toBeNull();
    expect(distinctWalletBadgeName(RAW_ADDR, '0xa9d1...3e43', null)).toBeNull();
    expect(distinctWalletBadgeName(RAW_ADDR, '0xa9d1…3e43', RAW_ADDR)).toBeNull();
    expect(distinctWalletBadgeName(RAW_ADDR, '0xa9d1...3e43', 'vitalik.eth')).toBe('vitalik.eth');
    expect(distinctWalletBadgeName(RAW_ADDR, 'Core Treasury', 'vitalik.eth')).toBe('Core Treasury');
    expect(distinctWalletBadgeName(OTHER_ADDR, 'Reserve Vault', null)).toBe('Reserve Vault');
  });

  it('detects missing or raw 0x contract hashes as non-symbol contract identifiers', () => {
    expect(isRawContractSymbol(null)).toBe(true);
    expect(isRawContractSymbol('')).toBe(true);
    expect(isRawContractSymbol('0x3c0f...1a32')).toBe(true);
    expect(isRawContractSymbol('0x3c0f1234')).toBe(true);
    expect(isRawContractSymbol(RAW_ADDR, RAW_ADDR)).toBe(true);
    expect(isRawContractSymbol('USDC')).toBe(false);
    expect(isRawContractSymbol('WETH')).toBe(false);
  });

  it('strips redundant leading wallet prefixes across ENS, label, shortAddr, punctuation, and Unicode remainders', () => {
    const names = ['vitalik.eth', 'Core Desk', RAW_ADDR];

    expect(stripLeadingWalletPrefix('vitalik.eth — Wallet Composition', names)).toBe(
      'Wallet Composition',
    );
    expect(stripLeadingWalletPrefix('VITALIK.ETH - Risk Desk', names)).toBe('Risk Desk');
    expect(stripLeadingWalletPrefix('vitalik.eth: DeFi Overview', names)).toBe('DeFi Overview');
    expect(stripLeadingWalletPrefix('vitalik.eth · Treasury Brief', names)).toBe('Treasury Brief');
    expect(stripLeadingWalletPrefix('vitalik.eth | Allocation', names)).toBe('Allocation');
    expect(stripLeadingWalletPrefix('vitalik.eth / Summary', names)).toBe('Summary');
    expect(stripLeadingWalletPrefix("vitalik.eth's Portfolio", names)).toBe('Portfolio');
    expect(stripLeadingWalletPrefix('Core Desk — Liquidity Sheet', names)).toBe('Liquidity Sheet');
    expect(stripLeadingWalletPrefix('0xa9d1...3e43: Risk Desk', names)).toBe('Risk Desk');
    expect(stripLeadingWalletPrefix('0xa9d1…3e43 Portfolio Brief', names)).toBe('Portfolio Brief');

    // Non-ASCII / CJK remainder separated by whitespace (escaped to keep source ASCII-clean)
    const unicodeRemainder = '\u94fe\u4e0a\u6301\u4ed3 Folio';
    expect(stripLeadingWalletPrefix(`abcgo.eth ${unicodeRemainder}`, ['abcgo.eth'])).toBe(
      unicodeRemainder,
    );

    // Exact duplicates (or empty remainders) return null to omit redundant hero title line
    expect(stripLeadingWalletPrefix('vitalik.eth', names)).toBeNull();
    expect(stripLeadingWalletPrefix('vitalik.eth — ', names)).toBeNull();
    expect(stripLeadingWalletPrefix('0xa9d1...3e43', names)).toBeNull();
    expect(stripLeadingWalletPrefix(RAW_ADDR, names)).toBeNull();

    // Non-matching titles or partial word overlaps remain completely untouched
    expect(stripLeadingWalletPrefix('Wallet Composition', names)).toBe('Wallet Composition');
    expect(stripLeadingWalletPrefix('Ethereum Desk', ['eth'])).toBe('Ethereum Desk');
  });
});
