import cron from 'node-cron';
import { log } from './db';
import * as P from '../services/pipeline';

export function startCronJobs() {
  if (process.env.VERCEL) return;
  const g = globalThis as typeof globalThis & { __jobAgentCronStarted?: boolean };
  if (g.__jobAgentCronStarted) return;
  g.__jobAgentCronStarted = true;

  if (!process.env.ADMIN_TOKEN) {
    console.warn('WARNING: ADMIN_TOKEN is not set. All /api and /auth/google endpoints will reject requests.');
  }

  const tz = { timezone: 'Asia/Kolkata' };

  // Daily 08:00 AM IST: check replies -> follow-ups -> discover last 24h jobs & LinkedIn posts -> draft AI emails -> auto-send (if MODE=auto)
  cron.schedule(
    '0 8 * * *',
    async () => {
      try {
        await P.runFullAutomationCycle({ backgroundSend: false });
      } catch (e) {
        log('cron_err', (e as Error).message);
      }
    },
    tz
  );

  // Daily 09:00 PM IST: email daily summary report
  cron.schedule(
    '0 21 * * *',
    () => {
      void P.dailyReport().catch(e => log('report_err', (e as Error).message));
    },
    tz
  );
}
