'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { allergenLabel } from '@/lib/guardrails';

type StampStatus = 'running' | 'done' | 'error';

type Stamp = {
  id: string;
  name: string;
  title: string;
  status: StampStatus;
  input: unknown;
  output: unknown;
  summary: string;
};

type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  stamps: Stamp[];
  streaming?: boolean;
};

type CartItem = {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  allergens: string[];
  veg_type: string;
  jain_friendly: boolean;
  allowed: boolean;
  blocked_reason?: string | null;
  spice_level?: number;
};

type Cart = {
  items: CartItem[];
  restaurant: { id: string; name: string; cuisine: string; open_now: boolean; open_hours: string; eta_minutes: number | null } | null;
  total: number;
  eta_minutes: number | null;
  budget: number;
  over_budget: boolean;
  high_value: boolean;
  item_count: number;
  city: string;
  address: string;
};

type Pending = {
  confirmation_id: string;
  total: number;
  eta_minutes: number;
  expires_at: string;
  expires_in_minutes: number;
};

type OrderItem = {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  allergens?: string[] | null;
  veg_type?: string | null;
};

type TimelineStep = { status: string; at: string; done: boolean; current: boolean };

type Order = {
  id: string;
  status: string;
  placed_at: string;
  cancelled_at: string | null;
  restaurant: { id: string; name: string };
  items: OrderItem[];
  total: number;
  eta_minutes: number;
  deliver_to: string;
  city: string;
  can_cancel: boolean;
  timeline: TimelineStep[];
};

type User = {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  diet: string;
  allergens: string[];
  budget: number;
};

type Usual = {
  dish_id: string;
  name: string;
  quantity: number;
  restaurant: { id: string; name: string };
  times_ordered: number;
};

type LiveState = 'off' | 'live' | 'reconnecting';

const STARTERS = [
  'Something spicy under ₹300 that arrives in 30 minutes, no peanuts. I am vegetarian.',
  'Get me a light Jain lunch.',
  'Chicken biryani for two.',
  'A dessert under ₹150.',
];

const DIET_LABEL: Record<string, string> = {
  veg: 'VEG',
  jain: 'JAIN',
  eggetarian: 'EGGETARIAN',
  nonveg: 'NON-VEG',
};

const LIFECYCLE = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const LIFECYCLE_LABEL: Record<string, string> = {
  PLACED: 'Placed',
  ACCEPTED: 'Accepted',
  PREPARING: 'Preparing',
  OUT_FOR_DELIVERY: 'On the way',
  DELIVERED: 'Delivered',
};

