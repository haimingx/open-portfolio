import { describe, expect, it } from 'vitest';
import { parseSafeExternalHttpsUrl, safeExternalHttpsUrl } from './safe-url';

describe('safe-url', () => {
  it('accepts valid public https URLs, strips leading www. from domain, and normalizes dedupeKey', () => {
    const parsed = parseSafeExternalHttpsUrl('https://www.theblock.co/post/345678/pectra-upgrade/');
    expect(parsed).toEqual({
      url: 'https://www.theblock.co/post/345678/pectra-upgrade/',
      domain: 'theblock.co',
      dedupeKey: 'theblock.co/post/345678/pectra-upgrade',
    });
    expect(safeExternalHttpsUrl('https://ethereum.org/en/roadmap')).toBe(
      'https://ethereum.org/en/roadmap',
    );
  });

  it('rejects non-https schemes, credentials, localhost, raw IPv4/IPv6, CGNAT, multicast, reserved, and internal hosts', () => {
    const badUrls = [
      'http://theblock.co/post/1',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'https://user:pass@theblock.co/post/1',
      'https://token@theblock.co/post/1',
      'https://localhost/admin',
      'https://sub.localhost/admin',
      'https://127.0.0.1/secret',
      'https://0.0.0.0/zero',
      'https://10.0.0.1/internal',
      'https://172.16.0.1/private',
      'https://192.168.1.10/router',
      'https://100.64.0.1/cgnat',
      'https://169.254.169.254/latest/meta-data',
      'https://224.0.0.1/multicast',
      'https://240.0.0.1/reserved',
      'https://2130706433/decimal-loopback',
      'https://0x7f000001/hex-loopback',
      'https://[::1]/loopback',
      'https://[fe80::1]/link-local',
      'https://printer.local/status',
      'https://service.internal/metrics',
      'https://router.lan/',
      'https://nas.home.arpa/',
      'https://intranet/path',
      'not-a-url',
      '',
      `https://example.com/${'a'.repeat(2050)}`,
    ];

    for (const raw of badUrls) {
      expect(parseSafeExternalHttpsUrl(raw), `expected null for ${raw}`).toBeNull();
      expect(safeExternalHttpsUrl(raw), `expected null for ${raw}`).toBeNull();
    }
    expect(safeExternalHttpsUrl(null)).toBeNull();
    expect(safeExternalHttpsUrl(123)).toBeNull();
  });
});
