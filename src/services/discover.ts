import { db, log, withTx, paginate } from '../lib/db';
import { bus } from '../lib/events';
import { getSettings } from '../lib/settings';
import { profile } from './profile';
import { gmailApi, connected } from './gmail';
import { extractJobLeadsFromContent, computeSkillMatch } from './ai';

export interface DiscoveredJob {
  source: string;
  title: string;
  company: string;
  location: string;
  url: string;
  jd: string;
}

const MIN = () => getSettings().minScore;
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const locRegex = () => {
  const city = getSettings().jobCity;
  const extra = city ? `${escRe(city)}|` : '';
  return new RegExp(`${extra}noida|delhi|gurgaon|gurugram|ncr|remote|india|anywhere|worldwide|asia|apac|^\\s*$`, 'i');
};

const BAD_MAIL = /no-?reply|donotreply|example\.|@(linkedin|indeed|glassdoor|sentry|google)\.|\.(png|jpg|gif)$/i;

async function J<T = Record<string, unknown>>(u: string, init?: RequestInit): Promise<T> {
  const r = await fetch(u, {
    ...init,
    headers: { 'User-Agent': 'job-agent/1.0', ...(init?.headers || {}) },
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

export function isWithinLast24h(dateInput?: string | number | null, nowMs = Date.now()): boolean {
  if (!dateInput) return true;
  const ts = typeof dateInput === 'number' ? dateInput * (dateInput < 1e12 ? 1000 : 1) : Date.parse(dateInput);
  if (Number.isNaN(ts)) return true;
  return nowMs - ts <= 24 * 60 * 60 * 1000;
}

function skillRegex(skill: string): RegExp {
  const clean = skill.toLowerCase().replace(/\.js\b/g, '').trim();
  return new RegExp(`(^|[^\\w])${clean.replace(/[.+#]/g, '\\$&')}(?:\\.js)?($|[^\\w])`, 'i');
}

export function score(j: { title: string; jd: string; source?: string }): number {
  const t = `${j.title} ${j.jd}`;
  const hit = Object.keys(profile.skills || {}).filter(k => skillRegex(k).test(t)).length;
  let s = Math.min(hit, 6) * 10;

  const titleLower = j.title.toLowerCase();
  const roleKeywords = Object.values(profile.roles || {}).flatMap(r => r.match || []);
  const titleMatchesRole =
    roleKeywords.some(m => titleLower.includes(m.toLowerCase())) ||
    /mern|full.?stack|react|node|nest|next\.?js|javascript|backend|software\s+dev/i.test(j.title);
  if (titleMatchesRole) s += 30;
  if (j.source && /-alert$/i.test(j.source) && titleMatchesRole) s += 15;

  const myYears = Number.parseFloat(profile.experienceYears || '1.5') || 1.5;
  const maxAllowedYears = Math.max(3, Math.ceil(myYears + 1.5));
  const yrs = [...t.toLowerCase().matchAll(/(\d+)\s*\+?\s*(?:-\s*\d+\s*)?years?/g)]
    .map(m => +m[1])
    .filter(n => n <= 15);
  if (yrs.length && Math.min(...yrs) > maxAllowedYears) s -= 60;
  if (/senior|lead|principal|architect|manager|staff/i.test(j.title)) s -= 60;
  return s;
}

export const findEmail = (jd: string) =>
  (jd.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || []).find(e => !BAD_MAIL.test(e));

function buildProfileQueries(): string[] {
  const terms = new Set<string>();
  for (const [key, role] of Object.entries(profile.roles || {})) {
    const primary = role.match?.[0] || key;
    terms.add(`${primary} developer`);
  }
  const list = [...terms].slice(0, 4);
  return list.length ? list : ['mern stack developer', 'full stack developer', 'react developer', 'node.js developer'];
}

const remotive = async (q: string) => {
  const res = await J<{ jobs?: Array<Record<string, string>> }>(
    `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(q)}&limit=30`
  );
  return (res.jobs || [])
    .filter(j => isWithinLast24h(j.publication_date))
    .map(j => mk('remotive', j.title, j.company_name, j.candidate_required_location || 'Remote', j.url, j.description));
};

const arbeitnow = async () => {
  const res = await J<{ data?: Array<{ title?: string; company_name?: string; location?: string; url?: string; description?: string; created_at?: number }> }>(
    'https://www.arbeitnow.com/api/job-board-api'
  );
  return (res.data || [])
    .filter(j => /developer|engineer/i.test(j.title || '') && isWithinLast24h(j.created_at))
    .map(j => mk('arbeitnow', j.title, j.company_name, j.location, j.url || '', j.description));
};

export interface RemoteOkItem {
  position?: string;
  company?: string;
  location?: string;
  url?: string;
  apply_url?: string;
  description?: string;
  date?: string;
  epoch?: number;
  tags?: string[];
}

export function parseRemoteOkResults(items: RemoteOkItem[], nowMs = Date.now()): DiscoveredJob[] {
  return (Array.isArray(items) ? items : [])
    .filter(
      j =>
        j &&
        j.position &&
        (j.url || j.apply_url) &&
        /developer|engineer|full.?stack|react|node|backend|frontend/i.test(`${j.position} ${(j.tags || []).join(' ')}`) &&
        isWithinLast24h(j.date || j.epoch, nowMs)
    )
    .map(j =>
      mk(
        'remoteok',
        j.position,
        j.company,
        j.location || 'Remote',
        j.url || j.apply_url || '',
        `${j.description || ''} ${(j.tags || []).join(', ')}`
      )
    );
}

const remoteok = async () => {
  const res = await J<RemoteOkItem[]>('https://remoteok.com/api');
  return parseRemoteOkResults(res);
};

export interface HimalayasJob {
  title?: string;
  companyName?: string;
  locationRestrictions?: string[];
  applicationLink?: string;
  guid?: string;
  description?: string;
  excerpt?: string;
  pubDate?: number | string;
}

export function parseHimalayasResults(data: { jobs?: HimalayasJob[] }, nowMs = Date.now()): DiscoveredJob[] {
  return (data.jobs || [])
    .filter(
      j =>
        j &&
        j.title &&
        (j.applicationLink || j.guid) &&
        /developer|engineer|full.?stack|react|node|backend|frontend/i.test(j.title) &&
        isWithinLast24h(j.pubDate, nowMs)
    )
    .map(j =>
      mk(
        'himalayas',
        j.title,
        j.companyName,
        j.locationRestrictions?.length ? j.locationRestrictions.join(', ') : 'Remote',
        j.applicationLink || j.guid || '',
        j.description || j.excerpt || j.title || ''
      )
    );
}

const himalayas = async () => {
  const res = await J<{ jobs?: HimalayasJob[] }>('https://himalayas.app/jobs/api?limit=30');
  return parseHimalayasResults(res);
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
    )}&results_per_page=30&max_days_old=1&where=${encodeURIComponent(
      getSettings().jobCity || 'Noida'
    )}&what=${encodeURIComponent(q)}`
  );
  return (res.results || []).map(j =>
    mk('adzuna', j.title, j.company?.display_name, j.location?.display_name, j.redirect_url || '', j.description || '')
  );
};

export function parseSerperResults(data: {
  organic?: Array<{ title?: string; link?: string; snippet?: string }>;
}): DiscoveredJob[] {
  return (data.organic || [])
    .filter(r => r.link && /linkedin\.com\/(posts|feed\/update|jobs)/i.test(r.link))
    .map(r => mk('linkedin-post-24h', r.title || 'LinkedIn Hiring Post', '', process.env.JOB_CITY || 'India', r.link!, r.snippet || r.title || ''));
}

export function parseGoogleCseResults(data: {
  items?: Array<{ title?: string; link?: string; snippet?: string }>;
}): DiscoveredJob[] {
  return (data.items || [])
    .filter(r => r.link && /linkedin\.com\/(posts|feed\/update|jobs)/i.test(r.link))
    .map(r => mk('linkedin-post-24h', r.title || 'LinkedIn Hiring Post', '', process.env.JOB_CITY || 'India', r.link!, r.snippet || r.title || ''));
}

async function linkedinPosts24h(): Promise<DiscoveredJob[]> {
  const roleClause = Object.values(profile.roles || {})
    .slice(0, 4)
    .map(r => `"${r.match?.[0] || 'developer'}"`)
    .join(' OR ');
  const city = getSettings().jobCity || 'India';
  const q = `site:linkedin.com/posts ("hiring" OR "looking for") (${roleClause || '"full stack" OR "react" OR "node"'}) ("@" OR "email") ${city}`;

  const out: DiscoveredJob[] = [];
  if (process.env.SERPER_API_KEY) {
    const res = await J<{ organic?: Array<{ title?: string; link?: string; snippet?: string }> }>(
      'https://google.serper.dev/search',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-KEY': process.env.SERPER_API_KEY
        },
        body: JSON.stringify({ q, tbs: 'qdr:d', num: 20 })
      }
    );
    out.push(...parseSerperResults(res));
  }

  if (process.env.GOOGLE_CSE_KEY && process.env.GOOGLE_CSE_CX) {
    const url = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(
      process.env.GOOGLE_CSE_KEY
    )}&cx=${encodeURIComponent(process.env.GOOGLE_CSE_CX)}&dateRestrict=d1&num=10&q=${encodeURIComponent(q)}`;
    const res = await J<{ items?: Array<{ title?: string; link?: string; snippet?: string }> }>(url);
    out.push(...parseGoogleCseResults(res));
  }

  return out;
}

