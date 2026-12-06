import ExcelJS from 'exceljs';
import type { RecipientImportRow } from './pipeline';

function cellText(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if ('text' in val && typeof val.text === 'string') return val.text;
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map(r => r.text).join('');
    }
    if ('result' in val && val.result !== undefined) return String(val.result);
  }
  return String(val);
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function mapRowArray(headers: string[], values: string[]): RecipientImportRow | null {
  const findIdx = (patterns: RegExp[]) => headers.findIndex(h => patterns.some(p => p.test(h)));
  const emailIdx = findIdx([/e-?mail/i, /contact/i]);
  const companyIdx = findIdx([/company/i, /org/i, /firm/i]);
  const roleIdx = findIdx([/role/i, /title/i, /position/i, /job/i]);
  const jdIdx = findIdx([/jd/i, /desc/i, /requirement/i]);
  const autoIdx = findIdx([/auto/i]);

  const email = (emailIdx >= 0 ? values[emailIdx] : values[0]) || '';
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return null;

  const company = companyIdx >= 0 ? values[companyIdx] : values[1] || '';
  const role = roleIdx >= 0 ? values[roleIdx] : values[2] || 'Full Stack Developer';
  const jd = jdIdx >= 0 ? values[jdIdx] : '';
  const autoRaw = autoIdx >= 0 ? values[autoIdx] : values[3] || '';
  const auto = /^(1|true|yes)$/i.test(autoRaw.trim());

  return { email: email.trim(), company, role, jd, auto };
}

export async function parseRecipientsFile(
  buffer: Uint8Array,
  filename: string
): Promise<{ rows: RecipientImportRow[]; totalRows: number; skipped: number }> {
  const lower = filename.toLowerCase();
  const matrix: string[][] = [];

  if (lower.endsWith('.csv')) {
    const text = Buffer.from(buffer).toString('utf8');
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      matrix.push(parseCsvLine(line));
    }
  } else {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(buffer) as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0];
    if (!ws) return { rows: [], totalRows: 0, skipped: 0 };
    ws.eachRow(row => {
      const vals = (row.values as ExcelJS.CellValue[]).slice(1).map(cellText);
      if (vals.some(v => v.trim() !== '')) matrix.push(vals);
    });
  }

  if (!matrix.length) return { rows: [], totalRows: 0, skipped: 0 };

  const firstRow = matrix[0].map(h => h.toLowerCase().trim());
  const hasHeader = firstRow.some(h => /email|company|role|position|title/.test(h));
  const headers = hasHeader ? firstRow : ['email', 'company', 'role', 'auto'];
  const dataRows = hasHeader ? matrix.slice(1) : matrix;

  const rows: RecipientImportRow[] = [];
  let skipped = 0;
  for (const vals of dataRows) {
    const mapped = mapRowArray(headers, vals);
    if (mapped) rows.push(mapped);
    else skipped++;
  }
  return { rows, totalRows: dataRows.length, skipped };
}
