import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import path from 'path';

const ROOT_DIR = process.cwd();
export const IS_VERCEL = Boolean(process.env.VERCEL);
export const DATA_DIR = IS_VERCEL ? '/tmp/job-agent' : path.join(ROOT_DIR, 'data');
export const RESUMES_DIR = process.env.RESUMES_DIR
  ? path.resolve(process.env.RESUMES_DIR)
  : path.join(DATA_DIR, 'resumes');

fs.mkdirSync(RESUMES_DIR, { recursive: true });

function initDb(): DatabaseSync {
  const dbFile = process.env.DB_FILE || path.join(DATA_DIR, 'agent.db');
  if (dbFile !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbFile)), { recursive: true });
  }
  const instance = new DatabaseSync(dbFile);
  instance.exec('PRAGMA busy_timeout = 5000;');
  instance.exec('PRAGMA foreign_keys = ON;');
  if (dbFile !== ':memory:') {
    instance.exec('PRAGMA journal_mode = WAL;');
  }
  instance.exec(`
    CREATE TABLE IF NOT EXISTS recipients(
      id INTEGER PRIMARY KEY,
      email TEXT UNIQUE,
      company TEXT,
      role TEXT,
      jd TEXT DEFAULT '',
      status TEXT DEFAULT 'approved',
      auto INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS applications(
      id INTEGER PRIMARY KEY,
      recipient_id INTEGER REFERENCES recipients(id) ON DELETE CASCADE,
      kind TEXT DEFAULT 'apply',
      role_type TEXT,
      subject TEXT,
      body TEXT,
      resume_path TEXT,
      status TEXT DEFAULT 'DRAFT',
      error TEXT,
      gmail_id TEXT,
      thread_id TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      sent_at TEXT,
      replied INTEGER DEFAULT 0,
      reply_category TEXT,
      reply_snippet TEXT,
      matched_skills TEXT,
      fit_score INTEGER
    );
    CREATE TABLE IF NOT EXISTS audit(
      id INTEGER PRIMARY KEY,
      ts TEXT DEFAULT CURRENT_TIMESTAMP,
      action TEXT,
      detail TEXT
    );
    CREATE TABLE IF NOT EXISTS kv(
      k TEXT PRIMARY KEY,
      v TEXT
    );
    CREATE TABLE IF NOT EXISTS jobs(
      id INTEGER PRIMARY KEY,
      source TEXT,
      title TEXT,
      company TEXT,
      location TEXT,
      url TEXT UNIQUE,
      jd TEXT,
      score INTEGER,
      email TEXT,
      status TEXT,
      matched_skills TEXT,
      found_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_apps_rec_kind_status ON applications(recipient_id, kind, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_apps_status ON applications(status);
    CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
  `);

  const appCols = (instance.prepare('PRAGMA table_info(applications)').all() as Array<{ name: string }>).map(
    c => c.name
  );
  if (!appCols.includes('thread_id')) {
    instance.exec('ALTER TABLE applications ADD COLUMN thread_id TEXT;');
  }
  if (!appCols.includes('reply_category')) {
    instance.exec('ALTER TABLE applications ADD COLUMN reply_category TEXT;');
  }
  if (!appCols.includes('reply_snippet')) {
    instance.exec('ALTER TABLE applications ADD COLUMN reply_snippet TEXT;');
  }
  if (!appCols.includes('matched_skills')) {
    instance.exec('ALTER TABLE applications ADD COLUMN matched_skills TEXT;');
  }
  if (!appCols.includes('fit_score')) {
    instance.exec('ALTER TABLE applications ADD COLUMN fit_score INTEGER;');
  }

  const jobCols = (instance.prepare('PRAGMA table_info(jobs)').all() as Array<{ name: string }>).map(c => c.name);
  if (!jobCols.includes('matched_skills')) {
    instance.exec('ALTER TABLE jobs ADD COLUMN matched_skills TEXT;');
  }
  return instance;
}

const g = globalThis as typeof globalThis & { __jobAgentDb?: DatabaseSync };

export function getDb(): DatabaseSync {
  return g.__jobAgentDb ?? (g.__jobAgentDb = initDb());
}

export const db: DatabaseSync = new Proxy({} as DatabaseSync, {
  get(_target, prop) {
    const instance = getDb();
    const val = Reflect.get(instance, prop, instance);
    return typeof val === 'function' ? val.bind(instance) : val;
  }
});

export function withTx<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export function paginate<T = Record<string, unknown>>(
  countSql: string,
  rowsSql: string,
  params: Array<string | number | null> = [],
  page: string | number | null | undefined = 1,
  limit: string | number | null | undefined = 20
): { items: T[]; meta: PageMeta } {
  const safePage = Math.max(1, Number.parseInt(String(page ?? 1), 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(String(limit ?? 20), 10) || 20));
  const offset = (safePage - 1) * safeLimit;
  const countRow = db.prepare(countSql).get(...params) as { c?: number } | undefined;
  const total = Number(countRow?.c || 0);
  const items = db.prepare(rowsSql).all(...params, safeLimit, offset) as T[];
  return {
    items,
    meta: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit))
    }
  };
}

export const log = (action: string, detail: unknown = '') =>
  db.prepare('INSERT INTO audit(action,detail) VALUES(?,?)').run(action, String(detail).slice(0, 500));

export function closeDb(): void {
  try {
    db.close();
    g.__jobAgentDb = undefined;
  } catch {
    // ignore
  }
}
