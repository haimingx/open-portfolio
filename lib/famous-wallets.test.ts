import { describe, expect, it } from 'vitest';
import { isAddress, normalizeAddress } from './address';
import {
  COMPARE_PEERS,
  FAMOUS_WALLETS,
  WHALES,
  getComparePeersExcluding,
  pickFamousWallet,
  pickWhale,
} from './famous-wallets';

describe('famous wallets', () => {
  it('lists ten distinct, normalized addresses', () => {
    expect(FAMOUS_WALLETS).toHaveLength(10);
    for (const { address } of FAMOUS_WALLETS) {
      expect(isAddress(address)).toBe(true);
      expect(address).toBe(normalizeAddress(address));
    }
    expect(new Set(FAMOUS_WALLETS.map((w) => w.address)).size).toBe(10);
  });

  it('picks by the random value', () => {
    expect(pickFamousWallet(0)).toBe(FAMOUS_WALLETS[0]);
    expect(pickFamousWallet(0.999)).toBe(FAMOUS_WALLETS[9]);
  });
});

describe('pickWhale', () => {
  it('picks from the list by the random number', () => {
    expect(pickWhale([], 0)).toBe('nick.eth');
    expect(pickWhale([], 0.999)).toBe('jesse.base.eth');
  });

  it('never picks a wallet already on the page', () => {
    for (let i = 0; i < 20; i++) expect(['nick.eth', 'hayden.eth']).not.toContain(pickWhale(['nick.eth', 'hayden.eth'], i / 20));
  });

  it('ignores wallets with no name', () => {
    expect(pickWhale([null], 0)).toBe('nick.eth');
  });
});

describe('COMPARE_PEERS & getComparePeersExcluding', () => {
  it('combines vitalik.eth and WHALES into COMPARE_PEERS', () => {
    expect(COMPARE_PEERS[0]).toBe('vitalik.eth');
    expect(COMPARE_PEERS).toHaveLength(1 + WHALES.length);
  });

  it('excludes the active wallet by ENS name (case-insensitive) or known address', () => {
    const byEns = getComparePeersExcluding({ ensName: 'Vitalik.ETH' });
    expect(byEns).not.toContain('vitalik.eth');
    expect(byEns).toHaveLength(COMPARE_PEERS.length - 1);

    const byAddr = getComparePeersExcluding({
      address: FAMOUS_WALLETS[0].address.toUpperCase(),
      ensName: null,
    });
    expect(byAddr).not.toContain('vitalik.eth');

    const byWhale = getComparePeersExcluding({ ensName: 'nick.eth' });
    expect(byWhale).not.toContain('nick.eth');
    expect(byWhale).toContain('vitalik.eth');
  });
});
