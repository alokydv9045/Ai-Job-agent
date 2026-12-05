import type { NextRequest } from 'next/server';
import { fail } from './api-response';

interface RateEntry {
  count: number;
  resetAt: number;
}

const g = globalThis as typeof globalThis & { __rateHits?: Map<string, RateEntry> };
const hits = g.__rateHits ?? (g.__rateHits = new Map<string, RateEntry>());

export function checkRateLimit(req: NextRequest, max = 120, windowMs = 60_000) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const key = `${ip}:${max}`;
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || now > entry.resetAt) {
    hits.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  entry.count++;
  if (entry.count > max) {
    return fail(429, 'Too many requests, please try again later');
  }
  return null;
}

export function resetRateLimiter() {
  hits.clear();
}
