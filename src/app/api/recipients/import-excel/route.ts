import { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/api-response';
import { requireAdmin } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { parseRecipientsFile } from '@/services/excel';
import { importRecipientRows } from '@/services/pipeline';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const limited = checkRateLimit(req);
  if (limited) return limited;
  const denied = requireAdmin(req);
  if (denied) return denied;

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return fail(400, 'Expected multipart/form-data with a file');
  }

  const file = formData.get('file');
  if (!(file instanceof File)) {
    return fail(400, 'Missing file field');
  }
  if (file.size > 5 * 1024 * 1024) {
    return fail(400, 'File exceeds 5MB limit');
  }
  if (!/\.(xlsx|csv)$/i.test(file.name)) {
    return fail(400, 'Only .xlsx and .csv files are supported');
  }

  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    const { rows, totalRows, skipped } = await parseRecipientsFile(buf, file.name);
    if (!rows.length) {
      return fail(400, 'No valid recipient rows found in file');
    }
    const added = importRecipientRows(rows);
    return ok(
      { added, parsed: rows.length, totalRows, skipped },
      `Imported ${added} recipient(s) from ${file.name} (${skipped} skipped)`,
      null,
      201
    );
  } catch (err) {
    return fail(400, (err as Error).message || 'Failed to parse spreadsheet');
  }
}
