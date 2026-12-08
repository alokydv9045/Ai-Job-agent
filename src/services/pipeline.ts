import fs from 'fs';
import path from 'path';
import { db, log, withTx, paginate, RESUMES_DIR } from '../lib/db';
import { bus } from '../lib/events';
import { getSettings } from '../lib/settings';
import { profile, pickRole, profileWarnings, getUploadedResume } from './profile';
import {
  summaryFor,
  composeTemplateEmail,
  generateEmailWithAI,
  extractJobLeadsFromContent,
  classifyReply,
  computeSkillMatch
} from './ai';
import { buildResume } from './resume';
import { validate } from './guard';
import { sendMail, fetchLatestReply, connected } from './gmail';
import { discoverAll } from './discover';

export interface RecipientRow {
  id: number;
  email: string;
  company: string;
  role: string;
  jd: string;
  status: string;
  auto: number;
}

export interface ApplicationRow {
  id: number;
  recipient_id: number;
  kind: string;
  role_type: string;
  subject: string;
  body: string;
  resume_path: string;
  status: string;
  error: string | null;
  gmail_id: string | null;
  thread_id: string | null;
  created_at: string;
  sent_at: string | null;
  replied: number;
  reply_category: string | null;
  reply_snippet: string | null;
  matched_skills: string | null;
  fit_score: number | null;
}

const LIMIT = () => getSettings().dailyLimit;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const slug = (s: string) => (s || 'file').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');

const PUBLIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'icloud.com',
  'proton.me',
  'protonmail.com',
  'aol.com',
  'zoho.com',
  'yandex.com',
  'gmx.com',
  'mail.com'
]);

export function extractCorporateDomain(email: string): string | null {
  const parts = String(email || '').trim().toLowerCase().split('@');
  if (parts.length !== 2) return null;
  const domain = parts[1];
  if (!domain || PUBLIC_EMAIL_DOMAINS.has(domain)) return null;
  return domain;
}

export function isDomainOnCooldown(email: string, excludeRecipientId?: number): string | null {
  const cooldownDays = getSettings().domainCooldownDays;
  if (cooldownDays <= 0) return null;
  const domain = extractCorporateDomain(email);
  if (!domain) return null;
  const row = db
    .prepare(
      `SELECT r.email
       FROM applications a
       JOIN recipients r ON r.id = a.recipient_id
       WHERE lower(r.email) LIKE ?
         AND (? IS NULL OR r.id != ?)
         AND a.kind = 'apply'
         AND a.status NOT IN ('REJECTED', 'FAILED')
         AND a.created_at > datetime('now', '-' || ? || ' days')
       LIMIT 1`
    )
    .get(`%@${domain}`, excludeRecipientId ?? null, excludeRecipientId ?? null, cooldownDays) as
    | { email: string }
    | undefined;
  return row ? `${domain} (recently contacted via ${row.email})` : null;
}

let drafting = false;
let sending = false;
let automating = false;
let currentSending: {
  id: number;
  email: string;
  company: string;
  subject: string;
  index: number;
  total: number;
} | null = null;

export const statusFlags = () => ({ drafting, sending, automating, currentSending });

export function getSendQueue() {
  const pending = db
    .prepare(
      "SELECT a.id, a.subject, a.kind, r.email, r.company FROM applications a JOIN recipients r ON r.id=a.recipient_id WHERE a.status='APPROVED' ORDER BY a.id"
    )
    .all() as Array<{ id: number; subject: string; kind: string; email: string; company: string }>;
  return {
    sending,
    current: currentSending,
    pending,
    sentToday: sentToday(),
    limit: LIMIT()
  };
}

export interface RecipientImportRow {
  email: string;
  company?: string;
  role?: string;
  jd?: string;
  auto?: boolean | number;
}

export function importRecipientRows(rows: RecipientImportRow[]): number {
  const ins = db.prepare(
    `INSERT INTO recipients(email,company,role,jd,auto) VALUES(?,?,?,?,?)
     ON CONFLICT(email) DO UPDATE SET
       company = CASE WHEN excluded.company <> '' THEN excluded.company ELSE recipients.company END,
       role = CASE WHEN excluded.role <> '' THEN excluded.role ELSE recipients.role END,
       jd = CASE WHEN excluded.jd <> '' THEN excluded.jd ELSE recipients.jd END`
  );
  const n = withTx(() => {
    let added = 0;
    for (const row of rows.slice(0, 1000)) {
      const e = String(row.email || '').trim().toLowerCase();
      if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) continue;
      const res = ins.run(
        e,
        String(row.company || '').trim().slice(0, 120),
        String(row.role || 'Full Stack Developer').trim().slice(0, 120),
        String(row.jd || '').trim().slice(0, 3000),
        row.auto === true || row.auto === 1 ? 1 : 0
      );
      added += Number(res.changes);
    }
    return added;
  });
  log('import', n);
  if (n > 0) bus.emitEvent('recipient:updated', { added: n });
  return n;
}

