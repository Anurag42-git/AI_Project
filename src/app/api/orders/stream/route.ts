import { getUserFromRequest } from '@/lib/auth';
import { listOrders } from '@/lib/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const TICK_MS = 1500;
const HEARTBEAT_MS = 10_000;
/** Close before the platform's 60 s function limit; EventSource reconnects automatically. */
const MAX_STREAM_MS = 50_000;

type StreamOrder = Record<string, unknown> & { id: string; status: string; can_cancel: boolean };

/**
 * Live order tracking over Server-Sent Events.
 *
 * GET /api/orders/stream            -> tracks the user's latest order
 * GET /api/orders/stream?order_id=  -> tracks one specific order
 *
 * Events: `hello` (connected), `order` (status/timeline changed; data = {order, orders}),
 * `done` (DELIVERED or CANCELLED; the client closes), `reconnect` (stream rotated at the
 * 50 s limit; the browser reconnects on its own using the `retry:` hint).
 * The status itself is derived from placed_at inside the service on every tick.
 */
export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) {
    return new Response(JSON.stringify({ error: 'Log in first.' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    });
  }

  const wantedId = new URL(req.url).searchParams.get('order_id');
  const encoder = new TextEncoder();

  let interval: ReturnType<typeof setInterval> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let lifetime: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  let lastKey = '';

  const cleanup = () => {
    if (interval) clearInterval(interval);
    if (heartbeat) clearInterval(heartbeat);
    if (lifetime) clearTimeout(lifetime);
    interval = null;
    heartbeat = null;
    lifetime = null;
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const stop = () => {
        if (closed) return;
        closed = true;
        cleanup();
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      };
      const write = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          stop();
        }
      };

      // Ask the browser to reconnect after 2 s if this stream ever drops.
      write('retry: 2000\n\n');
      write(`event: hello\ndata: ${JSON.stringify({ order_id: wantedId })}\n\n`);

      const tick = async () => {
        if (closed) return;
        try {
          const result = await listOrders(user.id);
          if (!result.ok) return;
          const orders = ((result as { orders?: StreamOrder[] }).orders ?? []) as StreamOrder[];
          const order = wantedId ? orders.find((o) => o.id === wantedId) : orders[0];
          if (!order) {
            if (lastKey !== 'none') {
              lastKey = 'none';
              write('event: none\ndata: {}\n\n');
            }
            return;
          }
          const key = `${order.id}|${order.status}|${order.can_cancel}`;
          if (key !== lastKey) {
            lastKey = key;
            write(`id: ${key}\nevent: order\ndata: ${JSON.stringify({ order, orders })}\n\n`);
          }
          if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
            write(`event: done\ndata: ${JSON.stringify({ order_id: order.id, status: order.status })}\n\n`);
            stop();
          }
        } catch {
          // Transient database error: leave the stream open, the next tick retries.
        }
      };

      void tick();
      interval = setInterval(() => void tick(), TICK_MS);
      heartbeat = setInterval(() => write(': ping\n\n'), HEARTBEAT_MS);
      lifetime = setTimeout(() => {
        write('event: reconnect\ndata: {}\n\n');
        stop();
      }, MAX_STREAM_MS);
      req.signal.addEventListener('abort', stop);
    },
    cancel() {
      closed = true;
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
}
