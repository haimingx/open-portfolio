import { describe, expect, it } from 'vitest';
import { extractClientIp } from './client-ip';

describe('extractClientIp', () => {
  it('prioritizes edge-authoritative headers over spoofable x-forwarded-for', () => {
    expect(
      extractClientIp(
        new Headers({
          'x-forwarded-for': '198.51.100.99, 10.0.0.1',
          'x-vercel-forwarded-for': '203.0.113.10, 10.0.0.2',
          'cf-connecting-ip': '203.0.113.20',
          'x-real-ip': '203.0.113.30',
        }),
      ),
    ).toBe('203.0.113.10');

    expect(
      extractClientIp(
        new Headers({
          'x-forwarded-for': '198.51.100.99',
          'cf-connecting-ip': '203.0.113.20',
          'x-real-ip': '203.0.113.30',
        }),
      ),
    ).toBe('203.0.113.20');

    expect(
      extractClientIp(
        new Headers({
          'x-forwarded-for': '198.51.100.99',
          'x-real-ip': '203.0.113.30',
        }),
      ),
    ).toBe('203.0.113.30');
  });

  it('falls back to x-forwarded-for first hop and finally unknown', () => {
    expect(
      extractClientIp(new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' })),
    ).toBe('203.0.113.9');
    expect(extractClientIp(new Headers())).toBe('unknown');
    expect(extractClientIp(new Headers({ 'x-forwarded-for': '   ,  ' }))).toBe('unknown');
  });
});