export function importRecipients(text: string): number {
  const rows: RecipientImportRow[] = [];
  for (const l of String(text || '').split('\n').slice(0, 500)) {
    const [e, c, r, a] = l.split(',').map(x => x?.trim());
    if (e) rows.push({ email: e, company: c, role: r, auto: a === '1' });
  }
  return importRecipientRows(rows);
}

export const sentToday = (): number => {
  const row = db
    .prepare(
      "SELECT COUNT(*) c FROM applications WHERE status='SENT' AND date(datetime(sent_at, '+5 hours', '+30 minutes'))=date('now','+5 hours','+30 minutes')"
    )
    .get() as { c: number };
  return Number(row.c);
};

export function composeEmail(rec: { company?: string; role: string }, roleKey: string, summary: string) {
  return composeTemplateEmail(rec, roleKey, summary);
}

async function draftForRecipient(
  rec: RecipientRow,
  {
    forceApprove = false,
    uploaded
  }: {
    forceApprove?: boolean;
    uploaded: NonNullable<ReturnType<typeof getUploadedResume>>;
  }
) {
  const roleKey = pickRole(rec.role);
  const summary = await summaryFor(roleKey, rec.jd);
  const file = uploaded.path;
  const { subject, body, aiGenerated } = await generateEmailWithAI({ rec, roleKey, summary });
  const problems = validate({ recipient: rec, subject, body, resumePath: file });
  const domainBlock = isDomainOnCooldown(rec.email, rec.id);
  if (domainBlock) {
    problems.push(`Company domain cooldown active for ${domainBlock}`);
  }
  const { matchedSkills, fitScore } = computeSkillMatch(rec.role, rec.jd);
  const shouldAutoApprove = forceApprove || (getSettings().mode === 'auto' && Boolean(rec.auto));
  const status = problems.length ? 'BLOCKED' : shouldAutoApprove ? 'APPROVED' : 'DRAFT';
  const info = db
    .prepare(
      'INSERT INTO applications(recipient_id,role_type,subject,body,resume_path,status,error,matched_skills,fit_score) VALUES(?,?,?,?,?,?,?,?,?)'
    )
    .run(
      rec.id,
      roleKey,
      subject,
      body,
      file,
      status,
      problems.join('; ') || null,
      JSON.stringify(matchedSkills),
      fitScore
    );
  log('draft', `${rec.email} ${status} ${problems.join('; ')}`);
  return {
    id: Number(info.lastInsertRowid),
    email: rec.email,
    company: rec.company,
    role: rec.role,
    subject,
    status,
    aiGenerated,
    matchedSkills,
    fitScore,
    error: problems.join('; ') || null
  };
}

export async function draftAll() {
  const uploaded = getUploadedResume();
  if (!uploaded) {
    return {
      made: 0,
      blocked: 0,
      missingResume: true,
      error: 'Upload your PDF resume on Profile Setup before drafting applications.'
    };
  }
  if (drafting) return { made: 0, blocked: 0, busy: true };
  drafting = true;
  bus.emitEvent('draft:started', {});
  try {
    const createdToday = (
      db
        .prepare("SELECT COUNT(*) c FROM applications WHERE kind='apply' AND date(created_at)=date('now','localtime')")
        .get() as { c: number }
    ).c;
    const lim = LIMIT();
    const room = lim > 0 ? Math.max(lim - Number(createdToday), 0) : 1000;
    const recs = db
      .prepare(
        `SELECT * FROM recipients WHERE status='approved' AND NOT EXISTS (
          SELECT 1 FROM applications a
          WHERE a.recipient_id=recipients.id AND a.kind='apply'
            AND a.status NOT IN ('REJECTED','FAILED')
            AND a.created_at > datetime('now','-30 days')
        ) LIMIT ?`
      )
      .all(room) as unknown as RecipientRow[];

    let made = 0;
    let blocked = 0;

    for (const rec of recs) {
      const res = await draftForRecipient(rec, { uploaded });
      res.status === 'BLOCKED' ? blocked++ : made++;
      bus.emitEvent('draft:progress', { email: rec.email, status: res.status, made, blocked });
    }
    const result = { made, blocked };
    bus.emitEvent('draft:done', result);
    return result;
  } finally {
    drafting = false;
  }
}

