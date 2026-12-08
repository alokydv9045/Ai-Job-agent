import { NextRequest } from 'next/server';
import { ok } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { ensureMongoHydrated } from '@/lib/mongo-store';
import { checkRateLimit } from '@/lib/rate-limit';
import { listApplications } from '@/services/pipeline';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;
  await ensureMongoHydrated();

  const sp = req.nextUrl.searchParams;
  const { items, meta } = listApplications({
    status: sp.get('status'),
    kind: sp.get('kind'),
    role: sp.get('role'),
    reply: sp.get('reply'),
    q: sp.get('q'),
    page: sp.get('page'),
    limit: sp.get('limit')
  });
  return ok(items, 'Applications fetched', meta);
}
