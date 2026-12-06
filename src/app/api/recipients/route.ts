import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ok, fail } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { listRecipients, importRecipients, clearAllRecipients } from '@/services/pipeline';

export const dynamic = 'force-dynamic';

const ImportSchema = z.object({
  text: z.string().trim().min(1, 'Request body must include non-empty text')
});

export async function GET(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const { items, meta } = listRecipients({
    status: sp.get('status'),
    auto: sp.get('auto'),
    hideApplied: sp.get('hideApplied'),
    q: sp.get('q'),
    page: sp.get('page'),
    limit: sp.get('limit')
  });
  return ok(items, 'Recipients fetched', meta);
}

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
  const parsed = ImportSchema.safeParse(raw);
  if (!parsed.success) return fail(400, parsed.error.issues[0]?.message || 'Invalid input');

  const added = importRecipients(parsed.data.text);
  return ok({ added }, `${added} recipient(s) added`, null, 201);
}

export async function DELETE(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  const deleted = clearAllRecipients();
  return ok({ deleted }, `${deleted} recipient(s) deleted`);
}