export async function smartIntakeAndDraft({
  content,
  autoApprove = false,
  sendNow = false
}: {
  content: string;
  autoApprove?: boolean;
  sendNow?: boolean;
}) {
  const uploaded = getUploadedResume();
  if (!uploaded) {
    return {
      extracted: 0,
      imported: 0,
      made: 0,
      blocked: 0,
      sentStarted: false,
      missingResume: true,
      error: 'Upload your PDF resume on Profile Setup before applying.',
      items: []
    };
  }

  const leads = await extractJobLeadsFromContent(content);
  if (!leads.length) {
    return { extracted: 0, imported: 0, made: 0, blocked: 0, sentStarted: false, items: [] };
  }

  const imported = importRecipientRows(
    leads.map(l => ({
      email: l.email,
      company: l.company,
      role: l.role,
      jd: l.jd,
      auto: autoApprove || sendNow
    }))
  );

  const items: Array<{
    id: number;
    email: string;
    company: string;
    role: string;
    subject: string;
    status: string;
    aiGenerated: boolean;
    error: string | null;
  }> = [];
  let made = 0;
  let blocked = 0;

  for (const lead of leads) {
    const rec = db.prepare('SELECT * FROM recipients WHERE email=?').get(lead.email) as RecipientRow | undefined;
    if (!rec || rec.status !== 'approved') continue;
    const existing = db
      .prepare(
        "SELECT id FROM applications WHERE recipient_id=? AND kind='apply' AND status NOT IN ('REJECTED','FAILED') AND created_at > datetime('now','-30 days')"
      )
      .get(rec.id);
    if (existing) continue;

    const drafted = await draftForRecipient(rec, {
      forceApprove: autoApprove || sendNow,
      uploaded
    });
    drafted.status === 'BLOCKED' ? blocked++ : made++;
    items.push(drafted);
    bus.emitEvent('draft:progress', { email: rec.email, status: drafted.status, made, blocked });
  }

  let sentStarted = false;
  if (sendNow && items.some(i => i.status === 'APPROVED') && connected() && !sending) {
    sentStarted = true;
    sendApproved().catch(e => log('send_err', (e as Error).message));
  }

  bus.emitEvent('ai:intake', {
    extracted: leads.length,
    imported,
    made,
    blocked,
    sentStarted,
    usedAI: leads.some(l => l.usedAI)
  });

  return { extracted: leads.length, imported, made, blocked, sentStarted, items };
}

export async function sendApproved() {
  const uploaded = getUploadedResume();
  if (!uploaded) {
    return { sent: 0, failed: 0, missingResume: true, error: 'Upload your PDF resume before sending.' };
  }
  if (sending) return { sent: 0, failed: 0, busy: true };
  sending = true;
  bus.emitEvent('send:started', {});
  try {
    const rows = db
      .prepare(
        "SELECT a.*, r.email, r.company, r.status rstatus FROM applications a JOIN recipients r ON r.id=a.recipient_id WHERE a.status='APPROVED' ORDER BY a.id"
      )
      .all() as unknown as Array<ApplicationRow & { email: string; company: string; rstatus: string }>;
    let sent = 0;
    let failed = 0;
    const defaultAttachName = `${slug(profile.name)}_Resume.pdf`;

    for (let i = 0; i < rows.length; i++) {
      const lim = LIMIT();
      if (lim > 0 && sentToday() >= lim) break;
      const a = rows[i];
      const rec = db.prepare('SELECT * FROM recipients WHERE id=?').get(a.recipient_id) as RecipientRow | undefined;
      const problems = validate({ recipient: rec, subject: a.subject, body: a.body, resumePath: a.resume_path });
      if (problems.length || !rec) {
        db.prepare("UPDATE applications SET status='BLOCKED',error=? WHERE id=?").run(problems.join('; '), a.id);
        continue;
      }
      currentSending = {
        id: a.id,
        email: rec.email,
        company: a.company || '',
        subject: a.subject,
        index: i + 1,
        total: rows.length
      };
      bus.emitEvent('send:sending', currentSending);
      try {
        const attachName =
          uploaded && path.resolve(a.resume_path) === path.resolve(uploaded.path)
            ? uploaded.filename
            : defaultAttachName;
        const res = await sendMail({
          to: rec.email,
          subject: a.subject,
          text: a.body,
          attachPath: a.resume_path,
          attachName,
          threadId: a.kind === 'followup' ? a.thread_id : undefined
        });
        db.prepare(
          "UPDATE applications SET status='SENT',gmail_id=?,thread_id=?,sent_at=datetime('now','localtime'),error=NULL WHERE id=?"
        ).run(res.id, res.threadId || null, a.id);
        db.prepare("UPDATE jobs SET status='applied' WHERE lower(email)=lower(?) AND status='queued'").run(rec.email);
        sent++;
        log('sent', rec.email);
        bus.emitEvent('send:progress', {
          id: a.id,
          email: rec.email,
          status: 'SENT',
          sent,
          failed,
          total: rows.length
        });
      } catch (e) {
        db.prepare("UPDATE applications SET status='FAILED',error=? WHERE id=?").run(
          String((e as Error).message).slice(0, 300),
          a.id
        );
        failed++;
        log('fail', `${rec.email} ${(e as Error).message}`);
        bus.emitEvent('send:progress', {
          id: a.id,
          email: rec.email,
          status: 'FAILED',
          sent,
          failed,
          total: rows.length
        });
      }
      if (i < rows.length - 1 && (LIMIT() === 0 || sentToday() < LIMIT())) {
        const baseSec = getSettings().sendDelaySec;
        const delayMs = process.env.NODE_ENV === 'test' || baseSec === 0 ? 0 : baseSec * 1000 * (1 + Math.random() * 0.4);
        if (delayMs > 0) await sleep(delayMs);
      }
    }
    const result = { sent, failed };
    bus.emitEvent('send:done', result);
    return result;
  } finally {
    currentSending = null;
    sending = false;
  }
}

