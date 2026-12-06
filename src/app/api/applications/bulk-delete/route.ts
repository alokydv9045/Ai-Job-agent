import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ok, fail } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { deleteApplicationsBulk } from '@/services/pipeline';

export const dynamic = 'force-dynamic';

const BulkSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1)
});

export async function POST(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, 'Invalid JSON payload');
  }
  const parsed = BulkSchema.safeParse(raw);
  if (!parsed.success) return fail(400, 'Provide a non-empty array of positive integer ids');

  const deleted = deleteApplicationsBulk(parsed.data.ids);
  return ok({ deleted }, `${deleted} application(s) deleted`);
}
