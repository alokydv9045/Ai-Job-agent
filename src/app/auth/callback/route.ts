import { NextRequest, NextResponse } from 'next/server';
import { consumeOAuthState } from '@/lib/auth';
import { log } from '@/lib/db';
import { ensureMongoHydrated, syncMongoNow } from '@/lib/mongo-store';
import { saveCode } from '@/services/gmail';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const err = req.nextUrl.searchParams.get('error');
  if (err) {
    return new NextResponse(`Google OAuth error: ${err}`, { status: 400 });
  }
  const state = req.nextUrl.searchParams.get('state');
  if (!consumeOAuthState(state)) {
    return new NextResponse('Invalid or expired OAuth state. Start again from /auth/google.', { status: 400 });
  }
  try {
    await ensureMongoHydrated();
    await saveCode(req.nextUrl.searchParams.get('code'));
    log('gmail_connected');
    await syncMongoNow();
    return new NextResponse('Gmail connected. You can close this tab.', { status: 200 });
  } catch (e) {
    return new NextResponse((e as Error).message, { status: 500 });
  }
}
