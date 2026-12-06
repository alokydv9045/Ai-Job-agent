import { NextRequest } from 'next/server';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import { ok, fail } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { ensureMongoHydrated, syncMongoNow } from '@/lib/mongo-store';
import { checkRateLimit } from '@/lib/rate-limit';
import { smartIntakeAndDraft } from '@/services/pipeline';
import { extractResumeText } from '@/services/resume-parser';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

const SmartApplySchema = z.object({
  content: z.string().trim().min(10, 'Paste job details or upload a file containing recruiter email and role context'),
  autoApprove: z.boolean().optional().default(false),
  sendNow: z.boolean().optional().default(false)
});

async function extractTextFromUploadedFile(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  const buf = new Uint8Array(await file.arrayBuffer());
  if (name.endsWith('.pdf') || name.endsWith('.txt') || name.endsWith('.md')) {
    return extractResumeText(buf, file.name);
  }
  if (name.endsWith('.csv')) {
    return Buffer.from(buf).toString('utf8');
  }
  if (name.endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(buf) as unknown as ExcelJS.Buffer);
    const lines: string[] = [];
    for (const ws of wb.worksheets) {
      ws.eachRow(row => {
        const vals = (row.values as ExcelJS.CellValue[])
          .slice(1)
          .map(v => (v === null || v === undefined ? '' : String(v)))
          .filter(Boolean);
        if (vals.length) lines.push(vals.join(' | '));
      });
    }
    return lines.join('\n');
  }
  throw new Error('Unsupported file type. Upload .pdf, .txt, .md, .csv, or .xlsx');
}

export async function POST(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  let content = '';
  let autoApprove = false;
  let sendNow = false;

  const ct = req.headers.get('content-type') || '';
  if (ct.includes('multipart/form-data')) {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return fail(400, 'Invalid multipart form data');
    }
    const textPart = String(form.get('content') || '').trim();
    const file = form.get('file');
    autoApprove = form.get('autoApprove') === 'true';
    sendNow = form.get('sendNow') === 'true';

    let fileText = '';
    if (file instanceof File && file.size > 0) {
      if (file.size > 10 * 1024 * 1024) return fail(400, 'File exceeds 10MB limit');
      try {
        fileText = await extractTextFromUploadedFile(file);
      } catch (err) {
        return fail(400, (err as Error).message || 'Failed to read uploaded file');
      }
    }
    content = [textPart, fileText].filter(Boolean).join('\n\n');
  } else {
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return fail(400, 'Invalid JSON payload');
    }
    const parsed = SmartApplySchema.safeParse(raw);
    if (!parsed.success) {
      return fail(400, parsed.error.issues[0]?.message || 'Invalid input');
    }
    content = parsed.data.content;
    autoApprove = parsed.data.autoApprove;
    sendNow = parsed.data.sendNow;
  }

  if (content.trim().length < 10) {
    return fail(400, 'Provide job details text or upload a file with job details');
  }

  await ensureMongoHydrated();
  const res = await smartIntakeAndDraft({ content, autoApprove, sendNow });
  if ('missingResume' in res && res.missingResume) {
    return fail(400, res.error || 'Upload your PDF resume on Profile Setup before applying.');
  }
  if (res.extracted === 0) {
    return fail(400, 'No valid recruiter email found in the provided content/file');
  }

  const msg = res.sentStarted
    ? `Extracted ${res.extracted} lead(s), drafted ${res.made}, and started sending via Gmail`
    : `Extracted ${res.extracted} lead(s) and drafted ${res.made} application(s)${res.blocked ? ` (${res.blocked} blocked)` : ''}`;

  await syncMongoNow();
  return ok(res, msg, null, 201);
}
