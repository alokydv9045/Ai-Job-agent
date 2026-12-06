import { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { ensureMongoHydrated, syncMongoNow } from '@/lib/mongo-store';
import { checkRateLimit } from '@/lib/rate-limit';
import { log } from '@/lib/db';
import { getUploadedResume } from '@/services/profile';
import { sendApproved, statusFlags } from '@/services/pipeline';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;
  await ensureMongoHydrated();

  if (!getUploadedResume()) {
    return fail(400, 'Upload your PDF resume on Profile Setup before sending applications.');
  }
  if (statusFlags().sending) {
    return ok({ started: false, busy: true }, 'Send queue already running');
  }
  if (process.env.VERCEL) {
    const result = await sendApproved();
    await syncMongoNow();
    return ok({ started: true, ...result }, `Sent ${result.sent} application(s)`);
  }
  sendApproved().catch(e => log('send_err', (e as Error).message));
  return ok({ started: true }, 'Send queue started');
}
