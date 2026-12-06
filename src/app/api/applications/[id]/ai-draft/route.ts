import { NextRequest } from 'next/server';
import { ok, fail, parseId } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { regenerateApplicationWithAI } from '@/services/pipeline';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  const { id: rawId } = await ctx.params;
  const id = parseId(rawId);
  if (!id) return fail(400, 'Invalid application id');

  const res = await regenerateApplicationWithAI(id);
  if (res.error && !res.ok) return fail(404, res.error);
  return ok(
    res,
    res.aiGenerated ? 'Email regenerated with Gemini AI' : 'Generated from template (set GEMINI_API_KEY for AI)'
  );
}
