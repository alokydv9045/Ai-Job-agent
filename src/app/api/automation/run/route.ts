import { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { ensureMongoHydrated, syncMongoNow } from '@/lib/mongo-store';
import { checkRateLimit } from '@/lib/rate-limit';
import { runFullAutomationCycle } from '@/services/pipeline';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;
  await ensureMongoHydrated();

  const res = await runFullAutomationCycle({ backgroundSend: !process.env.VERCEL });
  await syncMongoNow();
  if ('missingResume' in res && res.missingResume) {
    return fail(400, res.error || 'Upload your PDF resume on Profile Setup before running automation.');
  }
  if ('busy' in res && res.busy) {
    return ok(res, 'Automation cycle already running');
  }
  return ok(res, 'Full daily automation pipeline completed');
}
