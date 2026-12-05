export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const g = globalThis as typeof globalThis & { __jobAgentCronStarted?: boolean };
  if (g.__jobAgentCronStarted) return;
  g.__jobAgentCronStarted = true;

  const cron = (await import('node-cron')).default;
  const { log } = await import('./lib/db');
  const { discoverAll } = await import('./services/discover');
  const P = await import('./services/pipeline');

  if (!process.env.ADMIN_TOKEN) {
    console.warn('WARNING: ADMIN_TOKEN is not set. All /api and /auth/google endpoints will reject requests.');
  }

  const tz = { timezone: 'Asia/Kolkata' };
  cron.schedule('30 8 * * *', () => {
    void discoverAll().catch(e => log('discover_err', (e as Error).message));
  }, tz);
  cron.schedule(
    '0 9 * * *',
    async () => {
      try {
        await P.checkReplies();
        P.draftFollowups();
        await P.draftAll();
        if (process.env.MODE === 'auto') await P.sendApproved();
      } catch (e) {
        log('cron_err', (e as Error).message);
      }
    },
    tz
  );
  cron.schedule('0 21 * * *', () => {
    void P.dailyReport().catch(e => log('report_err', (e as Error).message));
  }, tz);
}
