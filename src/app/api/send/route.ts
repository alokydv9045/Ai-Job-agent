import { NextRequest } from 'next/server';
import { ok } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { log } from '@/lib/db';
import { sendApproved, statusFlags } from '@/services/pipeline';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  if (statusFlags().sending) {
    return ok({ started: false, busy: true }, 'Send queue already running');
  }
  sendApproved().catch(e => log('send_err', (e as Error).message));
  return ok({ started: true }, 'Send queue started');
}
