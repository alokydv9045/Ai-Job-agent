import crypto from 'crypto';
import type { NextRequest } from 'next/server';
import { fail } from './api-response';

const g = globalThis as typeof globalThis & { __oauthStates?: Set<string> };
const oauthStates = g.__oauthStates ?? (g.__oauthStates = new Set<string>());

function cleanToken(val: string | null | undefined): string {
  return String(val || '')
    .trim()
    .replace(/^['"]|['"]$/g, '');
}

export function tokensMatch(provided: string | null | undefined, expected: string | undefined): boolean {
  const p = cleanToken(provided);
  const e = cleanToken(expected);
  if (!p || !e) return false;
  const a = crypto.createHash('sha256').update(p).digest();
  const b = crypto.createHash('sha256').update(e).digest();
  return crypto.timingSafeEqual(a, b);
}

export function requireAdmin(req: NextRequest) {
  if (!cleanToken(process.env.ADMIN_TOKEN)) {
    return fail(503, 'ADMIN_TOKEN is not configured on the server. Add it in Environment Variables and redeploy.');
  }
  const header = req.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!tokensMatch(token, process.env.ADMIN_TOKEN)) {
    return fail(401, 'Unauthorized');
  }
  return null;
}

export function issueOAuthState(): string {
  const state = crypto.randomBytes(16).toString('hex');
  oauthStates.add(state);
  setTimeout(() => oauthStates.delete(state), 10 * 60 * 1000).unref();
  return state;
}

export function consumeOAuthState(state: string | null): boolean {
  if (!state || !oauthStates.has(state)) return false;
  oauthStates.delete(state);
  return true;
}
