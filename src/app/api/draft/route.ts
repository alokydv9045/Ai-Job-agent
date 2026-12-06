import { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { ensureMongoHydrated, syncMongoNow } from '@/lib/mongo-store';
import { checkRateLimit } from '@/lib/rate-limit';
import { draftAll } from '@/services/pipeline';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;
  await ensureMongoHydrated();

  const res = await draftAll();
  await syncMongoNow();
  if ('missingResume' in res && res.missingResume) {
    return fail(400, res.error || 'Upload your PDF resume first');
  }
  return ok(res, 'Drafting complete');
}
