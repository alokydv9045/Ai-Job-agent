import { NextRequest, NextResponse } from 'next/server';
import { tokensMatch, issueOAuthState } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { authUrl } from '@/services/gmail';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const limited = checkRateLimit(req, 20);
  if (limited) return limited;

  const t = req.nextUrl.searchParams.get('t');
  if (!tokensMatch(t, process.env.ADMIN_TOKEN)) {
    return new NextResponse('Unauthorized: provide ?t=ADMIN_TOKEN', { status: 401 });
  }
  const state = issueOAuthState();
  return NextResponse.redirect(authUrl(state));
}
