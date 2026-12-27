/** All opening-hours decisions are made in India Standard Time, regardless of server timezone. */
export function istMinutes(date: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return hour * 60 + minute;
}

export function parseOpenHours(hours: string): { start: number; end: number } | null {
  const match = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec((hours ?? '').trim());
  if (!match) return null;
  const [sh, sm, eh, em] = match.slice(1).map(Number);
  if (sh > 23 || eh > 24 || sm > 59 || em > 59) return null;
  return { start: sh * 60 + sm, end: eh * 60 + em };
}

/** Handles overnight windows such as 18:00-02:00. Unknown formats are treated as closed. */
export function isWithinOpenHours(hours: string, date: Date = new Date()): boolean {
  const window = parseOpenHours(hours);
  if (!window) return false;
  const now = istMinutes(date);
  if (window.start === window.end) return true;
  if (window.end > window.start) return now >= window.start && now < window.end;
  return now >= window.start || now < window.end;
}

/** A restaurant is open only if the dataset flag is true AND IST clock is inside open_hours. */
export function isRestaurantOpenNow(
  r: { isOpen: boolean; openHours: string },
  date: Date = new Date(),
): boolean {
  return r.isOpen === true && isWithinOpenHours(r.openHours, date);
}

/** Order lifecycle slots (in seconds after placed_at). Derivation keeps serverless stateless. */
export const ORDER_STEPS = [
  { status: 'PLACED', atSeconds: 0 },
  { status: 'ACCEPTED', atSeconds: 45 },
  { status: 'PREPARING', atSeconds: 120 },
  { status: 'OUT_FOR_DELIVERY', atSeconds: 300 },
  { status: 'DELIVERED', atSeconds: 900 },
] as const;

export type OrderStatus =
  | (typeof ORDER_STEPS)[number]['status']
  | 'CANCELLED';

/** Cancel is allowed only before the kitchen starts preparing (first 120 seconds). */
export const CANCEL_DEADLINE_SECONDS = 120;

export function deriveOrderStatus(
  placedAt: Date | string,
  cancelledAt: Date | string | null,
  now: Date = new Date(),
): OrderStatus {
  if (cancelledAt) return 'CANCELLED';
  const elapsed = (now.getTime() - new Date(placedAt).getTime()) / 1000;
  let status: OrderStatus = 'PLACED';
  for (const step of ORDER_STEPS) {
    if (elapsed >= step.atSeconds) status = step.status;
  }
  return status;
}
