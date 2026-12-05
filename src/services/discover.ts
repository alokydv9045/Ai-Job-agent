import { db, log, withTx, paginate } from '../lib/db';
import { bus } from '../lib/events';
import { profile } from './profile';
import { gmailApi, connected } from './gmail';

export interface DiscoveredJob {
  source: string;
  title: string;
  company: string;
  location: string;
  url: string;
  jd: string;
}

const MIN = () => +Number(process.env.MIN_SCORE || 45);
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const locRegex = () => {
  const city = (process.env.JOB_CITY || '').trim();
  const extra = city ? `${escRe(city)}|` : '';
  return new RegExp(`${extra}noida|delhi|gurgaon|gurugram|ncr|remote|india|anywhere|worldwide|asia|apac|^\\s*$`, 'i');
};

const BAD_MAIL = /no-?reply|donotreply|example\.|@(linkedin|indeed|glassdoor|sentry|google)\.|\.(png|jpg|gif)$/i;

async function J<T = Record<string, unknown>>(u: string): Promise<T> {
  const r = await fetch(u, {
    headers: { 'User-Agent': 'job-agent/1.0' },
    signal: AbortSignal.timeout(12000)
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} from ${new URL(u).hostname}`);
  return r.json() as Promise<T>;
}

export const strip = (h = '') =>
  h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&amp;/g, ' ').replace(/\s+/g, ' ').trim();

const mk = (source: string, title?: string, company?: string, location?: string, url = '', jd = ''): DiscoveredJob => ({
  source,
  title: title || '',
  company: company || '',
  location: location || '',
  url,
  jd: strip(jd) || title || ''
});

function skillRegex(skill: string): RegExp {
  const clean = skill.toLowerCase().replace(/\.js\b/g, '').trim();
  return new RegExp(`(^|[^\\w])${clean.replace(/[.+#]/g, '\\$&')}(?:\\.js)?($|[^\\w])`, 'i');
}

export function score(j: { title: string; jd: string }): number {
  const t = `${j.title} ${j.jd}`;
  const hit = Object.keys(profile.skills || {}).filter(k => skillRegex(k).test(t)).length;
  let s = Math.min(hit, 6) * 10;
  if (/mern|full.?stack|react|node|nest|next\.?js|javascript|backend/i.test(j.title)) s += 30;
  const yrs = [...t.toLowerCase().matchAll(/(\d+)\s*\+?\s*(?:-\s*\d+\s*)?years?/g)]
    .map(m => +m[1])
    .filter(n => n <= 15);
  if (yrs.length && Math.min(...yrs) > 3) s -= 60;
  if (/senior|lead|principal|architect|manager|staff/i.test(j.title)) s -= 60;
  return s;
}

export const findEmail = (jd: string) =>
  (jd.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || []).find(e => !BAD_MAIL.test(e));

const remotive = async (q: string) => {
  const res = await J<{ jobs?: Array<Record<string, string>> }>(
    `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(q)}&limit=30`
  );
  return (res.jobs || []).map(j =>
    mk('remotive', j.title, j.company_name, j.candidate_required_location || 'Remote', j.url, j.description)
  );
};

const arbeitnow = async () => {
  const res = await J<{ data?: Array<Record<string, string>> }>('https://www.arbeitnow.com/api/job-board-api');
  return (res.data || [])
    .filter(j => /developer|engineer/i.test(j.title || ''))
    .map(j => mk('arbeitnow', j.title, j.company_name, j.location, j.url, j.description));
};

const adzuna = async (q: string) => {
  if (!process.env.ADZUNA_APP_ID || !process.env.ADZUNA_APP_KEY) return [];
  const res = await J<{
    results?: Array<{
      title?: string;
      company?: { display_name?: string };
      location?: { display_name?: string };
      redirect_url?: string;
      description?: string;
    }>;
  }>(
    `https://api.adzuna.com/v1/api/jobs/in/search/1?app_id=${encodeURIComponent(
      process.env.ADZUNA_APP_ID
    )}&app_key=${encodeURIComponent(
      process.env.ADZUNA_APP_KEY
    )}&results_per_page=30&max_days_old=3&where=${encodeURIComponent(
      process.env.JOB_CITY || 'Noida'
    )}&what=${encodeURIComponent(q)}`
  );
  return (res.results || []).map(j =>
    mk('adzuna', j.title, j.company?.display_name, j.location?.display_name, j.redirect_url || '', j.description || '')
  );
};

const LINK = /linkedin\.com\/(comm\/)?jobs\/view|indeed\.[a-z.]+\/(viewjob|rc\/clk|pagead)|glassdoor\.[a-z.]+\/(job-listing|partner)/i;

function canonicalUrl(raw: string): string {
  const noHash = raw.split('#')[0];
  if (/linkedin\.com/i.test(noHash)) return noHash.split('?')[0];
  return noHash;
}

export function parseAlert(html: string): DiscoveredJob[] {
  const out: DiscoveredJob[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = m[1].replace(/&amp;/g, '&');
    const title = strip(m[2]);
    const key = url.split('?')[0];
    if (!LINK.test(url) || title.length < 5 || title.length > 120 || seen.has(key)) continue;
    seen.add(key);
    const source = /linkedin/.test(url) ? 'linkedin-alert' : /indeed/.test(url) ? 'indeed-alert' : 'glassdoor-alert';
    out.push(mk(source, title, '', '', url, title));
  }
  return out;
}

interface MimePart {
  mimeType?: string;
  body?: { data?: string };
  parts?: MimePart[];
}

const bodyOf = (p?: MimePart): string =>
  !p
    ? ''
    : p.mimeType === 'text/html' && p.body?.data
      ? Buffer.from(p.body.data, 'base64url').toString()
      : (p.parts || []).map(bodyOf).join('');

async function alerts(): Promise<DiscoveredJob[]> {
  if (!connected()) return [];
  const g = gmailApi();
  const out: DiscoveredJob[] = [];
  const l = await g.users.messages.list({
    userId: 'me',
    maxResults: 15,
    q: 'newer_than:2d (from:linkedin.com OR from:indeed.com OR from:glassdoor.com) job'
  });
  for (const m of l.data.messages || []) {
    if (!m.id) continue;
    const msg = await g.users.messages.get({ userId: 'me', id: m.id, format: 'full' });
    out.push(...parseAlert(bodyOf(msg.data.payload as MimePart | undefined)));
  }
  return out;
}

let discovering = false;

export async function discoverAll() {
  if (discovering) return { found: 0, added: 0, queued: 0, manual: 0, busy: true };
  discovering = true;
  bus.emitEvent('discover:started', {});
  try {
    const found: DiscoveredJob[] = [];
    const tasks: Array<Promise<DiscoveredJob[]>> = [];
    for (const q of ['mern stack developer', 'full stack developer', 'react developer', 'node.js developer']) {
      tasks.push(remotive(q), adzuna(q));
    }
    tasks.push(arbeitnow(), alerts());
    (await Promise.allSettled(tasks)).forEach(r =>
      r.status === 'fulfilled' ? found.push(...r.value) : log('source_err', (r.reason as Error)?.message)
    );

    const loc = locRegex();
    const minScore = MIN();
    const ins = db.prepare(
      'INSERT OR IGNORE INTO jobs(source,title,company,location,url,jd,score,email,status) VALUES(?,?,?,?,?,?,?,?,?)'
    );
    const rec = db.prepare('INSERT OR IGNORE INTO recipients(email,company,role,jd,auto) VALUES(?,?,?,?,?)');

    const { added, queued, manual } = withTx(() => {
      let a = 0;
      let q = 0;
      let m = 0;
      for (const j of found) {
        if (!j.url || !loc.test(j.location)) continue;
        const s = score(j);
        const email = findEmail(j.jd);
        const st = s < minScore ? 'skipped' : email ? 'queued' : 'manual';
        if (
          !ins.run(
            j.source,
            j.title,
            j.company,
            j.location,
            canonicalUrl(j.url),
            j.jd.slice(0, 4000),
            s,
            email || null,
            st
          ).changes
        ) {
          continue;
        }
        a++;
        if (st === 'queued' && email) {
          q += Number(
            rec.run(
              email.toLowerCase(),
              j.company,
              j.title,
              j.jd.slice(0, 3000),
              process.env.AUTO_HARVESTED === '1' ? 1 : 0
            ).changes
          );
        }
        if (st === 'manual') m++;
      }
      return { added: a, queued: q, manual: m };
    });

    log('discover', `found ${found.length} new ${added} queued ${queued} manual ${manual}`);
    const summary = { found: found.length, added, queued, manual };
    bus.emitEvent('discover:done', summary);
    return summary;
  } finally {
    discovering = false;
  }
}

export function listJobs({
  status = 'manual',
  page = 1,
  limit = 20
}: { status?: string | null; page?: string | number | null; limit?: string | number | null } = {}) {
  const allowed = ['manual', 'queued', 'applied', 'skipped'];
  const s = status || 'manual';
  const where = s === 'all' ? "status IN ('manual','queued')" : allowed.includes(s) ? 'status=?' : "status='manual'";
  const params = s !== 'all' && allowed.includes(s) ? [s] : [];
  return paginate(
    `SELECT COUNT(*) c FROM jobs WHERE ${where}`,
    `SELECT id,source,title,company,location,url,score,status FROM jobs WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
    params,
    page,
    limit
  );
}

export function markJobApplied(id: number): boolean {
  const ok = Number(db.prepare("UPDATE jobs SET status='applied' WHERE id=?").run(id).changes) > 0;
  if (ok) bus.emitEvent('job:updated', { id, status: 'applied' });
  return ok;
}
