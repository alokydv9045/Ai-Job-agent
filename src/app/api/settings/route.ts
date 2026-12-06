import { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { ensureMongoHydrated, syncMongoNow } from '@/lib/mongo-store';
import { checkRateLimit } from '@/lib/rate-limit';
import { getSettings, updateSettings } from '@/lib/settings';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;
  await ensureMongoHydrated();
  return ok(getSettings());
}

export async function PUT(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;
  await ensureMongoHydrated();
  try {
    const body = await req.json();
    const updated = updateSettings(body);
    await syncMongoNow();
    return ok(updated, 'Automation settings updated');
  } catch (e) {
    return fail(400, (e as Error).message || 'Invalid settings payload');
  }
}
