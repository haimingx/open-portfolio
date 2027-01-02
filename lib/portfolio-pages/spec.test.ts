import { describe, expect, it } from 'vitest';
import {
  applyPagePatchOps,
  FORBIDDEN_HTML_RE,
  MAX_TOTAL_NARRATIVE_CHARS,
  PageSpecV1Schema,
  type PageSpecV1,
} from './spec';

const ADDR_A = '0x1111111111111111111111111111111111111111';
const ADDR_B = '0x2222222222222222222222222222222222222222';
const ADDR_C = '0x3333333333333333333333333333333333333333';
const ADDR_D = '0x4444444444444444444444444444444444444444';

function makeBaseSpec(): PageSpecV1 {
  return PageSpecV1Schema.parse({
    schemaVersion: 1,
    title: 'Treasury Overview',
    subtitle: 'Live multi-chain treasury posture',
    wallets: [
      { id: 'main', address: '0x111111111111111111111111111111111111111A', ensName: 'alice.eth', label: 'Main' },
      { id: 'vault', address: ADDR_B, label: 'Vault' },
    ],
    blocks: [
      {
        id: 'kpis',
        type: 'kpi-strip',
        walletId: 'all',
        metrics: ['total_net_worth', 'total_debt', 'chain_count'],
      },
      {
        id: 'strata',
        type: 'chain-strata',
        walletId: 'all',
        variant: 'layers',
      },
      {
        id: 'notes',
        type: 'narrative',
        tone: 'editorial',
        markdown: 'Dust holdings under <$0.01 are excluded from visual highlights. ETH -> USDC.',
      },
    ],
  });
}

describe('PageSpecV1Schema', () => {
  it('parses a valid multi-wallet spec with all 7 block types and canonicalizes addresses', () => {
    const parsed = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'Full Portfolio Report',
      subtitle: 'Covers all seven declarative blocks',
      theme: { palette: 'blend', colorMode: 'dark' },
      wallets: [
        { id: 'w1', address: '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', ensName: 'one.eth' },
        { id: 'w2', address: ADDR_B, label: 'Second' },
      ],
      hero: { mode: 'compare', scope: 'combined', showCurve: true },
      blocks: [
        { id: 'b1', type: 'kpi-strip', walletId: 'all', metrics: ['total_net_worth', 'seven_day_change_pct'] },
        { id: 'b2', type: 'chain-strata', walletId: 'w1', variant: 'story', maxChains: 6 },
        { id: 'b3', type: 'trend-chart', walletId: 'all' },
        { id: 'b4', type: 'holdings-table', walletId: 'all', kind: 'tokens', chain: 'ETH', filter: 'all', limit: 15 },
        { id: 'b5', type: 'defi-risk', walletId: 'w1', chain: 'ARB', showHealthySummary: true },
        { id: 'b6', type: 'wallet-compare', firstWalletId: 'w1', secondWalletId: 'w2' },
        { id: 'b7', type: 'narrative', tone: 'callout', markdown: 'Risk cushion stays above **1.50**.' },
      ],
    });

    expect(parsed.wallets[0].address).toBe('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(parsed.blocks[3].type === 'holdings-table' ? parsed.blocks[3].chain : '').toBe('eth');
    expect(parsed.blocks[4].type === 'defi-risk' ? parsed.blocks[4].chain : '').toBe('arb');
  });

  it('rejects raw HTML tags and inline event handlers in narrative, title, and subtitle', () => {
    const payloads = [
      '<script>alert(1)</script>',
      '</SCRIPT>',
      '<iframe src="https://evil.example"></iframe>',
      '<img src=x onerror=alert(1)>',
      '<svg onload=alert(1)>',
      '<style>body{display:none}</style>',
      '<a href="x" onclick="alert(1)">click</a>',
      '<form action="https://phish.test"><input name="key"></form>',
    ];

    for (const payload of payloads) {
      expect(FORBIDDEN_HTML_RE.test(payload)).toBe(true);
      const base = makeBaseSpec();
      const res = PageSpecV1Schema.safeParse({
        ...base,
        blocks: [
          ...base.blocks.slice(0, 2),
          { id: 'bad', type: 'narrative', tone: 'editorial', markdown: `Check ${payload}` },
        ],
      });
      expect(res.success).toBe(false);
    }

    const badTitle = PageSpecV1Schema.safeParse({
      ...makeBaseSpec(),
      title: 'Treasury <script>x</script>',
    });
    expect(badTitle.success).toBe(false);

    // Legitimate finance inequalities and autolinks stay allowed.
    expect(FORBIDDEN_HTML_RE.test('Dust <$0.01 and 1 < 2 <https://example.com>')).toBe(false);
  });

  it('enforces wallet count, uniqueness, reserved id, and address deduplication', () => {
    const base = makeBaseSpec();

    // Reserved "all"
    expect(
      PageSpecV1Schema.safeParse({
        ...base,
        wallets: [{ id: 'all', address: ADDR_A }],
      }).success,
    ).toBe(false);

    // Duplicate wallet id
    expect(
      PageSpecV1Schema.safeParse({
        ...base,
        wallets: [
          { id: 'dup', address: ADDR_A },
          { id: 'dup', address: ADDR_B },
        ],
      }).success,
    ).toBe(false);

    // Duplicate wallet address across checksum case
    expect(
      PageSpecV1Schema.safeParse({
        ...base,
        wallets: [
          { id: 'w1', address: '0x111111111111111111111111111111111111111a' },
          { id: 'w2', address: '0x111111111111111111111111111111111111111A' },
        ],
      }).success,
    ).toBe(false);

    // > 3 wallets
    expect(
      PageSpecV1Schema.safeParse({
        ...base,
        wallets: [
          { id: 'w1', address: ADDR_A },
          { id: 'w2', address: ADDR_B },
          { id: 'w3', address: ADDR_C },
          { id: 'w4', address: ADDR_D },
        ],
      }).success,
    ).toBe(false);
  });

  it('enforces cross-field block references, trend-chart cap, block cap, and narrative total budget', () => {
    const base = makeBaseSpec();

    // Unknown walletId reference
    expect(
      PageSpecV1Schema.safeParse({
        ...base,
        blocks: [{ id: 'b1', type: 'chain-strata', walletId: 'missing', variant: 'layers' }],
      }).success,
    ).toBe(false);

    // Self-compare rejected
    expect(
      PageSpecV1Schema.safeParse({
        ...base,
        blocks: [{ id: 'cmp', type: 'wallet-compare', firstWalletId: 'main', secondWalletId: 'main' }],
      }).success,
    ).toBe(false);

    // Unknown compare target rejected
    expect(
      PageSpecV1Schema.safeParse({
        ...base,
        blocks: [{ id: 'cmp', type: 'wallet-compare', firstWalletId: 'main', secondWalletId: 'ghost' }],
      }).success,
    ).toBe(false);

    // Duplicate block IDs rejected
    expect(
      PageSpecV1Schema.safeParse({
        ...base,
        blocks: [
          { id: 'same', type: 'trend-chart', walletId: 'all' },
          { id: 'same', type: 'defi-risk', walletId: 'all' },
        ],
      }).success,
    ).toBe(false);

    // > 2 trend-chart blocks rejected
    expect(
      PageSpecV1Schema.safeParse({
        ...base,
        blocks: [
          { id: 't1', type: 'trend-chart', walletId: 'all' },
          { id: 't2', type: 'trend-chart', walletId: 'main' },
          { id: 't3', type: 'trend-chart', walletId: 'vault' },
        ],
      }).success,
    ).toBe(false);

    // > 6000 total narrative chars rejected across 3 blocks of 2200 chars each
    const longMd = 'a'.repeat(2200);
    expect(longMd.length * 3).toBeGreaterThan(MAX_TOTAL_NARRATIVE_CHARS);
    expect(
      PageSpecV1Schema.safeParse({
        ...base,
        blocks: [
          { id: 'n1', type: 'narrative', tone: 'editorial', markdown: longMd },
          { id: 'n2', type: 'narrative', tone: 'editorial', markdown: longMd },
          { id: 'n3', type: 'narrative', tone: 'editorial', markdown: longMd },
        ],
      }).success,
    ).toBe(false);

    // Holdings limit > 25 rejected
    expect(
      PageSpecV1Schema.safeParse({
        ...base,
        blocks: [{ id: 'h1', type: 'holdings-table', walletId: 'all', limit: 26 }],
      }).success,
    ).toBe(false);
  });
});

