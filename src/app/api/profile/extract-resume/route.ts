import { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { ensureMongoHydrated, syncMongoNow } from '@/lib/mongo-store';
import { checkRateLimit } from '@/lib/rate-limit';
import { extractResumeText } from '@/services/resume-parser';
import { extractProfileFromText } from '@/services/ai';
import { saveUploadedResume, type UploadedResumeMeta } from '@/services/profile';
import { attachUploadedResumeToUnsent } from '@/services/pipeline';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return fail(400, 'Expected multipart/form-data with a resume file');
  }

  const file = formData.get('file');
  if (!(file instanceof File)) {
    return fail(400, 'Missing file field');
  }
  if (file.size > 10 * 1024 * 1024) {
    return fail(400, 'Resume exceeds 10MB limit');
  }

  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    const text = await extractResumeText(buf, file.name);
    if (!text.trim()) {
      return fail(400, 'Could not extract readable text from resume');
    }

    let uploadedResume: UploadedResumeMeta | null = null;
    let attachedToPending = 0;
    if (file.name.toLowerCase().endsWith('.pdf')) {
      await ensureMongoHydrated();
      uploadedResume = saveUploadedResume(buf, file.name);
      attachedToPending = attachUploadedResumeToUnsent(uploadedResume.path);
      await syncMongoNow();
    }

    const extracted = await extractProfileFromText(text);
    return ok(
      { extracted, textLength: text.length, uploadedResume, attachedToPending },
      uploadedResume
        ? `Resume saved (${uploadedResume.filename}) and set as attachment for all applications`
        : extracted.usedAI
          ? 'Resume extracted using Gemini AI'
          : 'Resume extracted using built-in parser'
    );
  } catch (err) {
    return fail(400, (err as Error).message || 'Failed to parse resume');
  }
}
