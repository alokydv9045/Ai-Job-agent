import { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/api-response';
import { tokensMatch } from '@/lib/auth';
import { ensureMongoHydrated, syncMongoNow } from '@/lib/mongo-store';
import { dailyReport, runFullAutomationCycle } from '@/services/pipeline';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

function isAuthorizedCron(req: NextRequest): boolean {
  const header = req.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (process.env.CRON_SECRET && tokensMatch(token, process.env.CRON_SECRET)) return true;
  if (process.env.ADMIN_TOKEN && tokensMatch(token, process.env.ADMIN_TOKEN)) return true;
  return false;
}

export async function GET(req: NextRequest) {
  if (!isAuthorizedCron(req)) {
    return fail(401, 'Unauthorized cron request');
  }
  await ensureMongoHydrated();
  const mode = req.nextUrl.searchParams.get('mode');
  if (mode === 'report') {
    const text = await dailyReport();
    await syncMongoNow();
    return ok({ report: text }, 'Daily report sent');
  }
  const res = await runFullAutomationCycle({ backgroundSend: false });
  await syncMongoNow();
  return ok(res, 'Daily automation cycle finished');
}
