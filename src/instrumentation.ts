export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { ensureMongoHydrated } = await import('./lib/mongo-store');
    await ensureMongoHydrated();
    const { startCronJobs } = await import('./lib/cron');
    startCronJobs();
  }
}
