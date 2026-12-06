import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ok, fail, parseId } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { revalidateAndSave, deleteApplication } from '@/services/pipeline';

export const dynamic = 'force-dynamic';

const PatchSchema = z.object({
  subject: z.string().optional(),
  body: z.string().optional()
});

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  const { id: rawId } = await ctx.params;
  const id = parseId(rawId);
  if (!id) return fail(400, 'Invalid application id');

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return fail(400, 'Invalid JSON payload');
  }
  const parsed = PatchSchema.safeParse(rawBody);
  if (!parsed.success) return fail(400, 'subject and body must be strings');

  const res = revalidateAndSave(id, parsed.data.subject, parsed.data.body);
  if (res.error && !res.ok) return fail(404, res.error);
  return ok(res, res.error ? `Saved as ${res.status}: ${res.error}` : 'Draft saved and validated');
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  const { id: rawId } = await ctx.params;
  const id = parseId(rawId);
  if (!id) return fail(400, 'Invalid application id');
  if (!deleteApplication(id)) return fail(404, 'Application not found');
  return ok({ id }, 'Application deleted');
}
