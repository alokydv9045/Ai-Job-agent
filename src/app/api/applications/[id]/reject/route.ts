import { NextRequest } from 'next/server';
import { ok, fail, parseId } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { rejectApplication } from '@/services/pipeline';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  const { id: rawId } = await ctx.params;
  const id = parseId(rawId);
  if (!id) return fail(400, 'Invalid application id');
  if (!rejectApplication(id)) return fail(404, 'Application not found or already finalized');
  return ok({ id, status: 'REJECTED' }, 'Application rejected');
}
