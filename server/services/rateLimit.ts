import { storage } from '../db.ts';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetEpochSeconds: number;
  retryAfterSeconds: number;
}

const WINDOW_MS = 60_000;

function isSafeHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function tryUpstashSlidingWindow(
  bucketKey: string,
  limit: number
): Promise<RateLimitResult | null> {
  const baseUrl = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/+$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!baseUrl || !token || !isSafeHttpsUrl(baseUrl)) {
    return null;
  }

  const now = Date.now();
  const currentWindowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS;
  const previousWindowStart = currentWindowStart - WINDOW_MS;
  const currKey = `hb1:rl:${bucketKey}:${currentWindowStart}`;
  const prevKey = `hb1:rl:${bucketKey}:${previousWindowStart}`;
  const elapsedMs = now - currentWindowStart;
  const weight = Math.max(0, (WINDOW_MS - elapsedMs) / WINDOW_MS);
  const resetEpochSeconds = Math.ceil((currentWindowStart + WINDOW_MS) / 1000);
  const retryAfterSeconds = Math.max(1, Math.ceil((WINDOW_MS - elapsedMs) / 1000));

  try {
    const response = await fetch(`${baseUrl}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([
        ['GET', prevKey],
        ['INCR', currKey],
        ['PEXPIRE', currKey, WINDOW_MS * 2 + 5000],
      ]),
      signal: AbortSignal.timeout(1500),
    });

    if (!response.ok) return null;
    const results = (await response.json()) as Array<{ result?: unknown; error?: string }>;
    if (!Array.isArray(results) || results.length < 2) return null;

    const prevCount = Math.max(0, Number(results[0]?.result || 0));
    const currCountAfterIncr = Math.max(1, Number(results[1]?.result || 1));
    const estimatedBefore = prevCount * weight + (currCountAfterIncr - 1);

    if (estimatedBefore >= limit) {
      // Roll back the optimistic increment so blocked callers don't inflate count endlessly
      void fetch(`${baseUrl}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([['DECR', currKey]]),
        signal: AbortSignal.timeout(1000),
      }).catch(() => {});

      return {
        allowed: false,
        limit,
        remaining: 0,
        resetEpochSeconds,
        retryAfterSeconds,
      };
    }

    const estimatedAfter = prevCount * weight + currCountAfterIncr;
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, Math.floor(limit - estimatedAfter)),
      resetEpochSeconds,
      retryAfterSeconds: 0,
    };
  } catch {
    return null;
  }
}

export const rateLimitService = {
  async consume(
    bucketName: string,
    subjectKey: string,
    limitPerMinute: number
  ): Promise<RateLimitResult> {
    const safeLimit = Math.max(1, Math.min(1000, Math.round(limitPerMinute || 30)));
    const bucketKey = `${bucketName}:${subjectKey}`.slice(0, 200);

    const redisResult = await tryUpstashSlidingWindow(bucketKey, safeLimit);
    if (redisResult) {
      return redisResult;
    }

    return storage.consumeRateLimitBucket(bucketKey, safeLimit, WINDOW_MS);
  },
};