const LINK = /linkedin\.com\/(comm\/)?jobs\/view|indeed\.[a-z.]+\/(viewjob|rc\/clk|pagead)|glassdoor\.[a-z.]+\/(job-listing|partner)/i;

function canonicalUrl(raw: string): string {
  const noHash = raw.split('#')[0];
  if (/linkedin\.com/i.test(noHash)) return noHash.split('?')[0];
  return noHash;
}

export function parseAlert(html: string): DiscoveredJob[] {
  const out: DiscoveredJob[] = [];
  const seen = new Set<string>();
  const plainText = strip(html);
  const fallbackEmail = findEmail(plainText);

  for (const m of html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = m[1].replace(/&amp;/g, '&');
    const title = strip(m[2]);
    const key = url.split('?')[0];
    if (!LINK.test(url) || title.length < 5 || title.length > 120 || seen.has(key)) continue;
    seen.add(key);
    const source = /linkedin/.test(url) ? 'linkedin-alert' : /indeed/.test(url) ? 'indeed-alert' : 'glassdoor-alert';
    const jd = fallbackEmail ? `${title} Contact: ${fallbackEmail}` : title;
    out.push(mk(source, title, '', '', url, jd));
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
    maxResults: 20,
    q: 'newer_than:1d (from:linkedin.com OR from:indeed.com OR from:glassdoor.com) (job OR hiring)'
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
    for (const q of buildProfileQueries()) {
      tasks.push(remotive(q), adzuna(q));
    }
    tasks.push(arbeitnow(), remoteok(), himalayas(), alerts(), linkedinPosts24h());
    (await Promise.allSettled(tasks)).forEach(r =>
      r.status === 'fulfilled' ? found.push(...r.value) : log('source_err', (r.reason as Error)?.message)
    );

    const loc = locRegex();
    const minScore = MIN();

    // AI-enrich top LinkedIn 24h posts that passed score but have no regex email
    let aiEnriched = 0;
    for (const j of found) {
      if (aiEnriched >= 5) break;
      if (j.source === 'linkedin-post-24h' && score(j) >= minScore && !findEmail(j.jd) && process.env.GEMINI_API_KEY) {
        aiEnriched++;
        const leads = await extractJobLeadsFromContent(`${j.title}\n${j.jd}`);
        if (leads[0]) {
          j.company = leads[0].company || j.company;
          j.title = leads[0].role || j.title;
          j.jd = `${leads[0].jd} Contact: ${leads[0].email}`;
        }
      }
    }

    const ins = db.prepare(
      `INSERT INTO jobs(source,title,company,location,url,jd,score,email,status,matched_skills) VALUES(?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(url) DO UPDATE SET
         score = excluded.score,
         matched_skills = excluded.matched_skills,
         status = CASE
           WHEN jobs.status = 'skipped' AND excluded.status IN ('manual','queued') THEN excluded.status
           ELSE jobs.status
         END`
    );
    const rec = db.prepare('INSERT OR IGNORE INTO recipients(email,company,role,jd,auto) VALUES(?,?,?,?,?)');
    const autoHarvested = getSettings().autoHarvested;

    const { added, queued, manual } = withTx(() => {
      let a = 0;
      let q = 0;
      let m = 0;
      for (const j of found) {
        if (!j.url || !loc.test(j.location)) continue;
        const s = score(j);
        const { matchedSkills } = computeSkillMatch(j.title, j.jd);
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
            st,
            JSON.stringify(matchedSkills)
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
              autoHarvested ? 1 : 0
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
  source = '',
  q = '',
  page = 1,
  limit = 20
}: {
  status?: string | null;
  source?: string | null;
  q?: string | null;
  page?: string | number | null;
  limit?: string | number | null;
} = {}) {
  const allowed = ['manual', 'queued', 'applied', 'skipped'];
  const s = status || 'manual';
  const clauses: string[] = [];
  const params: Array<string | number | null> = [];

  if (s === 'all') {
    clauses.push("status IN ('manual','queued','applied','skipped')");
  } else if (allowed.includes(s)) {
    clauses.push('status = ?');
    params.push(s);
  } else {
    clauses.push("status = 'manual'");
  }

  if (source && source !== 'ALL') {
    clauses.push('source = ?');
    params.push(source);
  }
  if (q && q.trim()) {
    const like = `%${q.trim()}%`;
    clauses.push('(title LIKE ? OR company LIKE ? OR location LIKE ?)');
    params.push(like, like, like);
  }

  const where = `WHERE ${clauses.join(' AND ')}`;
  const res = paginate<{
    id: number;
    source: string;
    title: string;
    company: string;
    location: string;
    url: string;
    score: number;
    status: string;
    matched_skills: string | null;
  }>(
    `SELECT COUNT(*) c FROM jobs ${where}`,
    `SELECT id,source,title,company,location,url,score,status,matched_skills FROM jobs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
    params,
    page,
    limit
  );
  return {
    items: res.items.map(({ matched_skills, ...rest }) => {
      let matchedSkills: string[] = [];
      if (matched_skills) {
        try {
          matchedSkills = JSON.parse(matched_skills) as string[];
        } catch {
          matchedSkills = [];
        }
      }
      return { ...rest, matchedSkills };
    }),
    meta: res.meta
  };
}

export function markJobApplied(id: number): boolean {
  const ok = Number(db.prepare("UPDATE jobs SET status='applied' WHERE id=?").run(id).changes) > 0;
  if (ok) bus.emitEvent('job:updated', { id, status: 'applied' });
  return ok;
}

export function deleteJobsBulk(ids: number[]): number {
  const clean = ids.filter(id => Number.isInteger(id) && id > 0);
  if (!clean.length) return 0;
  const n = withTx(() => {
    const stmt = db.prepare('DELETE FROM jobs WHERE id=?');
    let count = 0;
    for (const id of clean) count += Number(stmt.run(id).changes);
    return count;
  });
  if (n > 0) {
    log('jobs_bulk_delete', n);
    bus.emitEvent('job:updated', { bulk: 'delete', count: n });
  }
  return n;
}
