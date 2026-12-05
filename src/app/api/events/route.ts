import { NextRequest } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { bus, type RealtimeEvent } from '@/lib/events';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };

      send(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: new Date().toISOString() })}\n\n`);

      const onEvent = (evt: RealtimeEvent) => {
        send(`event: ${evt.type}\nid: ${evt.id}\ndata: ${JSON.stringify(evt)}\n\n`);
      };
      bus.on('event', onEvent);

      const heartbeat = setInterval(() => send(': keepalive\n\n'), 25_000);
      heartbeat.unref();

      cleanup = () => {
        clearInterval(heartbeat);
        bus.off('event', onEvent);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      req.signal.addEventListener('abort', cleanup);
    },
    cancel() {
      cleanup();
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    }
  });
}
