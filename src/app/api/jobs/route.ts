import { NextRequest } from 'next/server';
import { ok } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { listJobs } from '@/services/discover';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const { items, meta } = listJobs({
    status: sp.get('status'),
    source: sp.get('source'),
    q: sp.get('q'),
    page: sp.get('page'),
    limit: sp.get('limit')
  });
  return ok(items, 'Jobs fetched', meta);
}