export async function checkReplies(): Promise<number> {
  if (!connected()) return 0;
  let n = 0;
  const rows = db
    .prepare(
      "SELECT * FROM applications WHERE status='SENT' AND replied=0 AND gmail_id IS NOT NULL AND sent_at > datetime('now','-30 days')"
    )
    .all() as unknown as ApplicationRow[];
  for (const a of rows) {
    if (!a.gmail_id) continue;
    try {
      const replyInfo = await fetchLatestReply(a.gmail_id);
      if (replyInfo.replied) {
        const cls = await classifyReply({
          from: replyInfo.from,
          subject: replyInfo.subject,
          snippet: replyInfo.snippet
        });
        withTx(() => {
          db.prepare('UPDATE applications SET replied=1, reply_category=?, reply_snippet=? WHERE id=?').run(
            cls.category,
            cls.summary,
            a.id
          );
          db.prepare("UPDATE recipients SET status='blocked' WHERE id=?").run(a.recipient_id);
          log('reply', `[${cls.category}] Recipient ${a.recipient_id}: ${cls.summary.slice(0, 120)}`);
        });
        bus.emitEvent('reply:detected', {
          applicationId: a.id,
          recipientId: a.recipient_id,
          category: cls.category,
          snippet: cls.summary
        });
        if (cls.category === 'INTERVIEW' || cls.category === 'ASSESSMENT') {
          bus.emitEvent('reply:interview', {
            applicationId: a.id,
            recipientId: a.recipient_id,
            category: cls.category,
            from: replyInfo.from || '',
            subject: replyInfo.subject || a.subject,
            snippet: cls.summary
          });
          if (process.env.REPORT_TO && !/you@gmail\.com/i.test(process.env.REPORT_TO)) {
            await sendMail({
              to: process.env.REPORT_TO,
              subject: `[${cls.category} ALERT] Reply from ${replyInfo.from || 'Recruiter'}`,
              text: `Good news! Your AI Job Agent detected a ${cls.category} reply.\n\nFrom: ${replyInfo.from || 'Unknown'}\nOriginal Subject: ${a.subject}\nReply Subject: ${replyInfo.subject || ''}\n\nSummary:\n${cls.summary}\n\nSnippet:\n${replyInfo.snippet || ''}`
            }).catch(err => log('alert_err', (err as Error).message));
          }
        }
        n++;
      }
    } catch (e) {
      log('reply_err', (e as Error).message);
    }
  }
  return n;
}

export function draftFollowups(): number {
  const settings = getSettings();
  const days1 = settings.followupDays;
  const days2 = Math.max(days1 + 1, settings.followup2Days);

  const stage1Rows = db
    .prepare(
      `SELECT a.*, r.email, r.company, r.role, r.status rs, r.auto
       FROM applications a
       JOIN recipients r ON r.id=a.recipient_id
       WHERE a.kind='apply' AND a.status='SENT' AND a.replied=0
         AND a.sent_at < datetime('now','localtime','-' || ? || ' days')
         AND NOT EXISTS (SELECT 1 FROM applications f WHERE f.recipient_id=a.recipient_id AND f.kind='followup')`
    )
    .all(days1) as unknown as Array<
    ApplicationRow & { email: string; company: string; role: string; rs: string; auto: number }
  >;

  const stage2Rows = db
    .prepare(
      `SELECT a.*, r.email, r.company, r.role, r.status rs, r.auto
       FROM applications a
       JOIN recipients r ON r.id=a.recipient_id
       WHERE a.kind='apply' AND a.status='SENT' AND a.replied=0
         AND a.sent_at < datetime('now','localtime','-' || ? || ' days')
         AND (SELECT COUNT(*) FROM applications f WHERE f.recipient_id=a.recipient_id AND f.kind='followup') = 1
         AND NOT EXISTS (
           SELECT 1 FROM applications f2
           WHERE f2.recipient_id=a.recipient_id AND f2.kind='followup'
             AND (f2.replied=1 OR f2.status IN ('DRAFT','APPROVED'))
         )`
    )
    .all(days2) as unknown as Array<
    ApplicationRow & { email: string; company: string; role: string; rs: string; auto: number }
  >;

  const count = withTx(() => {
    let n = 0;
    const insertFollowup = (
      a: ApplicationRow & { email: string; company: string; role: string; rs: string; auto: number },
      stage: 1 | 2
    ) => {
      if (a.rs !== 'approved') return;
      const subject = stage === 1 ? `Follow-up: ${a.subject}` : `Final check-in: ${a.subject}`;
      const body =
        stage === 1
          ? `Dear Hiring Team${a.company ? ' at ' + a.company : ''},\n\nI am following up on my application for the ${a.role} position sent last week. I remain very interested and would be glad to share any further details. My resume is attached again for convenience.\n\nBest regards,\n${profile.name}\n${profile.title}\nLinkedIn: ${profile.linkedin}`
          : `Dear Hiring Team${a.company ? ' at ' + a.company : ''},\n\nI wanted to share one final check-in regarding the ${a.role} opening${a.company ? ' at ' + a.company : ''}. I am still enthusiastic about contributing to your team and have attached my resume below. If the role has been filled, no reply is needed.\n\nBest regards,\n${profile.name}\n${profile.title}\nLinkedIn: ${profile.linkedin}`;
      const rec = { email: a.email, status: a.rs };
      const problems = validate({ recipient: rec, subject, body, resumePath: a.resume_path });
      const status = problems.length ? 'BLOCKED' : settings.mode === 'auto' && a.auto ? 'APPROVED' : 'DRAFT';
      db.prepare(
        'INSERT INTO applications(recipient_id,kind,role_type,subject,body,resume_path,thread_id,status,error) VALUES(?,?,?,?,?,?,?,?,?)'
      ).run(
        a.recipient_id,
        'followup',
        a.role_type,
        subject,
        body,
        a.resume_path,
        a.thread_id || null,
        status,
        problems.join('; ') || null
      );
      n++;
    };

    for (const a of stage1Rows) insertFollowup(a, 1);
    for (const a of stage2Rows) insertFollowup(a, 2);
    return n;
  });
  if (count > 0) bus.emitEvent('followup:drafted', { count });
  return count;
}

