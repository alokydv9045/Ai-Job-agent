import { NextRequest } from 'next/server';
import { ok } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { approveAllDrafts } from '@/services/pipeline';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  const n = approveAllDrafts();
  return ok({ n }, `${n} draft(s) approved`);
}
