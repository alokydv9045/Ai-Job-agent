import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ok, fail } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { extractProfileFromText } from '@/services/ai';

export const dynamic = 'force-dynamic';

const ExtractTextSchema = z.object({
  content: z.string().trim().min(15, 'Paste at least a few lines of your bio, resume, or experience')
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
  const parsed = ExtractTextSchema.safeParse(raw);
  if (!parsed.success) {
    return fail(400, parsed.error.issues[0]?.message || 'Invalid content');
  }

  const extracted = await extractProfileFromText(parsed.data.content);
  return ok(
    { extracted, textLength: parsed.data.content.length },
    extracted.usedAI
      ? 'Profile details extracted with Gemini AI'
      : 'Profile details extracted using built-in parser'
  );
}