export async function regenerateApplicationWithAI(id: number) {
  const row = db
    .prepare(
      "SELECT a.*, r.email, r.company, r.role, r.jd, r.status rstatus FROM applications a JOIN recipients r ON r.id=a.recipient_id WHERE a.id=? AND a.status IN ('DRAFT','BLOCKED')"
    )
    .get(id) as
    | (ApplicationRow & { email: string; company: string; role: string; jd: string; rstatus: string })
    | undefined;
  if (!row) return { error: 'Application not found or not editable' };

  const roleKey = pickRole(row.role);
  const summary = await summaryFor(roleKey, row.jd);
  const { subject, body, aiGenerated } = await generateEmailWithAI({
    rec: { company: row.company, role: row.role, jd: row.jd },
    roleKey,
    summary
  });
  const problems = validate({
    recipient: { email: row.email, status: row.rstatus },
    subject,
    body,
    resumePath: row.resume_path
  });
  const { matchedSkills, fitScore } = computeSkillMatch(row.role, row.jd);
  const nextStatus = problems.length ? 'BLOCKED' : 'DRAFT';
  db.prepare('UPDATE applications SET subject=?, body=?, status=?, error=?, matched_skills=?, fit_score=? WHERE id=?').run(
    subject,
    body,
    nextStatus,
    problems.join('; ') || null,
    JSON.stringify(matchedSkills),
    fitScore,
    id
  );
  bus.emitEvent('application:updated', { id, status: nextStatus, aiGenerated });
  return { ok: 1, status: nextStatus, aiGenerated, error: problems.join('; ') || null };
}

export function revalidateAndSave(id: number, subject?: string, body?: string) {
  const row = db
    .prepare(
      "SELECT a.*, r.email, r.status rstatus FROM applications a JOIN recipients r ON r.id=a.recipient_id WHERE a.id=? AND a.status IN ('DRAFT','BLOCKED','APPROVED')"
    )
    .get(id) as (ApplicationRow & { email: string; rstatus: string }) | undefined;
  if (!row) return { error: 'Application not found or not editable' };
  const nextSubject = subject !== undefined ? String(subject).slice(0, 300) : row.subject;
  const nextBody = body !== undefined ? String(body).slice(0, 10000) : row.body;
  const problems = validate({
    recipient: { email: row.email, status: row.rstatus },
    subject: nextSubject,
    body: nextBody,
    resumePath: row.resume_path
  });
  const nextStatus = problems.length ? 'BLOCKED' : 'DRAFT';
  db.prepare('UPDATE applications SET subject=?, body=?, status=?, error=? WHERE id=?').run(
    nextSubject,
    nextBody,
    nextStatus,
    problems.join('; ') || null,
    id
  );
  bus.emitEvent('application:updated', { id, status: nextStatus });
  return { ok: 1, status: nextStatus, error: problems.join('; ') || null };
}

