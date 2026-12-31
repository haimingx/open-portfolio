function firstForwardedHop(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(',')[0]?.trim();
  return first || null;
}

/**
 * Extracts the client IP address, prioritizing edge-authoritative proxy headers
 * over client-appendable x-forwarded-for to prevent rate-limit spoofing.
 */
export function extractClientIp(headers: Headers): string {
  const vercelIp = firstForwardedHop(headers.get('x-vercel-forwarded-for'));
  if (vercelIp) return vercelIp;
  const cfIp = headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  const realIp = headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  const forwardedIp = firstForwardedHop(headers.get('x-forwarded-for'));
  if (forwardedIp) return forwardedIp;
  return 'unknown';
}
