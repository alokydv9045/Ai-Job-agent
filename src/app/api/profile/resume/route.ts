import fs from 'fs';
import { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { ensureMongoHydrated, syncMongoNow } from '@/lib/mongo-store';
import { checkRateLimit } from '@/lib/rate-limit';
import { getUploadedResume, clearUploadedResume } from '@/services/profile';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;
  await ensureMongoHydrated();

  const meta = getUploadedResume();
  if (!meta || !fs.existsSync(meta.path)) {
    return fail(404, 'No uploaded PDF resume found');
  }
  const buf = fs.readFileSync(meta.path);
  return new Response(buf, {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${meta.filename}"`
    }
  });
}

export async function DELETE(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;
  await ensureMongoHydrated();

  clearUploadedResume();
  await syncMongoNow();
  return ok({ uploadedResume: null }, 'Uploaded resume removed; auto-generated PDFs will be used');
}