export function listApplications({
  status = '',
  kind = '',
  role = '',
  reply = '',
  q = '',
  page = 1,
  limit = 20
}: {
  status?: string | null;
  kind?: string | null;
  role?: string | null;
  reply?: string | null;
  q?: string | null;
  page?: string | number | null;
  limit?: string | number | null;
} = {}) {
  const clauses: string[] = [];
  const params: Array<string | number | null> = [];
  if (status === 'PENDING') {
    clauses.push("a.status IN ('DRAFT','APPROVED','BLOCKED','FAILED')");
  } else if (status && status !== 'ALL') {
    clauses.push('a.status = ?');
    params.push(status);
  }
  if (kind && kind !== 'ALL') {
    clauses.push('a.kind = ?');
    params.push(kind);
  }
  if (role && role !== 'ALL') {
    clauses.push('a.role_type = ?');
    params.push(role);
  }
  if (reply === 'replied') {
    clauses.push('a.replied = 1');
  } else if (reply === 'unreplied') {
    clauses.push("a.status = 'SENT' AND a.replied = 0");
  } else if (reply && reply !== 'ALL') {
    clauses.push('a.reply_category = ?');
    params.push(reply);
  }
  if (q && q.trim()) {
    const like = `%${q.trim()}%`;
    clauses.push('(r.email LIKE ? OR r.company LIKE ? OR a.subject LIKE ?)');
    params.push(like, like, like);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const { items, meta } = paginate<
    Omit<ApplicationRow, 'gmail_id' | 'thread_id' | 'created_at'> & { email: string; company: string; role: string }
  >(
    `SELECT COUNT(*) c FROM applications a JOIN recipients r ON r.id=a.recipient_id ${where}`,
    `SELECT a.id, a.recipient_id, a.kind, a.role_type, a.status, a.subject, a.body, a.resume_path,
            a.error, a.sent_at, a.replied, a.reply_category, a.reply_snippet, a.matched_skills, a.fit_score,
            r.email, r.company, r.role
     FROM applications a
     JOIN recipients r ON r.id=a.recipient_id
     ${where}
     ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    params,
    page,
    limit
  );
  return {
    items: items.map(({ resume_path, matched_skills, ...rest }) => {
      let parsedSkills: string[] = [];
      if (matched_skills) {
        try {
          parsedSkills = JSON.parse(matched_skills) as string[];
        } catch {
          parsedSkills = [];
        }
      }
      return {
        ...rest,
        matchedSkills: parsedSkills,
        hasResume: Boolean(resume_path && fs.existsSync(resume_path))
      };
    }),
    meta
  };
}

export function getApplicationResumePath(id: number): string | null {
  const row = db.prepare('SELECT resume_path FROM applications WHERE id=?').get(id) as
    | { resume_path?: string }
    | undefined;
  if (!row?.resume_path) return null;
  const resolved = path.resolve(row.resume_path);
  const base = path.resolve(RESUMES_DIR);
  if (!resolved.startsWith(base + path.sep) && resolved !== base) return 'FORBIDDEN';
  if (!fs.existsSync(resolved)) return null;
  return resolved;
}

export const approveApplication = (id: number) => {
  const ok = Number(db.prepare("UPDATE applications SET status='APPROVED' WHERE id=? AND status='DRAFT'").run(id).changes) > 0;
  if (ok) bus.emitEvent('application:updated', { id, status: 'APPROVED' });
  return ok;
};

export const approveAllDrafts = () => {
  const n = Number(db.prepare("UPDATE applications SET status='APPROVED' WHERE status='DRAFT'").run().changes);
  if (n > 0) bus.emitEvent('application:updated', { bulk: 'approve-all', count: n });
  return n;
};

export const rejectApplication = (id: number) => {
  const ok =
    Number(
      db
        .prepare("UPDATE applications SET status='REJECTED' WHERE id=? AND status IN ('DRAFT','APPROVED','BLOCKED','FAILED')")
        .run(id).changes
    ) > 0;
  if (ok) bus.emitEvent('application:updated', { id, status: 'REJECTED' });
  return ok;
};

export const retryApplication = (id: number) => {
  const ok =
    Number(
      db.prepare("UPDATE applications SET status='APPROVED', error=NULL WHERE id=? AND status='FAILED'").run(id).changes
    ) > 0;
  if (ok) bus.emitEvent('application:updated', { id, status: 'APPROVED' });
  return ok;
};

export const deleteApplication = (id: number) => {
  const ok = Number(db.prepare('DELETE FROM applications WHERE id=?').run(id).changes) > 0;
  if (ok) bus.emitEvent('application:updated', { id, deleted: true });
  return ok;
};

export function deleteApplicationsBulk(ids: number[]): number {
  const clean = ids.filter(id => Number.isInteger(id) && id > 0);
  if (!clean.length) return 0;
  const n = withTx(() => {
    const stmt = db.prepare('DELETE FROM applications WHERE id=?');
    let count = 0;
    for (const id of clean) count += Number(stmt.run(id).changes);
    return count;
  });
  if (n > 0) {
    log('apps_bulk_delete', n);
    bus.emitEvent('application:updated', { bulk: 'delete', count: n });
  }
  return n;
}

export function discardAllDrafts(): number {
  const n = withTx(() =>
    Number(db.prepare("DELETE FROM applications WHERE status IN ('DRAFT','BLOCKED')").run().changes)
  );
  if (n > 0) {
    log('apps_discard_all', n);
    bus.emitEvent('application:updated', { bulk: 'discard-all', count: n });
  }
  return n;
}

export function listRecipients({
  status = '',
  auto = '',
  hideApplied = '',
  q = '',
  page = 1,
  limit = 25
}: {
  status?: string | null;
  auto?: string | null;
  hideApplied?: string | null;
  q?: string | null;
  page?: string | number | null;
  limit?: string | number | null;
} = {}) {
  const clauses: string[] = [];
  const params: Array<string | number | null> = [];
  if (status && status !== 'ALL') {
    clauses.push('status = ?');
    params.push(status);
  }
  if (auto === '1' || auto === '0') {
    clauses.push('auto = ?');
    params.push(Number(auto));
  }
  if (hideApplied === '1') {
    clauses.push(
      "NOT EXISTS (SELECT 1 FROM applications a WHERE a.recipient_id=recipients.id AND a.kind='apply' AND a.status='SENT')"
    );
  }
  if (q && q.trim()) {
    const like = `%${q.trim()}%`;
    clauses.push('(email LIKE ? OR company LIKE ? OR role LIKE ?)');
    params.push(like, like, like);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return paginate(
    `SELECT COUNT(*) c FROM recipients ${where}`,
    `SELECT id, email, company, role, status, auto,
            (SELECT COUNT(*) FROM applications a WHERE a.recipient_id=recipients.id AND a.kind='apply' AND a.status='SENT') AS sentCount
     FROM recipients ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
    params,
    page,
    limit
  );
}

export const setRecipientStatus = (id: number, status: 'approved' | 'blocked') => {
  const ok = Number(db.prepare('UPDATE recipients SET status=? WHERE id=?').run(status, id).changes) > 0;
  if (ok) bus.emitEvent('recipient:updated', { id, status });
  return ok;
};

export const toggleRecipientAuto = (id: number) => {
  const ok =
    Number(
      db.prepare('UPDATE recipients SET auto = CASE WHEN auto=1 THEN 0 ELSE 1 END WHERE id=?').run(id).changes
    ) > 0;
  if (ok) bus.emitEvent('recipient:updated', { id });
  return ok;
};

export const deleteRecipient = (id: number) => {
  const ok = Number(db.prepare('DELETE FROM recipients WHERE id=?').run(id).changes) > 0;
  if (ok) bus.emitEvent('recipient:updated', { id, deleted: true });
  return ok;
};

export function deleteRecipientsBulk(ids: number[]): number {
  const clean = ids.filter(id => Number.isInteger(id) && id > 0);
  if (!clean.length) return 0;
  const n = withTx(() => {
    const stmt = db.prepare('DELETE FROM recipients WHERE id=?');
    let count = 0;
    for (const id of clean) count += Number(stmt.run(id).changes);
    return count;
  });
  if (n > 0) {
    log('rec_bulk_delete', n);
    bus.emitEvent('recipient:updated', { bulk: 'delete', count: n });
  }
  return n;
}

export function clearAllRecipients(): number {
  const n = withTx(() => Number(db.prepare('DELETE FROM recipients').run().changes));
  if (n > 0) {
    log('rec_clear_all', n);
    bus.emitEvent('recipient:updated', { bulk: 'clear-all', count: n });
  }
  return n;
}

export function listAudit({
  page = 1,
  limit = 25
}: { page?: string | number | null; limit?: string | number | null } = {}) {
  return paginate(
    'SELECT COUNT(*) c FROM audit',
    'SELECT id, ts, action, detail FROM audit ORDER BY id DESC LIMIT ? OFFSET ?',
    [],
    page,
    limit
  );
}

export function attachUploadedResumeToUnsent(resumePath: string): number {
  const n = Number(
    db
      .prepare("UPDATE applications SET resume_path=? WHERE status IN ('DRAFT','APPROVED')")
      .run(resumePath).changes
  );
  if (n > 0) bus.emitEvent('application:updated', { bulk: 'resume-attached', count: n });
  return n;
}

export function getAnalytics() {
  const totalRow = db
    .prepare(
      `SELECT
         COUNT(*) AS totalApplications,
         SUM(CASE WHEN status='SENT' THEN 1 ELSE 0 END) AS totalSent,
         SUM(CASE WHEN replied=1 THEN 1 ELSE 0 END) AS totalReplied,
         SUM(CASE WHEN status='DRAFT' THEN 1 ELSE 0 END) AS totalDrafts,
         SUM(CASE WHEN status='APPROVED' THEN 1 ELSE 0 END) AS totalApproved,
         SUM(CASE WHEN status='FAILED' THEN 1 ELSE 0 END) AS totalFailed,
         SUM(CASE WHEN status='BLOCKED' THEN 1 ELSE 0 END) AS totalBlocked
       FROM applications`
    )
    .get() as Record<string, number | null>;

  const todayTotal = Number(
    (
      db
        .prepare(
          "SELECT COUNT(*) c FROM applications WHERE date(datetime(created_at, '+5 hours', '+30 minutes'))=date('now','+5 hours','+30 minutes')"
        )
        .get() as { c: number }
    ).c
  );

  const byRole = db
    .prepare(
      `SELECT
         COALESCE(NULLIF(role_type, ''), 'other') AS role,
         COUNT(*) AS total,
         SUM(CASE WHEN status='SENT' THEN 1 ELSE 0 END) AS sent,
         SUM(CASE WHEN replied=1 THEN 1 ELSE 0 END) AS replied,
         SUM(CASE WHEN status IN ('DRAFT','APPROVED') THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN status IN ('FAILED','BLOCKED') THEN 1 ELSE 0 END) AS issues
       FROM applications
       GROUP BY COALESCE(NULLIF(role_type, ''), 'other')
       ORDER BY total DESC`
    )
    .all() as Array<{ role: string; total: number; sent: number; replied: number; pending: number; issues: number }>;

  const byReplyCategory = db
    .prepare(
      `SELECT COALESCE(reply_category, 'OTHER') AS category, COUNT(*) AS count
       FROM applications
       WHERE replied=1
       GROUP BY COALESCE(reply_category, 'OTHER')
       ORDER BY count DESC`
    )
    .all() as Array<{ category: string; count: number }>;

  const last7Days = db
    .prepare(
      `SELECT date(datetime(sent_at, '+5 hours', '+30 minutes')) AS day, COUNT(*) AS count
       FROM applications
       WHERE status='SENT' AND sent_at IS NOT NULL
         AND datetime(sent_at, '+5 hours', '+30 minutes') >= datetime('now', '+5 hours', '+30 minutes', '-6 days', 'start of day')
       GROUP BY day
       ORDER BY day ASC`
    )
    .all() as Array<{ day: string; count: number }>;

  const totalSent = Number(totalRow?.totalSent || 0);
  const totalReplied = Number(totalRow?.totalReplied || 0);
  const replyRate = totalSent > 0 ? Math.round((totalReplied / totalSent) * 100) : 0;

  return {
    sentToday: sentToday(),
    createdToday: todayTotal,
    totalApplications: Number(totalRow?.totalApplications || 0),
    totalSent,
    totalReplied,
    replyRate,
    awaitingReply: Math.max(0, totalSent - totalReplied),
    totalDrafts: Number(totalRow?.totalDrafts || 0),
    totalApproved: Number(totalRow?.totalApproved || 0),
    totalFailed: Number(totalRow?.totalFailed || 0),
    totalBlocked: Number(totalRow?.totalBlocked || 0),
    byRole,
    byReplyCategory,
    last7Days
  };
}

export function stats() {
  const by = db.prepare('SELECT status, COUNT(*) c FROM applications GROUP BY status').all() as Array<{
    status: string;
    c: number;
  }>;
  return {
    byStatus: Object.fromEntries(by.map(x => [x.status, Number(x.c)])),
    sentToday: sentToday(),
    replies: Number((db.prepare('SELECT COUNT(*) c FROM applications WHERE replied=1').get() as { c: number }).c),
    recipients: Number((db.prepare('SELECT COUNT(*) c FROM recipients').get() as { c: number }).c),
    limit: LIMIT(),
    mode: getSettings().mode,
    warnings: profileWarnings(),
    uploadedResume: getUploadedResume(),
    ...statusFlags()
  };
}

export async function dailyReport() {
  const s = stats();
  const text = `Daily job-agent report\n\nSent today: ${s.sentToday}/${s.limit}\nPending approval: ${s.byStatus.DRAFT || 0}\nBlocked: ${s.byStatus.BLOCKED || 0}\nFailed: ${s.byStatus.FAILED || 0}\nReplies so far: ${s.replies}\nMode: ${s.mode}`;
  if (process.env.REPORT_TO && !/you@gmail\.com/i.test(process.env.REPORT_TO) && connected()) {
    await sendMail({ to: process.env.REPORT_TO, subject: 'Job agent daily report', text });
  }
  log('report', text.replace(/\n/g, ' | '));
  return text;
}

export async function runFullAutomationCycle({ backgroundSend = false } = {}) {
  if (!getUploadedResume()) {
    log('automation_skip', 'missing uploaded PDF resume');
    return {
      ok: false,
      missingResume: true,
      error: 'Upload your PDF resume on Profile Setup before running automation.'
    };
  }
  if (automating) {
    return { ok: false, busy: true, error: 'Automation cycle already running' };
  }
  automating = true;
  bus.emitEvent('automation:started', {});
  try {
    const replies = await checkReplies();
    const followups = draftFollowups();
    const discovered = await discoverAll();
    const drafted = await draftAll();

    let sentStarted = false;
    let sentResult: { sent: number; failed: number; busy?: boolean } | null = null;
    if (getSettings().mode === 'auto' && connected()) {
      if (backgroundSend) {
        sentStarted = true;
        sendApproved().catch(e => log('send_err', (e as Error).message));
      } else {
        sentResult = await sendApproved();
      }
    }

    const summary = {
      ok: true,
      replies,
      followups,
      discovered,
      drafted,
      sentStarted,
      sentResult
    };
    log(
      'automation',
      `replies=${replies} followups=${followups} discovered=${discovered.added} drafted=${'made' in drafted ? drafted.made : 0}`
    );
    bus.emitEvent('automation:done', summary);
    return summary;
  } finally {
    automating = false;
  }
}