describe('applyPagePatchOps', () => {
  it('applies meta, wallet, block upsert, reorder, and removal atomically without mutating input', () => {
    const initial = makeBaseSpec();
    const snapshot = structuredClone(initial);

    const res = applyPagePatchOps(initial, [
      { op: 'set_meta', title: 'Updated Brief', subtitle: null, theme: { palette: 'fade' } },
      { op: 'upsert_wallet', id: 'cold', address: ADDR_C, label: 'Cold Vault' },
      {
        op: 'upsert_block',
        index: 1,
        block: { id: 'risk', type: 'defi-risk', walletId: 'cold', showHealthySummary: true },
      },
      { op: 'remove_block', blockId: 'notes' },
      { op: 'reorder_blocks', blockIds: ['risk', 'strata', 'kpis'] },
    ]);

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.spec.title).toBe('Updated Brief');
    expect(res.spec.subtitle).toBeUndefined();
    expect(res.spec.theme).toEqual({ palette: 'fade', colorMode: 'auto' });
    expect(res.spec.wallets.map((w) => w.id)).toEqual(['main', 'vault', 'cold']);
    expect(res.spec.blocks.map((b) => b.id)).toEqual(['risk', 'strata', 'kpis']);
    // Original spec remained untouched
    expect(initial).toEqual(snapshot);
  });

  it('rejects dangling wallet removals, invalid reorder sets, and removing the last block', () => {
    const base = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'Single Block',
      wallets: [
        { id: 'main', address: ADDR_A },
        { id: 'vault', address: ADDR_B },
      ],
      blocks: [{ id: 'only', type: 'chain-strata', walletId: 'vault', variant: 'layers' }],
    });

    const removeReferenced = applyPagePatchOps(base, [{ op: 'remove_wallet', walletId: 'vault' }]);
    expect(removeReferenced.ok).toBe(false);

    const removeLastBlock = applyPagePatchOps(base, [{ op: 'remove_block', blockId: 'only' }]);
    expect(removeLastBlock.ok).toBe(false);

    const badReorder = applyPagePatchOps(base, [{ op: 'reorder_blocks', blockIds: ['other'] }]);
    expect(badReorder.ok).toBe(false);

    const missingWallet = applyPagePatchOps(base, [{ op: 'remove_wallet', walletId: 'nope' }]);
    expect(missingWallet.ok).toBe(false);
  });
});