function formatIst(iso: string | null | undefined): string {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

function dietChipClass(diet: string): string {
  return diet === 'nonveg' ? 'chip chip-nonveg' : 'chip chip-veg';
}

function dietDot(item: { veg_type?: string | null }): 'veg' | 'egg' | 'nonveg' {
  if (item.veg_type === 'egg') return 'egg';
  if (item.veg_type === 'nonveg') return 'nonveg';
  return 'veg';
}

/** Sharp torn/zig-zag receipt edge drawn as a repeated polygon. */
const TORN_POLYGON = `polygon(${Array.from({ length: 41 }, (_, i) => `${(i * 2.5).toFixed(1)}% ${i % 2 === 0 ? '0%' : '100%'}`).join(', ')})`;

export default function GenieClient() {
  const [user, setUser] = useState<User | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [usual, setUsual] = useState<Usual | null>(null);
  const [live, setLive] = useState<LiveState>('off');
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [sending, setSending] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [openStamps, setOpenStamps] = useState<Record<string, boolean>>({});
  const [orderBusy, setOrderBusy] = useState(false);
  const [ticketPrinting, setTicketPrinting] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const previousTicketQuantitiesRef = useRef<Map<string, number> | null>(null);
  const printTimerRef = useRef<number | null>(null);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/chat', { credentials: 'same-origin', cache: 'no-store' });
      if (res.status === 401) {
        setUnauthorized(true);
        setUser(null);
        return;
      }
      if (!res.ok) throw new Error(`Could not load your chat (HTTP ${res.status}).`);
      const data = await res.json();
      setUnauthorized(false);
      setUser(data.user);
      setMessages(
        (data.messages ?? []).map((m: any) => ({
          id: m.id,
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: m.content ?? '',
          stamps: (m.stamps ?? []).map((s: any) => ({ ...s, status: s.status === 'error' ? 'error' : 'done' })),
        })),
      );
      setCart(data.cart ?? null);
      setOrders(data.orders ?? []);
      setPending(data.pending ?? null);
      setUsual(data.usual ?? null);
    } catch (err) {
      setError((err as Error).message || 'Something went wrong while loading.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitial();
  }, [loadInitial]);

  const refreshOrders = useCallback(async () => {
    try {
      const res = await fetch('/api/orders', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      setOrders(data.orders ?? []);
    } catch {
      // Refresh is best-effort; the ticket keeps showing the last known status.
    }
  }, []);

  const latestOrderForLive = orders[0] ?? null;
  const liveOrderId =
    latestOrderForLive && latestOrderForLive.status !== 'DELIVERED' && latestOrderForLive.status !== 'CANCELLED'
      ? latestOrderForLive.id
      : null;

  // Live order tracking: Server-Sent Events (push every status change) with automatic
  // reconnect, and a polling fallback if the stream keeps failing.
  useEffect(() => {
    if (!liveOrderId) {
      setLive('off');
      return;
    }
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
      setLive('off');
      const timer = window.setInterval(refreshOrders, 5000);
      return () => window.clearInterval(timer);
    }

    let stopped = false;
    let source: EventSource | null = null;
    let errors = 0;
    let pollTimer: number | null = null;
    let retryTimer: number | null = null;

    const startPolling = () => {
      if (pollTimer != null) return;
      pollTimer = window.setInterval(() => void refreshOrders(), 5000);
    };
    const stopPolling = () => {
      if (pollTimer == null) return;
      window.clearInterval(pollTimer);
      pollTimer = null;
    };

    const connect = () => {
      if (stopped) return;
      source = new EventSource(`/api/orders/stream?order_id=${encodeURIComponent(liveOrderId)}`);
      source.addEventListener('hello', () => {
        errors = 0;
        stopPolling();
        setLive('live');
      });
      source.addEventListener('order', (event) => {
        errors = 0;
        setLive('live');
        try {
          const data = JSON.parse((event as MessageEvent).data) as { order?: Order; orders?: Order[] };
          if (Array.isArray(data.orders) && data.orders.length > 0) {
            setOrders((prev) => {
              const byId = new Map(prev.map((o) => [o.id, o]));
              for (const o of data.orders as Order[]) byId.set(o.id, o);
              return [...byId.values()].sort((a, b) => (a.placed_at < b.placed_at ? 1 : -1));
            });
          } else if (data.order) {
            const updated = data.order;
            setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
          }
        } catch {
          // Ignore a malformed event; the next one will be clean.
        }
      });
      source.addEventListener('done', (event) => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as { order_id?: string; status?: string };
          if (data.order_id && data.status) {
            setOrders((prev) =>
              prev.map((o) =>
                o.id === data.order_id ? { ...o, status: data.status as string, can_cancel: false } : o,
              ),
            );
          }
        } catch {
          // ignore
        }
        source?.close();
        source = null;
        setLive('off');
        // Pull the final server view (timeline, can_cancel) once the order reaches a terminal state.
        void refreshOrders();
      });
      source.addEventListener('reconnect', () => {
        // The server rotates the stream before the function timeout; EventSource reconnects.
        setLive('reconnecting');
      });
      source.onerror = () => {
        errors += 1;
        setLive('reconnecting');
        if (errors >= 3) {
          source?.close();
          source = null;
          startPolling();
          // Try SSE again shortly; the browser's normal retry also keeps running.
          retryTimer = window.setTimeout(() => {
            retryTimer = null;
            if (!stopped) {
              errors = 0;
              connect();
            }
          }, 15000);
        }
      };
    };

    connect();
    return () => {
      stopped = true;
      source?.close();
      stopPolling();
      if (retryTimer != null) window.clearTimeout(retryTimer);
    };
  }, [liveOrderId, refreshOrders]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending]);

  // Escape closes the mobile ticket sheet.
  useEffect(() => {
    if (!sheetOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSheetOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheetOpen]);

  const sendMessage = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || sending) return;
      setSending(true);
      setError(null);
      setInput('');
      setSheetOpen(false);
      const userId = `local-u-${Date.now()}`;
      const assistantId = `local-a-${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        { id: userId, role: 'user', content: text, stamps: [] },
        { id: assistantId, role: 'assistant', content: '', stamps: [], streaming: true },
      ]);

      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ message: text }),
        });
        if (res.status === 401) {
          setUnauthorized(true);
          setMessages((prev) => prev.filter((m) => m.id !== assistantId));
          return;
        }
        if (!res.ok || !res.body) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || `The kitchen did not answer (HTTP ${res.status}).`);
        }

        const patchAssistant = (updater: (m: ChatMessage) => ChatMessage) => {
          setMessages((prev) => prev.map((m) => (m.id === assistantId ? updater(m) : m)));
        };

        let finished = false;
        const handleEvent = (event: any) => {
          if (!event || typeof event !== 'object') return;
          if (event.type === 'delta' && typeof event.text === 'string') {
            patchAssistant((m) => ({ ...m, content: m.content + event.text }));
          } else if (event.type === 'tool_start' && event.stamp) {
            // A readable live trace while the tool runs, e.g. "Search restaurants…".
            const title = typeof event.stamp.title === 'string' && event.stamp.title ? event.stamp.title : 'Working';
            const stamp: Stamp = { ...event.stamp, status: 'running', summary: `${title}…` };
            patchAssistant((m) => ({ ...m, stamps: [...m.stamps, stamp] }));
          } else if (event.type === 'tool_end' && event.stamp) {
            const stamp: Stamp = { ...event.stamp };
            patchAssistant((m) => {
              const exists = m.stamps.some((s) => s.id === stamp.id);
              return {
                ...m,
                stamps: exists ? m.stamps.map((s) => (s.id === stamp.id ? stamp : s)) : [...m.stamps, stamp],
              };
            });
          } else if (event.type === 'final') {
            finished = true;
            setCart(event.cart ?? null);
            setOrders(event.orders ?? []);
            setPending(event.pending ?? null);
            if (event.user) setUser(event.user);
            if (event.error) setError(String(event.error));
            patchAssistant((m) => ({
              ...m,
              content: event.content || m.content || 'Done.',
              stamps: event.stamps ?? m.stamps,
              streaming: false,
            }));
          } else if (event.type === 'error') {
            setError(String(event.message ?? 'Something went wrong.'));
          }
        };

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newline = buffer.indexOf('\n');
          while (newline !== -1) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            if (line) {
              try {
                handleEvent(JSON.parse(line));
              } catch {
                // Ignore a malformed event line; the stream continues.
              }
            }
            newline = buffer.indexOf('\n');
          }
        }
        const tail = buffer.trim();
        if (tail) {
          try {
            handleEvent(JSON.parse(tail));
          } catch {
            // ignore trailing partial line
          }
        }
        if (!finished) {
          patchAssistant((m) => ({
            ...m,
            content: m.content || 'The connection ended early. Please try again.',
            streaming: false,
          }));
          setError('The connection ended before Genie finished replying.');
        }
      } catch (err) {
        const message = (err as Error).message || 'Could not reach Genie. Please try again.';
        setError(message);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: m.content || 'Sorry — I could not finish that. Please try again.', streaming: false }
              : m,
          ),
        );
      } finally {
        setSending(false);
        textareaRef.current?.focus();
      }
    },
    [sending],
  );

  const cancelLatestOrder = useCallback(async () => {
    const latest = orders[0];
    if (!latest) return;
    setOrderBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(latest.id)}/cancel`, {
        method: 'POST',
        credentials: 'same-origin',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const reason = typeof data.error === 'string' ? data.error : data.error?.reason;
        setError(reason || 'That order could not be cancelled.');
      }
    } catch (err) {
      setError((err as Error).message || 'That order could not be cancelled.');
    } finally {
      await refreshOrders();
      setOrderBusy(false);
    }
  }, [orders, refreshOrders]);

  const latestOrder = orders[0] ?? null;
  const cartItems = cart?.items ?? [];
  const showingOrder = cartItems.length === 0 && Boolean(latestOrder);
  const ticketItems: Array<{
    key: string;
    name: string;
    quantity: number;
    lineTotal: number;
    unitPrice: number;
    allergens?: string[] | null;
    veg_type?: string | null;
  }> = showingOrder && latestOrder
    ? latestOrder.items.map((i) => ({
        key: i.dish_id,
        name: i.name,
        quantity: i.quantity,
        lineTotal: i.line_total,
        unitPrice: i.unit_price,
        allergens: i.allergens,
        veg_type: i.veg_type,
      }))
    : cartItems.map((i) => ({
        key: i.dish_id,
        name: i.name,
        quantity: i.quantity,
        lineTotal: i.line_total,
        unitPrice: i.unit_price,
        allergens: i.allergens,
        veg_type: i.veg_type,
      }));
  const ticketTotal = showingOrder && latestOrder ? latestOrder.total : (cart?.total ?? 0);
  const ticketEta = showingOrder && latestOrder ? latestOrder.eta_minutes : (cart?.eta_minutes ?? null);
  const ticketRestaurant = showingOrder && latestOrder ? latestOrder.restaurant.name : (cart?.restaurant?.name ?? null);
  const hasTicketItems = ticketItems.length > 0;
  const canConfirm = Boolean(pending && pending.total > 0 && cartItems.length > 0 && !sending);
  const totalItems = ticketItems.reduce((sum, i) => sum + i.quantity, 0);

  // Purely visual receipt feedback: animate only when cart quantities increase,
  // never when the initial cart is restored or an order clears it.
  useEffect(() => {
    const quantities = new Map(cartItems.map((item) => [item.dish_id, item.quantity]));
    const previous = previousTicketQuantitiesRef.current;
    previousTicketQuantitiesRef.current = quantities;
    if (!previous) return;
    const itemWasAdded = [...quantities].some(([id, quantity]) => quantity > (previous.get(id) ?? 0));
    if (!itemWasAdded) return;

    setTicketPrinting(true);
    if (printTimerRef.current !== null) window.clearTimeout(printTimerRef.current);
    printTimerRef.current = window.setTimeout(() => {
      setTicketPrinting(false);
      printTimerRef.current = null;
    }, 420);
    return () => {
      if (printTimerRef.current !== null) window.clearTimeout(printTimerRef.current);
      printTimerRef.current = null;
    };
  }, [cartItems]);

  return (
    <div className="genie-shell">
      <header className="topbar">
        <Link href="/" className="brand" aria-label="Twiggy Genie home">
          <span className="brand-mark" aria-hidden="true">
            TG
          </span>
          <span className="brand-name">Twiggy Genie</span>
          <span className="brand-tag">KITCHEN COUNTER</span>
        </Link>
        <nav className="topnav" aria-label="Account">
          <Link className="nav-link" href="/settings">
            Settings
          </Link>
          {user ? (
            <button
              type="button"
              className="nav-link nav-button"
              onClick={async () => {
                await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
                window.location.href = '/login';
              }}
            >
              Log out
            </button>
          ) : (
            <Link className="nav-link" href="/login">
              Log in
            </Link>
          )}
        </nav>
      </header>

      {loading ? (
        <main className="loading-wrap" aria-busy="true" aria-live="polite">
          <div className="loading-card">
            <span className="spinner" aria-hidden="true" />
            <p>Warming up the kitchen…</p>
            <div className="skeleton skeleton-line" />
            <div className="skeleton skeleton-line short" />
          </div>
        </main>
      ) : unauthorized ? (
        <main className="gate-wrap">
          <div className="gate-card">
            <p className="eyebrow">Members only</p>
            <h1>Log in to talk to Genie.</h1>
            <p className="muted">
              Your diet, allergens, city and budget are tied to your account, and every MCP token is personal.
            </p>
            <div className="gate-actions">
              <Link className="btn btn-chilli" href="/login">
                Log in
              </Link>
              <Link className="btn btn-ghost" href="/signup">
                Create an account
              </Link>
            </div>
          </div>
        </main>
      ) : (
        <main className="genie-grid">
          <section className="chat-panel" aria-label="Chat with Twiggy Genie">
            <div className="chat-head">
              <div>
                <p className="eyebrow">Chat</p>
                <h1 className="chat-title">What can Genie get you?</h1>
              </div>
              {user && (
                <div className="profile-chips" aria-label="Your dietary profile">
                  <span className={dietChipClass(user.diet)}>{DIET_LABEL[user.diet] ?? user.diet.toUpperCase()}</span>
                  {user.allergens.length === 0 ? (
                    <span className="chip chip-plain">No allergies</span>
                  ) : (
                    user.allergens.map((a) => (
                      <span key={a} className="chip chip-allergen">
                        No {allergenLabel(a)}
                      </span>
                    ))
                  )}
                  <span className="chip chip-plain">₹{user.budget} budget</span>
                  <span className="chip chip-plain">{user.city}</span>
                </div>
              )}
            </div>

            <div className="chat-scroll" ref={scrollRef} aria-live="polite" aria-relevant="additions text">
              {messages.length === 0 ? (
                <div className="empty-chat">
                  <div className="empty-stamp" aria-hidden="true">
                    FRESH
                  </div>
                  <h2>Tell Genie what you’re craving.</h2>
                  <p className="muted">
                    Genie checks every dish against your diet and allergens before anything goes in the cart.
                  </p>
                  <div className="starter-grid">
                    {STARTERS.map((starter) => (
                      <button
                        key={starter}
                        type="button"
                        className="starter"
                        onClick={() => {
                          setInput(starter);
                          textareaRef.current?.focus();
                        }}
                        disabled={sending}
                      >
                        {starter}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((message) => (
                  <article
                    key={message.id}
                    className={`msg-row ${message.role === 'user' ? 'from-user' : 'from-genie'}`}
                  >
                    {message.role === 'assistant' && (
                      <span className="genie-avatar" aria-hidden="true">
                        G
                      </span>
                    )}
                    <div className={`msg ${message.role === 'user' ? 'msg-user' : 'msg-genie'}`}>
                      {message.role === 'assistant' && message.stamps.length > 0 && (
                        <div className="stamps" aria-label="Tools Genie used">
                          {message.stamps.map((stamp) => {
                            const open = Boolean(openStamps[stamp.id]);
                            return (
                              <div key={stamp.id} className="stamp-unit">
                                <button
                                  type="button"
                                  className={`stamp stamp-${stamp.status}`}
                                  aria-expanded={open}
                                  aria-controls={`stamp-detail-${stamp.id}`}
                                  onClick={() =>
                                    setOpenStamps((prev) => ({ ...prev, [stamp.id]: !prev[stamp.id] }))
                                  }
                                >
                                  <span className="stamp-glyph" aria-hidden="true">
                                    {stamp.status === 'error' ? '×' : stamp.status === 'running' ? '…' : '✓'}
                                  </span>
                                  <span className="stamp-text">{stamp.summary || stamp.title}</span>
                                  <span className="stamp-chevron" aria-hidden="true">
                                    {open ? '−' : '+'}
                                  </span>
                                </button>
                                {open && (
                                  <div id={`stamp-detail-${stamp.id}`} className="stamp-detail">
                                    <StampDetail stamp={stamp} />
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {message.content ? (
                        <p className="msg-text">{message.content}</p>
                      ) : message.streaming ? (
                        <span className="typing" aria-label="Genie is typing">
                          <i />
                          <i />
                          <i />
                        </span>
                      ) : null}
                    </div>
                  </article>
                ))
              )}
            </div>

            {error && (
              <div className="error-banner" role="alert">
                <span>{error}</span>
                <button type="button" className="error-dismiss" onClick={() => setError(null)} aria-label="Dismiss error">
                  ×
                </button>
              </div>
            )}

            {usual && (
              <div className="usual-row">
                <button
                  type="button"
                  className="usual-btn"
                  onClick={() =>
                    sendMessage(
                      `Order my usual please: ${usual.quantity} × ${usual.name} from ${usual.restaurant.name}.`,
                    )
                  }
                  disabled={sending}
                >
                  <span className="usual-tag">Your usual</span>
                  <span className="usual-text">
                    {usual.quantity} × {usual.name} · {usual.restaurant.name}
                  </span>
                </button>
              </div>
            )}

            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input);
              }}
            >
              <label htmlFor="genie-input" className="sr-only">
                Message Twiggy Genie
              </label>
              <textarea
                id="genie-input"
                ref={textareaRef}
                className="composer-input"
                rows={2}
                maxLength={1000}
                placeholder={sending ? 'Genie is checking the kitchen…' : 'Ask for a dish, a cuisine or a budget…'}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendMessage(input);
                  }
                }}
                disabled={sending}
              />
              <button type="submit" className="btn btn-chilli composer-send" disabled={sending || !input.trim()}>
                {sending ? 'Sending…' : 'Send'}
              </button>
            </form>
          </section>

          <aside className={`ticket-wrap ${sheetOpen ? 'open' : ''}`} aria-label="Kitchen ticket">
            <div className="sheet-handle" aria-hidden="true" />
            <div className="sheet-topline">
              <span className="sheet-title">Your ticket</span>
              <button type="button" className="sheet-close" onClick={() => setSheetOpen(false)}>
                Close
              </button>
            </div>
            <div className="ticket-hanger" aria-hidden="true">
              <span className="ticket-hanger-bar" />
              <span className="ticket-clip" />
            </div>
            <div className={`ticket ${ticketPrinting ? 'ticket-printing' : ''}`} aria-live="polite">
              <div className="ticket-head">
                <div>
                  <p className="ticket-brand">TWIGGY GENIE</p>
                  <p className="ticket-sub">KITCHEN TICKET · {user?.city?.toUpperCase() ?? 'INDIA'}</p>
                </div>
                <div className="ticket-no">
                  <span>No.</span>
                  <strong>{showingOrder && latestOrder ? latestOrder.id.replace('ORD-', '') : 'PREVIEW'}</strong>
                </div>
              </div>

              {user && (
                <div className="ticket-chips">
                  <span className={dietChipClass(user.diet)}>{DIET_LABEL[user.diet] ?? user.diet}</span>
                  {user.allergens.map((a) => (
                    <span key={a} className="chip chip-allergen">
                      No {allergenLabel(a)}
                    </span>
                  ))}
                  <span className="chip chip-plain">Budget ₹{showingOrder ? user.budget : (cart?.budget ?? user.budget)}</span>
                </div>
              )}

              <div className="ticket-meta">
                <div>
                  <span>Deliver to</span>
                  <strong>{showingOrder && latestOrder ? latestOrder.deliver_to : (user?.address ?? '—')}</strong>
                </div>
                <div>
                  <span>Kitchen</span>
                  <strong>{ticketRestaurant ?? 'Not picked yet'}</strong>
                </div>
                <div className="ticket-meta-row">
                  <span>ETA</span>
                  <strong>{ticketEta != null && hasTicketItems ? `~${ticketEta} min` : '—'}</strong>
                  {pending && !showingOrder && (
                    <span className="ticket-expiry">confirm by {formatIst(pending.expires_at)} IST</span>
                  )}
                  {showingOrder && latestOrder && <span className="ticket-expiry">placed {formatIst(latestOrder.placed_at)} IST</span>}
                </div>
              </div>

              <div className="ticket-rule" aria-hidden="true" />

              {hasTicketItems ? (
                <ul className="ticket-items">
                  {ticketItems.map((item) => (
                    <li key={item.key} className="ticket-item">
                      <div className="ticket-item-top">
                        <span className={`dish-dot dish-dot-${dietDot(item)}`} aria-hidden="true" />
                        <span className="ticket-qty">{item.quantity}×</span>
                        <span className="ticket-item-name">{item.name}</span>
                        <span className="dotted-leader" aria-hidden="true" />
                        <span className="ticket-price">₹{item.lineTotal}</span>
                      </div>
                      <div className="ticket-item-sub">
                        {item.quantity > 1 && <span>₹{item.unitPrice} each</span>}
                        {Array.isArray(item.allergens) && (
                          <span>
                            {item.allergens.length === 0
                              ? 'no listed allergens'
                              : `contains ${item.allergens.map(allergenLabel).join(', ')}`}
                          </span>
                        )}
                        {item.veg_type && <span>{item.veg_type === 'veg' ? 'veg' : item.veg_type === 'egg' ? 'egg' : 'non-veg'}</span>}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="ticket-empty">
                  <p>Your ticket is empty.</p>
                  <p className="muted">Ask Genie for something good — items land here as soon as they’re safe-checked.</p>
                  <div className="empty-lines" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                </div>
              )}

              <div className="ticket-rule dotted" aria-hidden="true" />

              <div className="ticket-totals">
                <div className="ticket-total-row">
                  <span>Items</span>
                  <span>{totalItems}</span>
                </div>
                <div className="ticket-total-row">
                  <span>Delivery</span>
                  <span>Free</span>
                </div>
                <div className="ticket-grand">
                  <span>Total</span>
                  <span>₹{ticketTotal}</span>
                </div>
              </div>

              {showingOrder && latestOrder ? (
                <OrderBlock
                  order={latestOrder}
                  busy={orderBusy}
                  live={live}
                  onRefresh={refreshOrders}
                  onCancel={cancelLatestOrder}
                />
              ) : canConfirm && pending ? (
                <div className="confirm-block">
                  <button
                    type="button"
                    className="confirm-btn"
                    onClick={() => sendMessage('Yes, place my order.')}
                    disabled={sending}
                  >
                    {sending ? 'Placing…' : `Place order, ₹${pending.total}`}
                  </button>
                  <p className="confirm-note">
                    Single-use confirmation · expires {formatIst(pending.expires_at)} IST ({pending.expires_in_minutes} min)
                  </p>
                </div>
              ) : cartItems.length > 0 && (cart?.over_budget || cart?.high_value) ? (
                <div className="confirm-block">
                  <p className="confirm-warn">
                    {cart?.high_value
                      ? 'This total is above ₹2,000, so Genie needs you to confirm the larger amount before it can be placed.'
                      : `This total is above your ₹${cart?.budget} budget, so Genie needs your explicit OK before it can be placed.`}
                  </p>
                </div>
              ) : (
                <p className="ticket-footnote">All items are re-checked against your diet and allergens when you place the order.</p>
              )}

              {orders.length > 0 && (
                <details className="order-history">
                  <summary>
                    <span>Order history</span>
                    <span className="order-history-count">{orders.length}</span>
                  </summary>
                  <ol className="order-history-list">
                    {orders.map((order) => {
                      const statusLabel =
                        order.status === 'CANCELLED'
                          ? 'Cancelled'
                          : LIFECYCLE_LABEL[order.status] ?? order.status.replaceAll('_', ' ');
                      const statusClass =
                        order.status === 'CANCELLED'
                          ? 'history-status cancelled'
                          : order.status === 'DELIVERED'
                            ? 'history-status delivered'
                            : 'history-status';
                      return (
                        <li key={order.id} className="order-history-item">
                          <div className="order-history-top">
                            <strong>#{order.id.replace('ORD-', '')}</strong>
                            <span className={statusClass}>{statusLabel}</span>
                          </div>
                          <p>{order.restaurant.name}</p>
                          <div className="order-history-bottom">
                            <time dateTime={order.placed_at}>{formatIst(order.placed_at)} IST</time>
                            <strong>₹{order.total}</strong>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </details>
              )}

              <p className="ticket-thanks">*** THANK YOU · COOKED FRESH IN INDIA ***</p>
              <div className="torn-edge" style={{ clipPath: TORN_POLYGON }} aria-hidden="true" />
            </div>
          </aside>
        </main>
      )}

      {!loading && !unauthorized && (
        <button
          type="button"
          className={`mobile-ticket-bar ${sheetOpen ? 'hidden-bar' : ''}`}
          onClick={() => setSheetOpen(true)}
          aria-label={`Open kitchen ticket. ${totalItems} item${totalItems === 1 ? '' : 's'}, total ₹${ticketTotal}`}
        >
          <span className="mobile-ticket-left">
            <strong>Your ticket</strong>
            <span>
              {totalItems} item{totalItems === 1 ? '' : 's'} · ₹{ticketTotal}
            </span>
          </span>
          <span className="mobile-ticket-cta">{canConfirm ? `Place ₹${pending?.total}` : 'View'}</span>
        </button>
      )}
      {sheetOpen && <div className="sheet-backdrop" onClick={() => setSheetOpen(false)} aria-hidden="true" />}
    </div>
  );
}

function StampDetail({ stamp }: { stamp: Stamp }) {
  const out = stamp.output as any;
  const dishes = stamp.name === 'get_menu' && out?.ok && Array.isArray(out.dishes) ? out.dishes : null;
  const blocked = dishes ? dishes.filter((d: any) => !d.allowed) : [];
  return (
    <div className="stamp-detail-inner">
      <div className="stamp-io">
        <span className="io-label">Input</span>
        <pre>{JSON.stringify(stamp.input ?? {}, null, 2)}</pre>
      </div>
      {stamp.status === 'running' && <p className="muted">Still running…</p>}
      {blocked.length > 0 && (
        <div className="blocked-list">
          <span className="io-label">Blocked for your profile ({blocked.length})</span>
          <ul>
            {blocked.slice(0, 6).map((d: any) => (
              <li key={d.id}>
                <strong>{d.name}</strong> — {d.blocked_reason}
              </li>
            ))}
          </ul>
          {blocked.length > 6 && <p className="muted">+{blocked.length - 6} more blocked dishes in the raw output below.</p>}
        </div>
      )}
      {stamp.output != null && (
        <div className="stamp-io">
          <span className="io-label">Output</span>
          <pre>{JSON.stringify(stamp.output, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}

function OrderBlock({
  order,
  busy,
  live,
  onRefresh,
  onCancel,
}: {
  order: Order;
  busy: boolean;
  live: LiveState;
  onRefresh: () => void;
  onCancel: () => void;
}) {
  const cancelled = order.status === 'CANCELLED';
  const delivered = order.status === 'DELIVERED';
  const statusIndex = Math.max(0, LIFECYCLE.indexOf(order.status));
  const scooterPosition = 4 + (statusIndex / (LIFECYCLE.length - 1)) * 92;
  return (
    <div className="order-block">
      <div className={`ink-stamp ${cancelled ? 'cancelled' : 'placed'}`} aria-label={cancelled ? 'Order cancelled' : 'Order placed'}>
        {cancelled ? 'CANCELLED' : 'PLACED'}
      </div>
      <div className="order-status-line">
        <span>Order</span>
        <strong>{order.id}</strong>
        <span className={`status-pill ${cancelled ? 'status-cancelled' : ''}`}>{order.status.replace(/_/g, ' ')}</span>
      </div>
      {cancelled ? (
        <p className="cancelled-note">Cancelled {formatIst(order.cancelled_at)} IST. Nothing will be delivered.</p>
      ) : (
        <ol className="rail" aria-label="Order lifecycle">
          <li className="scooter-marker" style={{ left: `${scooterPosition}%` }} aria-hidden="true">
            <svg viewBox="0 0 32 24" focusable="false">
              <path d="M5 14h12l-3-7h-4l-2 4H5z" fill="currentColor" />
              <path d="M17 14h9l-3-5h-5l-2 5Z" fill="currentColor" />
              <path d="M4 14h23M8 14l-2 4m16-4 3 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <circle cx="8" cy="19" r="3" fill="var(--paper)" stroke="currentColor" strokeWidth="2" />
              <circle cx="23" cy="19" r="3" fill="var(--paper)" stroke="currentColor" strokeWidth="2" />
              <path d="M18 8h3l2 2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </li>
          {LIFECYCLE.map((step) => {
            const entry = order.timeline.find((t) => t.status === step);
            const done = Boolean(entry?.done);
            const current = entry?.current || step === order.status;
            return (
              <li
                key={step}
                className={`rail-step ${done ? 'done' : ''} ${current ? 'current' : ''}`}
                aria-current={current ? 'step' : undefined}
              >
                <span className="rail-dot" aria-hidden="true" />
                <span className="rail-label">{LIFECYCLE_LABEL[step] ?? step}</span>
              </li>
            );
          })}
        </ol>
      )}
      <div className="order-actions">
        {!cancelled && !delivered && live !== 'off' && (
          <span className={`live-note ${live === 'live' ? 'is-live' : 'is-retry'}`} role="status">
            <i className="live-dot" aria-hidden="true" />
            {live === 'live' ? 'Live updates' : 'Reconnecting…'}
          </span>
        )}
        <button type="button" className="mini-btn" onClick={onRefresh} disabled={busy}>
          Refresh status
        </button>
        {order.can_cancel && (
          <button type="button" className="mini-btn mini-btn-danger" onClick={onCancel} disabled={busy}>
            {busy ? 'Cancelling…' : 'Cancel order'}
          </button>
        )}
      </div>
      {order.can_cancel && (
        <p className="order-hint">You can cancel for 2 minutes after placing, before the kitchen starts preparing.</p>
      )}
    </div>
  );
}
