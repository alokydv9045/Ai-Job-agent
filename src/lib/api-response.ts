import { NextResponse } from 'next/server';
import type { PageMeta } from './db';

export interface ApiEnvelope<T = unknown> {
  success: boolean;
  message: string;
  data: T | null;
  meta: PageMeta | null;
}

export function ok<T>(data: T, message = 'OK', meta: PageMeta | null = null, status = 200) {
  return NextResponse.json<ApiEnvelope<T>>(
    { success: true, message, data, meta },
    { status }
  );
}

export function fail(status: number, message: string) {
  return NextResponse.json<ApiEnvelope<null>>(
    { success: false, message, data: null, meta: null },
    { status }
  );
}

export function parseId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}
