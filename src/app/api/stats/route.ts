import { NextRequest } from 'next/server';
import { ok } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { ensureMongoHydrated } from '@/lib/mongo-store';
import { checkRateLimit } from '@/lib/rate-limit';
import { stats } from '@/services/pipeline';
import { connected } from '@/services/gmail';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;
  await ensureMongoHydrated();
  return ok({ ...stats(), gmail: connected() });
}
