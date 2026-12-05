import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { fail, parseId } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { getApplicationResumePath } from '@/services/pipeline';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  const { id: rawId } = await ctx.params;
  const id = parseId(rawId);
  if (!id) return fail(400, 'Invalid application id');

  const resolved = getApplicationResumePath(id);
  if (resolved === 'FORBIDDEN') return fail(403, 'Invalid resume path');
  if (!resolved) return fail(404, 'Resume not found');

  const buf = fs.readFileSync(resolved);
  return new Response(buf, {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${path.basename(resolved)}"`
    }
  });
}
