import { ok } from '@/lib/api-response';

export const dynamic = 'force-dynamic';

export async function GET() {
  return ok(
    {
      ok: true,
      adminConfigured: Boolean(process.env.ADMIN_TOKEN?.trim()),
      mongoConfigured: Boolean(process.env.MONGODB_URI?.trim())
    },
    'Healthy'
  );
}
