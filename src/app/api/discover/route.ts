import { NextRequest } from 'next/server';
import { ok } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { discoverAll } from '@/services/discover';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  return ok(await discoverAll(), 'Job discovery complete');
}
