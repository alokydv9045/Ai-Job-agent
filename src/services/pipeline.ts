import fs from 'fs';
import path from 'path';
import { db, log, withTx, paginate, RESUMES_DIR } from '../lib/db';
import { bus } from '../lib/events';
import { profile, pickRole, profileWarnings } from './profile';
import { summaryFor } from './ai';
import { buildResume } from './resume';
import { validate } from './guard';
import { sendMail, hasReply, connected } from './gmail';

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
}

const LIMIT = () => +Number(process.env.DAILY_LIMIT || 20);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const slug = (s: string) => (s || 'file').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');

let drafting = false;
let sending = false;

export const statusFlags = () => ({ drafting, sending });

export function importRecipients(text: string): number {
  const lines = String(text || '').split('\n').slice(0, 500);
  const ins = db.prepare('INSERT OR IGNORE INTO recipients(email,company,role,auto) VALUES(?,?,?,?)');
  const n = withTx(() => {
    let added = 0;
    for (const l of lines) {
      const [e, c, r, a] = l.split(',').map(x => x?.trim());
      if (e && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) {
        added += Number(
          ins.run(
            e.toLowerCase(),
            (c || '').slice(0, 120),
            (r || 'Full Stack Developer').slice(0, 120),
            a === '1' ? 1 : 0
          ).changes
        );
      }
    }
    return added;
  });
  log('import', n);
  if (n > 0) bus.emitEvent('recipient:updated', { added: n });
  return n;
}

export const sentToday = (): number => {
  const row = db
    .prepare("SELECT COUNT(*) c FROM applications WHERE status='SENT' AND date(sent_at)=date('now','localtime')")
    .get() as { c: number };
  return Number(row.c);
};

export function composeEmail(rec: { company?: string; role: string }, roleKey: string, summary: string) {
  const sk = (profile.roles[roleKey]?.order || []).slice(0, 5).join(', ');
  return {
    subject: `Application for ${rec.role} - ${profile.name}`,
    body: `Dear Hiring Team${rec.company ? ' at ' + rec.company : ''},\n\nI hope you are doing well.\n\nI am writing to express my interest in the ${rec.role} opportunity${rec.company ? ' at ' + rec.company : ''}.\n\n${summary}\n\nMy relevant skills include ${sk}.\n\nPlease find my resume attached for your consideration. I would appreciate the opportunity to discuss how my skills could contribute to your team.\n\nBest regards,\n${profile.name}\n${profile.title}\nGitHub: ${profile.github}\nLinkedIn: ${profile.linkedin}\n\n(If you prefer not to receive further emails from me, just reply and I will not contact you again.)`
  };
}

export async function draftAll() {
  if (drafting) return { made: 0, blocked: 0, busy: true };
  drafting = true;
  bus.emitEvent('draft:started', {});
  try {
    const createdToday = (
      db
        .prepare("SELECT COUNT(*) c FROM applications WHERE kind='apply' AND date(created_at)=date('now','localtime')")
        .get() as { c: number }
    ).c;
    const room = LIMIT() - Number(createdToday);
    const recs = db
      .prepare(
        `SELECT * FROM recipients WHERE status='approved' AND NOT EXISTS (
          SELECT 1 FROM applications a
          WHERE a.recipient_id=recipients.id AND a.kind='apply'
            AND a.status NOT IN ('REJECTED','FAILED')
            AND a.created_at > datetime('now','-30 days')
        ) LIMIT ?`
      )
      .all(Math.max(room, 0)) as unknown as RecipientRow[];

    let made = 0;
    let blocked = 0;
    const ownerSlug = slug(profile.name);

    for (const rec of recs) {
      const roleKey = pickRole(rec.role);
      const summary = await summaryFor(roleKey, rec.jd);
      const file = path.join(RESUMES_DIR, `${ownerSlug}_${slug(rec.role)}_${rec.id}.pdf`);
      await buildResume(roleKey, summary, file);
      const { subject, body } = composeEmail(rec, roleKey, summary);
      const problems = validate({ recipient: rec, subject, body, resumePath: file });
      const status = problems.length ? 'BLOCKED' : process.env.MODE === 'auto' && rec.auto ? 'APPROVED' : 'DRAFT';
      db.prepare(
        'INSERT INTO applications(recipient_id,role_type,subject,body,resume_path,status,error) VALUES(?,?,?,?,?,?,?)'
      ).run(rec.id, roleKey, subject, body, file, status, problems.join('; ') || null);
      status === 'BLOCKED' ? blocked++ : made++;
      log('draft', `${rec.email} ${status} ${problems.join('; ')}`);
      bus.emitEvent('draft:progress', { email: rec.email, status, made, blocked });
    }
    const result = { made, blocked };
    bus.emitEvent('draft:done', result);
    return result;
  } finally {
    drafting = false;
  }
}

