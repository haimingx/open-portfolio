import 'server-only';

import { extractClientIp as extractClientIpFromHeaders } from '@/lib/client-ip';
import { pipeline, redisConfig } from '@/lib/redis';

export const DEFAULT_CHAT_IP_LIMIT = 20;
export const DEFAULT_CHAT_ACTOR_LIMIT = 10;
export const DEFAULT_SESSION_IP_LIMIT = 60;
export const DEFAULT_RATE_WINDOW_MS = 60_000;
export const DEFAULT_PAGE_MUTATION_ACTOR_LIMIT = 20;
export const DEFAULT_PAGE_MUTATION_IP_LIMIT = 30;
export const DEFAULT_PAGE_PUBLISH_ACTOR_LIMIT = 5;
export const DEFAULT_PAGE_PUBLISH_IP_LIMIT = 10;
export const DEFAULT_PAGE_PUBLISH_WINDOW_MS = 60 * 60 * 1000;

const MAX_MEMORY_BUCKETS = 2000;

interface MemoryBucket {
  timestamps: number[];
}

const memoryBuckets = new Map<string, MemoryBucket>();

export function resetAgentRateLimitForTesting(): void {
  memoryBuckets.clear();
}

export function extractClientIp(request: Request): string {
  return extractClientIpFromHeaders(request.headers);
}

export function assertSameOrigin(
  request: Request,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const originHeader = request.headers.get('origin');
  if (!originHeader) return true;

  let originHost: string;
  try {
    originHost = new URL(originHeader).host.toLowerCase();
  } catch {
    return false;
  }

  const allowedHosts = new Set<string>();
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  if (forwardedHost) allowedHosts.add(forwardedHost.toLowerCase());
  const hostHeader = request.headers.get('host')?.trim();
  if (hostHeader) allowedHosts.add(hostHeader.toLowerCase());
  try {
    allowedHosts.add(new URL(request.url).host.toLowerCase());
  } catch {
    // Ignore unparseable request URL.
  }
  if (env.BETTER_AUTH_URL?.trim()) {
    try {
      allowedHosts.add(new URL(env.BETTER_AUTH_URL.trim()).host.toLowerCase());
    } catch {
      // Ignore malformed env URL.
    }
  }

  return allowedHosts.has(originHost);
}

function checkMemoryBucket(
  key: string,
  limit: number,
  windowMs: number,
  nowMs: number,
): { allowed: boolean; retryAfterSec: number } {
  const cutoff = nowMs - windowMs;
  let bucket = memoryBuckets.get(key);
  if (!bucket) {
    if (memoryBuckets.size >= MAX_MEMORY_BUCKETS) {
      for (const [k, b] of memoryBuckets.entries()) {
        if (b.timestamps.length === 0 || b.timestamps[b.timestamps.length - 1] <= cutoff) {
          memoryBuckets.delete(k);
        }
      }
      if (memoryBuckets.size >= MAX_MEMORY_BUCKETS) {
        const oldestKey = memoryBuckets.keys().next().value;
        if (oldestKey !== undefined) memoryBuckets.delete(oldestKey);
      }
    }
    bucket = { timestamps: [] };
    memoryBuckets.set(key, bucket);
  }

  bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
  if (bucket.timestamps.length >= limit) {
    const oldest = bucket.timestamps[0] ?? nowMs;
    const retryAfterMs = Math.max(1000, oldest + windowMs - nowMs);
    return { allowed: false, retryAfterSec: Math.ceil(retryAfterMs / 1000) };
  }

  bucket.timestamps.push(nowMs);
  return { allowed: true, retryAfterSec: 0 };
}

async function checkSingleLimit(
  key: string,
  limit: number,
  windowMs: number,
  nowMs: number,
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  if (redisConfig()) {
    try {
      const windowBucket = Math.floor(nowMs / windowMs);
      const redisKey = `agent:rl:${key}:${windowBucket}`;
      const [countRaw, ttlRaw] = await pipeline([
        ['INCR', redisKey],
        ['PTTL', redisKey],
        ['PEXPIRE', redisKey, windowMs + 1000, 'NX'],
      ]);
      const count = Number(countRaw);
      const ttlMs = Number(ttlRaw);
      if (Number.isFinite(count) && count > limit) {
        const fallbackMs = windowMs - (nowMs % windowMs);
        const retryMs = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : fallbackMs;
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(retryMs / 1000)) };
      }
      if (Number.isFinite(count)) {
        return { allowed: true, retryAfterSec: 0 };
      }
    } catch {
      // Fall back to bounded in-memory limiter if Redis is temporarily unavailable.
    }
  }

  return checkMemoryBucket(key, limit, windowMs, nowMs);
}

