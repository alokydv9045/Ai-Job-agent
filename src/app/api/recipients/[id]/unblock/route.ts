import { NextRequest } from 'next/server';
import { ok, fail, parseId } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { setRecipientStatus } from '@/services/pipeline';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  const { id: rawId } = await ctx.params;
  const id = parseId(rawId);
  if (!id) return fail(400, 'Invalid recipient id');
  if (!setRecipientStatus(id, 'approved')) return fail(404, 'Recipient not found');
  return ok({ id, status: 'approved' }, 'Recipient unblocked');
}