export async function sendApproved() {
  if (sending) return { sent: 0, failed: 0, busy: true };
  sending = true;
  bus.emitEvent('send:started', {});
  try {
    const rows = db
      .prepare(
        "SELECT a.*, r.email, r.status rstatus FROM applications a JOIN recipients r ON r.id=a.recipient_id WHERE a.status='APPROVED' ORDER BY a.id"
      )
      .all() as unknown as Array<ApplicationRow & { email: string; rstatus: string }>;
    let sent = 0;
    let failed = 0;
    const attachName = `${slug(profile.name)}_Resume.pdf`;

    for (let i = 0; i < rows.length; i++) {
      if (sentToday() >= LIMIT()) break;
      const a = rows[i];
      const rec = db.prepare('SELECT * FROM recipients WHERE id=?').get(a.recipient_id) as RecipientRow | undefined;
      const problems = validate({ recipient: rec, subject: a.subject, body: a.body, resumePath: a.resume_path });
      if (problems.length || !rec) {
        db.prepare("UPDATE applications SET status='BLOCKED',error=? WHERE id=?").run(problems.join('; '), a.id);
        continue;
      }
      try {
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
      if (i < rows.length - 1 && sentToday() < LIMIT()) {
        await sleep(process.env.NODE_ENV === 'test' ? 0 : 120000 + Math.random() * 180000);
      }
    }
    const result = { sent, failed };
    bus.emitEvent('send:done', result);
    return result;
  } finally {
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
      if (await hasReply(a.gmail_id)) {
        withTx(() => {
          db.prepare('UPDATE applications SET replied=1 WHERE id=?').run(a.id);
          db.prepare("UPDATE recipients SET status='blocked' WHERE id=?").run(a.recipient_id);
          log('reply', `Blocked recipient ${a.recipient_id} after reply`);
        });
        bus.emitEvent('reply:detected', { applicationId: a.id, recipientId: a.recipient_id });
        n++;
      }
    } catch (e) {
      log('reply_err', (e as Error).message);
    }
  }
  return n;
}

export function draftFollowups(): number {
  const days = +Number(process.env.FOLLOWUP_DAYS || 7);
  const rows = db
    .prepare(
      `SELECT a.*, r.email, r.company, r.role, r.status rs, r.auto
       FROM applications a
       JOIN recipients r ON r.id=a.recipient_id
       WHERE a.kind='apply' AND a.status='SENT' AND a.replied=0
         AND a.sent_at < datetime('now','localtime','-${days} days')
         AND NOT EXISTS (SELECT 1 FROM applications f WHERE f.recipient_id=a.recipient_id AND f.kind='followup')`
    )
    .all() as unknown as Array<
    ApplicationRow & { email: string; company: string; role: string; rs: string; auto: number }
  >;

  const count = withTx(() => {
    let n = 0;
    for (const a of rows) {
      if (a.rs !== 'approved') continue;
      const subject = `Follow-up: ${a.subject}`;
      const body = `Dear Hiring Team${a.company ? ' at ' + a.company : ''},\n\nI am following up on my application for the ${a.role} position sent last week. I remain very interested and would be glad to share any further details. My resume is attached again for convenience.\n\nBest regards,\n${profile.name}\n${profile.title}\nLinkedIn: ${profile.linkedin}`;
      const rec = { email: a.email, status: a.rs };
      const problems = validate({ recipient: rec, subject, body, resumePath: a.resume_path });
      const status = problems.length ? 'BLOCKED' : process.env.MODE === 'auto' && a.auto ? 'APPROVED' : 'DRAFT';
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
    }
    return n;
  });
  if (count > 0) bus.emitEvent('followup:drafted', { count });
  return count;
}

export function revalidateAndSave(id: number, subject?: string, body?: string) {
  const row = db
    .prepare(
      "SELECT a.*, r.email, r.status rstatus FROM applications a JOIN recipients r ON r.id=a.recipient_id WHERE a.id=? AND a.status IN ('DRAFT','BLOCKED')"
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
  q = '',
  page = 1,
  limit = 20
}: {
  status?: string | null;
  q?: string | null;
  page?: string | number | null;
  limit?: string | number | null;
} = {}) {
  const clauses: string[] = [];
  const params: Array<string | number | null> = [];
  if (status && status !== 'ALL') {
    clauses.push('a.status = ?');
    params.push(status);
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
            a.error, a.sent_at, a.replied, r.email, r.company, r.role
     FROM applications a
     JOIN recipients r ON r.id=a.recipient_id
     ${where}
     ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    params,
    page,
    limit
  );
  return {
    items: items.map(({ resume_path, ...rest }) => ({
      ...rest,
      hasResume: Boolean(resume_path && fs.existsSync(resume_path))
    })),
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

export function listRecipients({
  page = 1,
  limit = 25
}: { page?: string | number | null; limit?: string | number | null } = {}) {
  return paginate(
    'SELECT COUNT(*) c FROM recipients',
    'SELECT id, email, company, role, status, auto FROM recipients ORDER BY id DESC LIMIT ? OFFSET ?',
    [],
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
    mode: process.env.MODE || 'approval',
    warnings: profileWarnings(),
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