export interface AgentRateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
  reason?: 'ip' | 'actor';
}

export async function checkAgentRateLimit(params: {
  ip: string;
  actorKey?: string;
  ipLimit?: number;
  actorLimit?: number;
  windowMs?: number;
  nowMs?: number;
}): Promise<AgentRateLimitResult> {
  const windowMs = params.windowMs ?? DEFAULT_RATE_WINDOW_MS;
  const nowMs = params.nowMs ?? Date.now();
  const ipLimit = params.ipLimit ?? DEFAULT_CHAT_IP_LIMIT;
  const actorLimit = params.actorLimit ?? DEFAULT_CHAT_ACTOR_LIMIT;

  const ipRes = await checkSingleLimit(`ip:${params.ip}`, ipLimit, windowMs, nowMs);
  if (!ipRes.allowed) {
    return { allowed: false, retryAfterSec: ipRes.retryAfterSec, reason: 'ip' };
  }

  if (params.actorKey) {
    const actorRes = await checkSingleLimit(
      `actor:${params.actorKey}`,
      actorLimit,
      windowMs,
      nowMs,
    );
    if (!actorRes.allowed) {
      return { allowed: false, retryAfterSec: actorRes.retryAfterSec, reason: 'actor' };
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}

export async function checkSessionRateLimit(params: {
  ip: string;
  limit?: number;
  windowMs?: number;
  nowMs?: number;
}): Promise<AgentRateLimitResult> {
  const windowMs = params.windowMs ?? DEFAULT_RATE_WINDOW_MS;
  const nowMs = params.nowMs ?? Date.now();
  const limit = params.limit ?? DEFAULT_SESSION_IP_LIMIT;

  // Separate key namespace keeps session browsing independent from the stricter chat IP budget.
  const ipRes = await checkSingleLimit(`session:ip:${params.ip}`, limit, windowMs, nowMs);
  if (!ipRes.allowed) {
    return { allowed: false, retryAfterSec: ipRes.retryAfterSec, reason: 'ip' };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export async function checkPageMutationRateLimit(params: {
  ip: string;
  actorKey?: string;
  ipLimit?: number;
  actorLimit?: number;
  windowMs?: number;
  nowMs?: number;
}): Promise<AgentRateLimitResult> {
  const windowMs = params.windowMs ?? DEFAULT_RATE_WINDOW_MS;
  const nowMs = params.nowMs ?? Date.now();
  const ipLimit = params.ipLimit ?? DEFAULT_PAGE_MUTATION_IP_LIMIT;
  const actorLimit = params.actorLimit ?? DEFAULT_PAGE_MUTATION_ACTOR_LIMIT;

  const ipRes = await checkSingleLimit(`page:mut:ip:${params.ip}`, ipLimit, windowMs, nowMs);
  if (!ipRes.allowed) {
    return { allowed: false, retryAfterSec: ipRes.retryAfterSec, reason: 'ip' };
  }

  if (params.actorKey) {
    const actorRes = await checkSingleLimit(
      `page:mut:actor:${params.actorKey}`,
      actorLimit,
      windowMs,
      nowMs,
    );
    if (!actorRes.allowed) {
      return { allowed: false, retryAfterSec: actorRes.retryAfterSec, reason: 'actor' };
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}

export async function checkPagePublishRateLimit(params: {
  ip: string;
  actorKey?: string;
  ipLimit?: number;
  actorLimit?: number;
  windowMs?: number;
  nowMs?: number;
}): Promise<AgentRateLimitResult> {
  const windowMs = params.windowMs ?? DEFAULT_PAGE_PUBLISH_WINDOW_MS;
  const nowMs = params.nowMs ?? Date.now();
  const ipLimit = params.ipLimit ?? DEFAULT_PAGE_PUBLISH_IP_LIMIT;
  const actorLimit = params.actorLimit ?? DEFAULT_PAGE_PUBLISH_ACTOR_LIMIT;

  const ipRes = await checkSingleLimit(`page:pub:ip:${params.ip}`, ipLimit, windowMs, nowMs);
  if (!ipRes.allowed) {
    return { allowed: false, retryAfterSec: ipRes.retryAfterSec, reason: 'ip' };
  }

  if (params.actorKey) {
    const actorRes = await checkSingleLimit(
      `page:pub:actor:${params.actorKey}`,
      actorLimit,
      windowMs,
      nowMs,
    );
    if (!actorRes.allowed) {
      return { allowed: false, retryAfterSec: actorRes.retryAfterSec, reason: 'actor' };
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}
