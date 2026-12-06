import { google } from 'googleapis';
import MailComposer from 'nodemailer/lib/mail-composer';
import crypto from 'crypto';
import { db } from '../lib/db';
import { bus } from '../lib/events';

const DEFAULT_PLACEHOLDER_KEY = 'change-me-another-long-random';

function getEncSecret(): string {
  const raw = process.env.ENC_KEY;
  if (process.env.NODE_ENV === 'production' && (!raw || raw === DEFAULT_PLACEHOLDER_KEY || raw.length < 16)) {
    throw new Error('ENC_KEY must be configured with a strong secret (>=16 chars) in production');
  }
  return raw || 'dev';
}

const key = () => crypto.createHash('sha256').update(getEncSecret()).digest();

const enc = (t: string) => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const b = Buffer.concat([c.update(t, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), b].map(x => x.toString('base64')).join('.');
};

const dec = (s: string) => {
  try {
    const [iv, tag, b] = s.split('.').map(x => Buffer.from(x, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', key(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(b), d.final()]).toString('utf8');
  } catch {
    throw new Error('Stored Gmail token cannot be decrypted (ENC_KEY mismatch or corrupt). Reconnect /auth/google.');
  }
};

const client = () =>
  new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT
  );

export const authUrl = (state?: string) =>
  client().generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: [
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.readonly'
    ],
    ...(state ? { state } : {})
  });

export async function saveCode(code: string | null) {
  if (!code) throw new Error('Missing OAuth authorization code');
  const { tokens } = await client().getToken(code);
  db.prepare('INSERT OR REPLACE INTO kv VALUES(?,?)').run('gmail_token', enc(JSON.stringify(tokens)));
  bus.emitEvent('gmail:connected', { connected: true });
}

function gmail() {
  const row = db.prepare("SELECT v FROM kv WHERE k='gmail_token'").get() as { v: string } | undefined;
  if (!row) throw new Error('Gmail not connected: open /auth/google');
  const stored = JSON.parse(dec(row.v)) as Record<string, unknown>;
  const c = client();
  c.setCredentials(stored);
  c.on('tokens', newTokens => {
    const merged = { ...stored, ...newTokens };
    db.prepare('INSERT OR REPLACE INTO kv VALUES(?,?)').run('gmail_token', enc(JSON.stringify(merged)));
    bus.emitEvent('gmail:token_refreshed', { ok: true });
  });
  return google.gmail({ version: 'v1', auth: c });
}

export const connected = () => !!db.prepare("SELECT 1 FROM kv WHERE k='gmail_token'").get();

export async function sendMail({
  to,
  subject,
  text,
  attachPath,
  attachName,
  threadId
}: {
  to: string;
  subject: string;
  text: string;
  attachPath?: string | null;
  attachName?: string;
  threadId?: string | null;
}) {
  const msg = await new Promise<Buffer>((res, rej) =>
    new MailComposer({
      to,
      subject,
      text,
      attachments: attachPath ? [{ filename: attachName || 'resume.pdf', path: attachPath }] : []
    })
      .compile()
      .build((e, b) => (e ? rej(e) : res(b)))
  );
  const requestBody: { raw: string; threadId?: string } = { raw: msg.toString('base64url') };
  if (threadId) requestBody.threadId = threadId;
  const r = await gmail().users.messages.send({ userId: 'me', requestBody });
  return { id: r.data.id || '', threadId: r.data.threadId || '' };
}

const BOUNCE_FROM = /mailer-daemon|postmaster/i;

export interface ReplyInfo {
  replied: boolean;
  from?: string;
  subject?: string;
  snippet?: string;
}

export async function fetchLatestReply(messageId: string): Promise<ReplyInfo> {
  const g = gmail();
  const [me, m] = await Promise.all([
    g.users.getProfile({ userId: 'me' }),
    g.users.messages.get({ userId: 'me', id: messageId, format: 'minimal' })
  ]);
  const myEmail = (me.data.emailAddress || '').toLowerCase();
  const t = await g.users.threads.get({
    userId: 'me',
    id: m.data.threadId || '',
    format: 'metadata',
    metadataHeaders: ['From', 'Subject']
  });
  const messages = t.data.messages || [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.id === messageId) continue;
    const headers = msg.payload?.headers || [];
    const fromHeader = headers.find(h => h.name?.toLowerCase() === 'from')?.value || '';
    const lower = fromHeader.toLowerCase();
    if (myEmail && lower.includes(myEmail)) continue;
    if (BOUNCE_FROM.test(lower)) continue;
    const subjectHeader = headers.find(h => h.name?.toLowerCase() === 'subject')?.value || '';
    return {
      replied: true,
      from: fromHeader,
      subject: subjectHeader,
      snippet: (msg.snippet || '').trim()
    };
  }
  return { replied: false };
}

export async function hasReply(messageId: string): Promise<boolean> {
  const info = await fetchLatestReply(messageId);
  return info.replied;
}

export { gmail as gmailApi };
