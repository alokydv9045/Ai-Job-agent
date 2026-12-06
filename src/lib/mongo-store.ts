import dns from 'dns';
import fs from 'fs';
import path from 'path';
import { Binary, MongoClient, type Db } from 'mongodb';
import { DATA_DIR, RESUMES_DIR, closeDb, getDb, log } from './db';
import { bus } from './events';

const g = globalThis as typeof globalThis & {
  __mongoClient?: MongoClient;
  __mongoHydrated?: boolean;
  __mongoHydratePromise?: Promise<void>;
  __mongoSyncTimer?: ReturnType<typeof setTimeout>;
  __mongoSyncInFlight?: Promise<void>;
  __mongoBusHooked?: boolean;
};

function isMongoEnabled(): boolean {
  if (!process.env.MONGODB_URI) return false;
  if (process.env.DB_FILE === ':memory:' || process.env.NODE_ENV === 'test') return false;
  return true;
}

function getDbFilePath(): string {
  return process.env.DB_FILE || path.join(DATA_DIR, 'agent.db');
}

async function getMongoDb(): Promise<Db> {
  if (g.__mongoClient) {
    return g.__mongoClient.db();
  }
  const uri = process.env.MONGODB_URI!;
  const connectWithRetry = async () => {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
    await client.connect();
    return client;
  };

  let client: MongoClient;
  try {
    client = await connectWithRetry();
  } catch (err) {
    const msg = (err as Error)?.message || '';
    if (/querySrv|ECONNREFUSED|ENOTFOUND/i.test(msg)) {
      dns.setServers(['8.8.8.8', '1.1.1.1']);
      client = await connectWithRetry();
    } else {
      throw err;
    }
  }
  g.__mongoClient = client;
  return client.db();
}

function hookBusForAutoSync() {
  if (g.__mongoBusHooked) return;
  g.__mongoBusHooked = true;
  bus.on('event', evt => {
    if (
      [
        'recipient:updated',
        'application:updated',
        'job:updated',
        'profile:updated',
        'settings:updated',
        'gmail:connected',
        'gmail:token_refreshed',
        'send:done',
        'draft:done',
        'discover:done',
        'automation:done',
        'reply:detected',
        'followup:drafted',
        'ai:intake'
      ].includes(evt.type)
    ) {
      scheduleMongoSync();
    }
  });
}

export async function ensureMongoHydrated(): Promise<void> {
  if (!isMongoEnabled()) return;
  hookBusForAutoSync();

  const dbFile = getDbFilePath();
  if (g.__mongoHydrated && fs.existsSync(dbFile)) return;

  if (!g.__mongoHydratePromise) {
    g.__mongoHydratePromise = (async () => {
      try {
        const mdb = await getMongoDb();
        const snap = await mdb
          .collection<{ _id: string; data?: Binary; updatedAt?: Date }>('state_snapshots')
          .findOne({ _id: 'sqlite_db' });

        if (snap?.data) {
          const buf = Buffer.from(snap.data.buffer);
          const localExists = fs.existsSync(dbFile);
          const localSize = localExists ? fs.statSync(dbFile).size : 0;
          if (!localExists || process.env.VERCEL || localSize < 8192) {
            closeDb();
            fs.mkdirSync(path.dirname(path.resolve(dbFile)), { recursive: true });
            fs.writeFileSync(dbFile, buf);
            getDb();
          }
        }

        const resumeDoc = await mdb
          .collection<{ _id: string; filename?: string; path?: string; data?: Binary }>('resume_files')
          .findOne({ _id: 'uploaded_resume' });

        if (resumeDoc?.filename && resumeDoc.data) {
          fs.mkdirSync(RESUMES_DIR, { recursive: true });
          const targetPath = path.join(RESUMES_DIR, 'uploaded_resume.pdf');
          if (!fs.existsSync(targetPath)) {
            fs.writeFileSync(targetPath, Buffer.from(resumeDoc.data.buffer));
          }
        }

        g.__mongoHydrated = true;
      } catch (e) {
        console.error('[mongo-store] hydration failed:', (e as Error).message);
      } finally {
        g.__mongoHydratePromise = undefined;
      }
    })();
  }
  await g.__mongoHydratePromise;
}

export async function syncMongoNow(): Promise<void> {
  if (!isMongoEnabled()) return;
  hookBusForAutoSync();

  if (g.__mongoSyncInFlight) {
    await g.__mongoSyncInFlight;
    return;
  }

  g.__mongoSyncInFlight = (async () => {
    try {
      const dbFile = getDbFilePath();
      const instance = getDb();
      try {
        instance.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      } catch {
        // ignore if not WAL
      }
      if (!fs.existsSync(dbFile)) return;
      const dbBytes = fs.readFileSync(dbFile);
      const mdb = await getMongoDb();
      await mdb.collection<{ _id: string; data: Binary; updatedAt: Date }>('state_snapshots').updateOne(
        { _id: 'sqlite_db' },
        { $set: { data: new Binary(dbBytes), updatedAt: new Date() } },
        { upsert: true }
      );

      const kvRow = instance.prepare("SELECT v FROM kv WHERE k='uploaded_resume'").get() as { v?: string } | undefined;
      if (kvRow?.v) {
        const meta = JSON.parse(kvRow.v) as { filename?: string; path?: string };
        const fallbackPath = path.join(RESUMES_DIR, 'uploaded_resume.pdf');
        const p = meta.path && fs.existsSync(meta.path) ? meta.path : fs.existsSync(fallbackPath) ? fallbackPath : null;
        if (p && fs.existsSync(p) && meta.filename) {
          const pdfBytes = fs.readFileSync(p);
          await mdb.collection<{ _id: string; filename: string; data: Binary; updatedAt: Date }>('resume_files').updateOne(
            { _id: 'uploaded_resume' },
            { $set: { filename: path.basename(meta.filename), data: new Binary(pdfBytes), updatedAt: new Date() } },
            { upsert: true }
          );
        }
      } else {
        await mdb.collection<{ _id: string }>('resume_files').deleteOne({ _id: 'uploaded_resume' });
      }
    } catch (e) {
      try {
        log('mongo_sync_err', (e as Error).message);
      } catch {
        // ignore
      }
    } finally {
      g.__mongoSyncInFlight = undefined;
    }
  })();

  await g.__mongoSyncInFlight;
}

export function scheduleMongoSync(): void {
  if (!isMongoEnabled()) return;
  if (g.__mongoSyncTimer) clearTimeout(g.__mongoSyncTimer);
  g.__mongoSyncTimer = setTimeout(() => {
    void syncMongoNow();
  }, 250);
}
