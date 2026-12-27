import { NextResponse } from 'next/server';
import { asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { runAgentTurn, type AgentEvent } from '@/lib/agent';
import { getUserFromRequest, publicUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { conversations, messages } from '@/lib/db/schema';
import { isExplicitYes } from '@/lib/guardrails';
import {
  getCart,
  getPendingPreview,
  getUsualOrder,
  listOrders,
  pendingConfirmationIsValid,
  previewOrder,
  viewCart,
} from '@/lib/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type ConversationRow = typeof conversations.$inferSelect;

async function ensureConversation(userId: string): Promise<ConversationRow> {
  const db = getDb();
  const existing = await db.select().from(conversations).where(eq(conversations.userId, userId)).limit(1);
  if (existing[0]) return existing[0];
  // Concurrent first requests race here; the unique(user_id) constraint makes one insert win.
  await db.insert(conversations).values({ userId }).onConflictDoNothing({ target: conversations.userId });
  const [row] = await db.select().from(conversations).where(eq(conversations.userId, userId)).limit(1);
  return row;
}

function summarizeCart(cartResult: Awaited<ReturnType<typeof viewCart>>, budget: number): string {
  if (!cartResult.ok) return 'Cart unavailable.';
  const cart = cartResult as unknown as {
    restaurant: { name: string } | null;
    items: Array<{ name: string; quantity: number; unit_price: number; line_total: number }>;
    total: number;
    eta_minutes: number | null;
    over_budget: boolean;
    high_value: boolean;
  };
  if (!cart.restaurant || cart.items.length === 0) return 'Empty.';
  const lines = cart.items.map((i) => `${i.quantity} × ${i.name} (₹${i.unit_price} each, ₹${i.line_total})`);
  return (
    `${cart.restaurant.name}: ${lines.join('; ')}. Total ₹${cart.total}, ETA ${cart.eta_minutes ?? '?'} min. ` +
    `Budget ₹${budget}${cart.over_budget ? ' (over budget)' : ''}${cart.high_value ? ' (above ₹2,000)' : ''}.`
  );
}

async function statePayload(userId: string, pendingId: string | null) {
  const [cart, orders, pending] = await Promise.all([
    getCart(userId),
    listOrders(userId),
    getPendingPreview(userId, pendingId),
  ]);
  return {
    cart: cart.ok ? cart : null,
    orders: orders.ok ? (orders as { orders?: unknown[] }).orders ?? [] : [],
    pending,
  };
}

export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Log in first.' }, { status: 401 });

  const conv = await ensureConversation(user.id);
  const db = getDb();
  const history = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, conv.id))
    .orderBy(asc(messages.createdAt))
    .limit(60);
  const pendingId = conv.awaitingConfirmation ? conv.pendingConfirmationId : null;
  const [state, usual] = await Promise.all([statePayload(user.id, pendingId), getUsualOrder(user.id)]);

  return NextResponse.json({
    ok: true,
    user: publicUser(user),
    messages: history.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      stamps: m.stamps,
      created_at: m.createdAt,
    })),
    cart: state.cart,
    orders: state.orders,
    pending: state.pending,
    usual,
  });
}

const bodySchema = z.object({ message: z.string().trim().min(1).max(1000) });

export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Log in first.' }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Send JSON like {"message":"..."}.' }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Message must be 1-1000 characters.' }, { status: 400 });
  }
  const message = parsed.data.message;

  const db = getDb();
  const conv = await ensureConversation(user.id);

  // ---------------------------------------------------------------- server gate
  // place_order is only offered to the model when the user's message in THIS turn
  // is an explicit yes AND the stored preview is still valid for the current cart.
  let gateOpen = false;
  const pendingTotalBefore = conv.awaitingConfirmation
    ? (await getPendingPreview(user.id, conv.pendingConfirmationId))?.total ?? null
    : null;
  if (conv.awaitingConfirmation && conv.pendingConfirmationId && isExplicitYes(message)) {
    gateOpen = await pendingConfirmationIsValid(user.id, conv.pendingConfirmationId);
  }
  if (!gateOpen) {
    await db
      .update(conversations)
      .set({ awaitingConfirmation: false, pendingConfirmationId: null, updatedAt: new Date() })
      .where(eq(conversations.id, conv.id));
  }

  const priorHistory = await db
    .select({ role: messages.role, content: messages.content })
    .from(messages)
    .where(eq(messages.conversationId, conv.id))
    .orderBy(desc(messages.createdAt))
    .limit(14);
  const history = priorHistory
    .reverse()
    .filter((m) => m.content.trim().length > 0)
    .map((m) => ({ role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const), content: m.content }));

  await db.insert(messages).values({ conversationId: conv.id, role: 'user', content: message });

  const cartBefore = await viewCart(user.id);
  const cartSummary = summarizeCart(cartBefore, user.budget);

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: AgentEvent) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          // Client disconnected; the turn still completes and is saved.
        }
      };

      try {
        const turn = await runAgentTurn({
          user,
          history,
          message,
          gateOpen,
          pendingConfirmationId: conv.pendingConfirmationId,
          pendingTotal: pendingTotalBefore,
          cartSummary,
          emit: (event) => {
            if (event.type === 'delta' || event.type === 'tool_start' || event.type === 'tool_end') send(event);
          },
        });

        // ------------------------------------------------------ save assistant turn
        if (turn.text || turn.stamps.length > 0) {
          await db.insert(messages).values({
            conversationId: conv.id,
            role: 'assistant',
            content: turn.text,
            stamps: turn.stamps,
          });
        }

        // ------------------------------------------- decide the next pending preview
        let awaiting = false;
        let pendingId: string | null = null;
        if (!turn.orderPlaced) {
          let candidate: string | null = null;
          if (turn.mintedConfirmationId && (await getPendingPreview(user.id, turn.mintedConfirmationId))) {
            candidate = turn.mintedConfirmationId;
          } else if (conv.pendingConfirmationId && (await getPendingPreview(user.id, conv.pendingConfirmationId))) {
            candidate = conv.pendingConfirmationId;
          }
          if (!candidate) {
            // Safety net: if the model put items in the cart but did not preview them, mint one now.
            const preview = await previewOrder(user.id, {});
            if (preview.ok) candidate = (preview as unknown as { confirmation_id: string }).confirmation_id;
          }
          if (candidate) {
            awaiting = true;
            pendingId = candidate;
          }
        }

        await db
          .update(conversations)
          .set({ awaitingConfirmation: awaiting, pendingConfirmationId: pendingId, updatedAt: new Date() })
          .where(eq(conversations.id, conv.id));

        const state = await statePayload(user.id, pendingId);
        send({
          type: 'final',
          content: turn.text,
          stamps: turn.stamps,
          usage: turn.usage,
          order_placed: turn.orderPlaced,
          error: turn.error,
          user: publicUser(user),
          ...state,
        });
      } catch (err) {
        console.error('[api/chat] turn failed', err);
        send({ type: 'error', message: 'Something went wrong finishing that message. Please try again.' });
        try {
          const state = await statePayload(user.id, null);
          send({
            type: 'final',
            content: 'Sorry, something went wrong. Please try again.',
            stamps: [],
            usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
            order_placed: false,
            error: 'server_error',
            user: publicUser(user),
            ...state,
          });
        } catch {
          // If even state loading fails, the error event is enough.
        }
      } finally {
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    },
  });
}
