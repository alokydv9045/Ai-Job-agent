import type { AiScrapedLead } from './types';

function csvEscape(val: unknown): string {
  const s = String(val ?? '').replace(/\r?\n/g, ' ').trim();
  if (/[",]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export const CSV_HEADERS = [
  'email',
  'company',
  'roleTitle',
  'location',
  'workMode',
  'experienceRequired',
  'aiFitScore',
  'aiCategory',
  'matchedSkills',
  'postUrl',
  'applyLink',
  'aiReason',
  'aiEmailSubject',
  'aiEmailBody',
  'aiDmPitch',
  'capturedAt'
] as const;

export function leadsToCsv(leads: AiScrapedLead[]): string {
  const rows = [CSV_HEADERS.join(',')];
  for (const l of leads) {
    rows.push(
      [
        l.email,
        l.company,
        l.roleTitle,
        l.location,
        l.workMode,
        l.experienceRequired,
        l.aiFitScore,
        l.aiCategory,
        l.matchedSkills.join('; '),
        l.postUrl,
        l.applyLink,
        l.aiReason,
        l.aiEmailSubject,
        l.aiEmailBody,
        l.aiDmPitch,
        l.capturedAt
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return rows.join('\r\n');
}

export function leadsToJson(leads: AiScrapedLead[]): string {
  return JSON.stringify(leads, null, 2);
}
