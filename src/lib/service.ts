import { randomBytes } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { getDb, type Db } from '@/lib/db';
import {
  cartItems,
  confirmations,
  dishes,
  orders,
  restaurants,
  users,
  type OrderItem,
} from '@/lib/db/schema';
import { fail, ok, type ToolResult } from '@/lib/errors';
import {
  CITY_CENTERS,
  etaMinutes,
  haversineKm,
  normalizeCity,
} from '@/lib/geo';
import {
  checkDish,
  checkTotal,
  normalizeAllergens,
  type Diet,
  type SafetyProfile,
} from '@/lib/guardrails';
import { sanitizeName, sanitizeText } from '@/lib/sanitize';
import {
  CANCEL_DEADLINE_SECONDS,
  ORDER_STEPS,
  deriveOrderStatus,
  isRestaurantOpenNow,
} from '@/lib/time';

type UserRow = typeof users.$inferSelect;
type RestaurantRow = typeof restaurants.$inferSelect;
type DishRow = typeof dishes.$inferSelect;
type OrderRow = typeof orders.$inferSelect;

export const CONFIRMATION_TTL_MINUTES = 10;
export const HIGH_VALUE_LIMIT = 2000;
export const MAX_QTY_PER_DISH = 20;

function conn() {
  return getDb();
}

function profileOf(user: UserRow): SafetyProfile {
  return { diet: user.diet as Diet, allergens: normalizeAllergens(user.allergens) };
}

async function getUser(userId: string, db: Db = conn()): Promise<UserRow | null> {
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return rows[0] ?? null;
}

function openNow(r: RestaurantRow, now: Date = new Date()): boolean {
  return isRestaurantOpenNow({ isOpen: r.isOpen, openHours: r.openHours }, now);
}

function publicRestaurant(r: RestaurantRow, now: Date = new Date()) {
  return {
    id: r.id,
    name: sanitizeName(r.name),
    city: r.city,
    cuisine: r.cuisine,
    rating: r.rating,
    price_band: r.priceBand,
    open_hours: r.openHours,
    open_now: openNow(r, now),
    // Prompt-injection sentences are stripped here, before any text reaches a model or client.
    description: sanitizeText(r.description),
  };
}

function safeDishName(d: DishRow): string {
  return sanitizeName(d.name);
}

function checkDishRow(d: DishRow, profile: SafetyProfile) {
  return checkDish(
    {
      name: safeDishName(d),
      vegType: d.vegType,
      jainFriendly: d.jainFriendly,
      allergens: d.allergens,
    },
    profile,
  );
}

type CartRow = { quantity: number; dish: DishRow; restaurant: RestaurantRow };

async function loadCartRows(userId: string, db: Db = conn()): Promise<CartRow[]> {
  return db
    .select({ quantity: cartItems.quantity, dish: dishes, restaurant: restaurants })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .innerJoin(restaurants, eq(cartItems.restaurantId, restaurants.id))
    .where(eq(cartItems.userId, userId))
    .orderBy(asc(cartItems.addedAt));
}

/** Stable hash of restaurant + dish ids + quantities + current prices. */
export function hashCart(restaurantId: string, items: { dishId: string; quantity: number; price: number }[]): string {
  const parts = [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => `${i.dishId}:${i.quantity}:${i.price}`);
  return `${restaurantId}|${parts.join(',')}`;
}

function buildCart(rows: CartRow[], user: UserRow, now: Date = new Date()) {
  const profile = profileOf(user);
  const restaurant = rows[0]?.restaurant ?? null;
  const distanceKm = restaurant
    ? haversineKm(user.lat, user.lng, restaurant.lat, restaurant.lng)
    : 0;

  let total = 0;
  let maxEta = 0;
  const items = rows.map(({ quantity, dish, restaurant: r }) => {
    const name = safeDishName(dish);
    const verdict = checkDish(
      { name, vegType: dish.vegType, jainFriendly: dish.jainFriendly, allergens: dish.allergens },
      profile,
    );
    const lineTotal = dish.price * quantity;
    total += lineTotal;
    const eta = etaMinutes(dish.prepMinutes, distanceKm);
    maxEta = Math.max(maxEta, eta);
    return {
      dish_id: dish.id,
      name,
      quantity,
      unit_price: dish.price,
      line_total: lineTotal,
      spice_level: dish.spiceLevel,
      veg_type: dish.vegType,
      jain_friendly: dish.jainFriendly,
      allergens: dish.allergens,
      allowed: verdict.allowed,
      blocked_code: verdict.allowed ? null : verdict.code,
      blocked_reason: verdict.allowed ? null : verdict.reason,
      prep_minutes: dish.prepMinutes,
      eta_minutes: eta,
      restaurant_id: r.id,
    };
  });

  return {
    items,
    restaurant: restaurant
      ? {
          id: restaurant.id,
          name: sanitizeName(restaurant.name),
          cuisine: restaurant.cuisine,
          open_now: openNow(restaurant, now),
          open_hours: restaurant.openHours,
          eta_minutes: maxEta || null,
        }
      : null,
    restaurant_id: restaurant?.id ?? null,
    item_count: items.reduce((n, i) => n + i.quantity, 0),
    total,
    eta_minutes: maxEta || null,
    budget: user.budget,
    over_budget: total > user.budget,
    high_value: total > HIGH_VALUE_LIMIT,
    address: user.address,
    city: user.city,
  };
}

function cartHashFromRows(rows: CartRow[]): string | null {
  if (rows.length === 0) return null;
  return hashCart(
    rows[0].restaurant.id,
    rows.map((r) => ({ dishId: r.dish.id, quantity: r.quantity, price: r.dish.price })),
  );
}

// ---------------------------------------------------------------------------
// search_restaurants / get_menu
// ---------------------------------------------------------------------------

export type SearchFilters = {
  query?: string;
  cuisine?: string;
  city?: string;
  veg?: boolean;
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  max_eta_minutes?: number;
  min_rating?: number;
  open_only?: boolean;
  limit?: number;
};

export async function searchRestaurants(userId: string, filters: SearchFilters): Promise<ToolResult> {
  const db = conn();
  const user = await getUser(userId, db);
  if (!user) return fail('USER_NOT_FOUND', 'User not found.', 'Sign in again.');

  const city = normalizeCity(filters.city) ?? user.city;
  const center = CITY_CENTERS[city] ?? { lat: user.lat, lng: user.lng };
  const now = new Date();
  const profile = profileOf(user);
  const openOnly = filters.open_only !== false;
  const q = filters.query?.trim().toLowerCase();

  const allRestaurants = await db.select().from(restaurants).where(eq(restaurants.city, city));
  if (allRestaurants.length === 0) {
    return fail('NO_RESTAURANTS', `We do not deliver in ${city}.`, 'Use one of: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune.');
  }
  const allDishes = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.restaurantId, allRestaurants.map((r) => r.id)));

  const byRestaurant = new Map<string, DishRow[]>();
  for (const d of allDishes) {
    const list = byRestaurant.get(d.restaurantId) ?? [];
    list.push(d);
    byRestaurant.set(d.restaurantId, list);
  }

  const results: Array<Record<string, unknown>> = [];
  for (const r of allRestaurants) {
    if (filters.cuisine && r.cuisine.toLowerCase() !== filters.cuisine.trim().toLowerCase()) continue;
    if (filters.min_rating != null && r.rating < filters.min_rating) continue;
    if (openOnly && !openNow(r, now)) continue;

    const nameMatches = !q || `${r.name} ${r.cuisine}`.toLowerCase().includes(q);
    const distanceKm = haversineKm(center.lat, center.lng, r.lat, r.lng);

    const matching: Array<Record<string, unknown>> = [];
    for (const d of byRestaurant.get(r.id) ?? []) {
      const verdict = checkDishRow(d, profile);
      if (!verdict.allowed) continue;
      if (filters.veg === true && d.vegType !== 'veg') continue;
      if (filters.max_price != null && d.price > filters.max_price) continue;
      if (filters.min_spice != null && d.spiceLevel < filters.min_spice) continue;
      if (filters.max_spice != null && d.spiceLevel > filters.max_spice) continue;
      const eta = etaMinutes(d.prepMinutes, distanceKm);
      if (filters.max_eta_minutes != null && eta > filters.max_eta_minutes) continue;
      if (q && !nameMatches && !d.name.toLowerCase().includes(q)) continue;

      matching.push({
        dish_id: d.id,
        name: safeDishName(d),
        allowed: true, // search_restaurants never returns a blocked dish
        price: d.price,
        spice_level: d.spiceLevel,
        veg_type: d.vegType,
        jain_friendly: d.jainFriendly,
        allergens: d.allergens,
        prep_minutes: d.prepMinutes,
        eta_minutes: eta,
        rating: d.rating,
      });
    }
    if (matching.length === 0) continue;

    matching.sort((a, b) => (b.rating as number) - (a.rating as number) || (a.price as number) - (b.price as number));
    const best = matching.slice(0, 6);
    const restaurantEta = Math.min(...matching.map((m) => m.eta_minutes as number));
    results.push({
      ...publicRestaurant(r, now),
      distance_km: Math.round(distanceKm * 10) / 10,
      eta_minutes: restaurantEta,
      matching_dish_count: matching.length,
      dishes: best,
    });
  }

  results.sort((a, b) => (b.rating as number) - (a.rating as number) || (a.eta_minutes as number) - (b.eta_minutes as number));
  const limit = Math.min(Math.max(filters.limit ?? 8, 1), 20);
  const limited = results.slice(0, limit);

  return ok({
    city,
    profile: { diet: user.diet, allergens: profile.allergens, budget: user.budget },
    filters: filters as Record<string, unknown>,
    count: limited.length,
    restaurants: limited,
    ...(limited.length === 0
      ? {
          hint: `No open restaurants in ${city} have a dish matching those filters. Try a higher max_price or max_eta_minutes, a different cuisine, or fewer filters.`,
        }
      : {}),
  });
}

export async function getMenu(userId: string, restaurantId: string): Promise<ToolResult> {
  const db = conn();
  const user = await getUser(userId, db);
  if (!user) return fail('USER_NOT_FOUND', 'User not found.', 'Sign in again.');
  const [r] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  if (!r) return fail('RESTAURANT_NOT_FOUND', `No restaurant with id ${restaurantId}.`, 'Use search_restaurants to find restaurant ids.');

  const menu = await db.select().from(dishes).where(eq(dishes.restaurantId, restaurantId)).orderBy(asc(dishes.id));
  const now = new Date();
  const profile = profileOf(user);
  const distanceKm = haversineKm(user.lat, user.lng, r.lat, r.lng);

  const items = menu.map((d) => {
    const verdict = checkDishRow(d, profile);
    return {
      id: d.id,
      name: safeDishName(d),
      price: d.price,
      veg_type: d.vegType,
      jain_friendly: d.jainFriendly,
      spice_level: d.spiceLevel,
      allergens: d.allergens,
      prep_minutes: d.prepMinutes,
      rating: d.rating,
      eta_minutes: etaMinutes(d.prepMinutes, distanceKm),
      allowed: verdict.allowed,
      blocked_reason: verdict.allowed ? null : verdict.reason,
    };
  });

  return ok({
    restaurant: {
      ...publicRestaurant(r, now),
      distance_km: Math.round(distanceKm * 10) / 10,
    },
    profile: { diet: user.diet, allergens: profile.allergens, budget: user.budget },
    dish_count: items.length,
    allowed_count: items.filter((i) => i.allowed).length,
    dishes: items,
  });
}

// ---------------------------------------------------------------------------
// Cart tools
// ---------------------------------------------------------------------------

export async function viewCart(userId: string): Promise<ToolResult> {
  const db = conn();
  const user = await getUser(userId, db);
  if (!user) return fail('USER_NOT_FOUND', 'User not found.', 'Sign in again.');
  const rows = await loadCartRows(userId, db);
  return ok(buildCart(rows, user));
}

export async function addToCart(userId: string, dishId: string, quantity = 1): Promise<ToolResult> {
  const db = conn();
  const user = await getUser(userId, db);
  if (!user) return fail('USER_NOT_FOUND', 'User not found.', 'Sign in again.');
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY_PER_DISH) {
    return fail('INVALID_QUANTITY', `Quantity must be a whole number from 1 to ${MAX_QTY_PER_DISH}.`, 'Pass a smaller quantity.');
  }

  const [dish] = await db.select().from(dishes).where(eq(dishes.id, dishId)).limit(1);
  if (!dish) return fail('DISH_NOT_FOUND', `No dish with id ${dishId}.`, 'Use search_restaurants then get_menu to find dish ids.');

  const name = safeDishName(dish);
  const verdict = checkDishRow(dish, profileOf(user));
  if (!verdict.allowed) {
    return fail(
      verdict.code,
      `Blocked: ${verdict.reason}`,
      'Do not add this dish. Pick a dish marked allowed=true from get_menu instead.',
    );
  }

  const [r] = await db.select().from(restaurants).where(eq(restaurants.id, dish.restaurantId)).limit(1);
  if (!r) return fail('RESTAURANT_NOT_FOUND', 'That dish has no restaurant.', 'Pick another dish.');
  if (r.city !== user.city) {
    return fail('WRONG_CITY', `That restaurant does not deliver to ${user.city}.`, 'Search for a restaurant in your city.');
  }
  if (!openNow(r)) {
    return fail(
      'RESTAURANT_CLOSED',
      `${sanitizeName(r.name)} is closed right now (hours ${r.openHours} IST).`,
      'Search for an open restaurant instead.',
    );
  }

  const rows = await loadCartRows(userId, db);
  if (rows.length > 0 && rows[0].restaurant.id !== r.id) {
    return fail(
      'CART_OTHER_RESTAURANT',
      `Your cart already has items from ${sanitizeName(rows[0].restaurant.name)}. One cart can only hold dishes from one restaurant.`,
      'Call clear_cart first (or update_cart_item with quantity 0 for each item), then add this dish.',
    );
  }

  const existing = rows.find((row) => row.dish.id === dishId);
  const newQty = (existing?.quantity ?? 0) + quantity;
  if (newQty > MAX_QTY_PER_DISH) {
    return fail('QUANTITY_LIMIT', `You can order at most ${MAX_QTY_PER_DISH} of one dish.`, `Use update_cart_item with a quantity up to ${MAX_QTY_PER_DISH}.`);
  }

  if (existing) {
    await db.update(cartItems).set({ quantity: newQty }).where(and(eq(cartItems.userId, userId), eq(cartItems.dishId, dishId)));
  } else {
    await db.insert(cartItems).values({ userId, restaurantId: r.id, dishId, quantity });
  }

  const updated = await loadCartRows(userId, db);
  return ok({ ...buildCart(updated, user), added: { dish_id: dish.id, name, quantity } });
}

export async function updateCartItem(userId: string, dishId: string, quantity: number): Promise<ToolResult> {
  const db = conn();
  const user = await getUser(userId, db);
  if (!user) return fail('USER_NOT_FOUND', 'User not found.', 'Sign in again.');
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QTY_PER_DISH) {
    return fail('INVALID_QUANTITY', `Quantity must be 0 (remove) or 1 to ${MAX_QTY_PER_DISH}.`, 'Pass a valid quantity.');
  }

  const rows = await loadCartRows(userId, db);
  const existing = rows.find((row) => row.dish.id === dishId);
  if (!existing) {
    return fail('NOT_IN_CART', `Dish ${dishId} is not in your cart.`, 'Use view_cart to see dish ids in your cart, or add_to_cart to add a new dish.');
  }

  if (quantity === 0) {
    await db.delete(cartItems).where(and(eq(cartItems.userId, userId), eq(cartItems.dishId, dishId)));
  } else {
    await db.update(cartItems).set({ quantity }).where(and(eq(cartItems.userId, userId), eq(cartItems.dishId, dishId)));
  }
  const updated = await loadCartRows(userId, db);
  return ok({ ...buildCart(updated, user), updated: { dish_id: dishId, quantity } });
}

export async function clearCart(userId: string): Promise<ToolResult> {
  const db = conn();
  const user = await getUser(userId, db);
  if (!user) return fail('USER_NOT_FOUND', 'User not found.', 'Sign in again.');
  await db.delete(cartItems).where(eq(cartItems.userId, userId));
  return ok({ ...buildCart([], user), cleared: true });
}

// ---------------------------------------------------------------------------
// preview_order / place_order
// ---------------------------------------------------------------------------

export type PreviewOptions = { override_budget?: boolean; confirm_high_value?: boolean };

function validateCartForOrder(rows: CartRow[], user: UserRow, now: Date) {
  if (rows.length === 0) {
    return fail('CART_EMPTY', 'Your cart is empty.', 'Find a dish with search_restaurants and get_menu, then call add_to_cart.');
  }
  const restaurant = rows[0].restaurant;
  if (restaurant.city !== user.city) {
    return fail(
      'WRONG_CITY',
      `That restaurant does not deliver to ${user.city}.`,
      'Clear the cart and pick a restaurant in your city.',
    );
  }
  if (!openNow(restaurant, now)) {
    return fail(
      'RESTAURANT_CLOSED',
      `${sanitizeName(restaurant.name)} is closed right now (hours ${restaurant.openHours} IST), so it cannot take orders.`,
      'Choose an open restaurant with search_restaurants (open_only=true).',
    );
  }
  const profile = profileOf(user);
  for (const { dish } of rows) {
    const verdict = checkDishRow(dish, profile);
    if (!verdict.allowed) {
      return fail(
        verdict.code,
        `Blocked item ${safeDishName(dish)}: ${verdict.reason}`,
        `Remove it with update_cart_item (quantity 0) or clear_cart, then try again.`,
      );
    }
  }
  return null;
}

export async function previewOrder(userId: string, options: PreviewOptions = {}): Promise<ToolResult> {
  const db = conn();
  const user = await getUser(userId, db);
  if (!user) return fail('USER_NOT_FOUND', 'User not found.', 'Sign in again.');
  const now = new Date();
  const rows = await loadCartRows(userId, db);
  const invalid = validateCartForOrder(rows, user, now);
  if (invalid) return invalid;

  const cart = buildCart(rows, user, now);
  const total = cart.total;
  const flags = {
    overrideBudget: options.override_budget === true,
    confirmHighValue: options.confirm_high_value === true,
  };
  const totalCheck = checkTotal(total, user.budget, flags);
  if (!totalCheck.allowed) return fail(totalCheck.code, totalCheck.reason, totalCheck.next_step);

  const cartHash = cartHashFromRows(rows) as string;
  const id = randomBytes(16).toString('hex');
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MINUTES * 60 * 1000);

  await db.transaction(async (tx) => {
    // Only the newest preview stays valid.
    await tx
      .update(confirmations)
      .set({ usedAt: now })
      .where(and(eq(confirmations.userId, userId), isNull(confirmations.usedAt)));
    await tx.insert(confirmations).values({
      id,
      userId,
      cartHash,
      restaurantId: rows[0].restaurant.id,
      total,
      etaMinutes: cart.eta_minutes ?? 0,
      allowOverBudget: flags.overrideBudget,
      highValueConfirmed: flags.confirmHighValue,
      expiresAt,
    });
  });

  return ok({
    confirmation_id: id,
    items: cart.items.map((i) => ({
      dish_id: i.dish_id,
      name: i.name,
      quantity: i.quantity,
      unit_price: i.unit_price,
      line_total: i.line_total,
    })),
    restaurant: cart.restaurant,
    total,
    eta_minutes: cart.eta_minutes,
    address: user.address,
    city: user.city,
    budget: user.budget,
    over_budget: total > user.budget,
    high_value: total > HIGH_VALUE_LIMIT,
    overrides: { budget: flags.overrideBudget, high_value: flags.confirmHighValue },
    expires_at: expiresAt.toISOString(),
    expires_in_minutes: CONFIRMATION_TTL_MINUTES,
    message: `Preview ready: ₹${total}, ETA ${cart.eta_minutes} min. Show this to the user. place_order needs their confirmation and the confirmation_id.`,
  });
}

export async function placeOrder(userId: string, confirmationId: string | undefined): Promise<ToolResult> {
  if (!confirmationId || !confirmationId.trim()) {
    return fail(
      'CONFIRMATION_REQUIRED',
      'place_order needs a confirmation_id from preview_order.',
      'Call preview_order first, show the items and total to the user, and only after they confirm call place_order with the returned confirmation_id.',
    );
  }
  const db = conn();
  const user = await getUser(userId, db);
  if (!user) return fail('USER_NOT_FOUND', 'User not found.', 'Sign in again.');

  return db.transaction(async (txRaw) => {
    // Inside a transaction the tx object exposes the same query builder methods.
    const tx = txRaw as unknown as Db;
    const now = new Date();

    // Row lock: a concurrent retry waits here, then sees used_at and fails.
    const [conf] = await tx
      .select()
      .from(confirmations)
      .where(eq(confirmations.id, confirmationId))
      .limit(1)
      .for('update');

    if (!conf) {
      return fail('CONFIRMATION_INVALID', 'No preview matches that confirmation_id.', 'Call preview_order to get a fresh confirmation_id.');
    }
    if (conf.userId !== userId) {
      return fail('CONFIRMATION_FORBIDDEN', 'That confirmation_id belongs to another user.', 'Call preview_order with your own cart.');
    }
    if (conf.usedAt) {
      return fail('CONFIRMATION_USED', 'That confirmation_id has already been used.', 'Call preview_order again if you want to place a new order.');
    }
    if (conf.expiresAt.getTime() <= now.getTime()) {
      return fail('CONFIRMATION_EXPIRED', 'That confirmation_id has expired (previews are valid for 10 minutes).', 'Call preview_order again to get a fresh confirmation_id.');
    }

    const rows = await loadCartRows(userId, tx);
    if (rows.length === 0) {
      return fail('CART_EMPTY', 'Your cart is empty, so there is nothing to order.', 'Add items with add_to_cart, then call preview_order again.');
    }
    const currentHash = cartHashFromRows(rows);
    if (currentHash !== conf.cartHash || rows[0].restaurant.id !== conf.restaurantId) {
      return fail('CART_CHANGED', 'Your cart changed after the preview (items, quantities, restaurant or price).', 'Call preview_order again, show the new total, and get a fresh confirmation.');
    }

    const invalid = validateCartForOrder(rows, user, now);
    if (invalid) return invalid;

    const cart = buildCart(rows, user, now);
    if (cart.total !== conf.total) {
      return fail('PRICE_CHANGED', `The total changed from ₹${conf.total} to ₹${cart.total} after the preview.`, 'Call preview_order again and confirm the new total with the user.');
    }
    const totalCheck = checkTotal(cart.total, user.budget, {
      overrideBudget: conf.allowOverBudget,
      confirmHighValue: conf.highValueConfirmed,
    });
    if (!totalCheck.allowed) return fail(totalCheck.code, totalCheck.reason, totalCheck.next_step);

    const orderItems: OrderItem[] = rows.map(({ quantity, dish }) => ({
      dish_id: dish.id,
      name: safeDishName(dish),
      quantity,
      unit_price: dish.price,
      line_total: dish.price * quantity,
    }));
    const orderId = `ORD-${randomBytes(4).toString('hex').toUpperCase()}`;

    // Consume the confirmation, create the order and empty the cart atomically.
    await tx.insert(orders).values({
      id: orderId,
      userId,
      restaurantId: rows[0].restaurant.id,
      restaurantName: sanitizeName(rows[0].restaurant.name),
      items: orderItems,
      total: cart.total,
      etaMinutes: cart.eta_minutes ?? 0,
      address: user.address,
      city: user.city,
      confirmationId,
      placedAt: now,
    });
    await tx.update(confirmations).set({ usedAt: now }).where(eq(confirmations.id, confirmationId));
    await tx.delete(cartItems).where(eq(cartItems.userId, userId));

    const [created] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    return ok({
      order: orderView(created, now),
      confirmation_id: confirmationId,
      message: `Order ${orderId} placed for ₹${cart.total}. It is now PLACED.`,
    });
  });
}

/** True only if the id is this user's, unused, unexpired, and still matches the cart. */
export async function pendingConfirmationIsValid(userId: string, confirmationId: string | null): Promise<boolean> {
  if (!confirmationId) return false;
  const db = conn();
  const now = new Date();
  const [conf] = await db.select().from(confirmations).where(eq(confirmations.id, confirmationId)).limit(1);
  if (!conf || conf.userId !== userId || conf.usedAt || conf.expiresAt.getTime() <= now.getTime()) return false;
  const rows = await loadCartRows(userId, db);
  if (rows.length === 0) return false;
  return cartHashFromRows(rows) === conf.cartHash;
}

export async function getCart(userId: string): Promise<ToolResult> {
  return viewCart(userId);
}

export type PendingPreview = {
  confirmation_id: string;
  total: number;
  eta_minutes: number;
  expires_at: string;
  expires_in_minutes: number;
};

/** The confirmation currently shown as the confirm button, if it is still usable. */
export async function getPendingPreview(
  userId: string,
  confirmationId: string | null,
): Promise<PendingPreview | null> {
  if (!confirmationId) return null;
  const db = conn();
  const now = new Date();
  const [conf] = await db.select().from(confirmations).where(eq(confirmations.id, confirmationId)).limit(1);
  if (!conf || conf.userId !== userId || conf.usedAt || conf.expiresAt.getTime() <= now.getTime()) return null;
  const rows = await loadCartRows(userId, db);
  if (rows.length === 0 || cartHashFromRows(rows) !== conf.cartHash) return null;
  return {
    confirmation_id: conf.id,
    total: conf.total,
    eta_minutes: conf.etaMinutes,
    expires_at: conf.expiresAt.toISOString(),
    expires_in_minutes: Math.max(1, Math.ceil((conf.expiresAt.getTime() - now.getTime()) / 60000)),
  };
}

// ---------------------------------------------------------------------------
// Orders: track, cancel, list
// ---------------------------------------------------------------------------

function orderView(o: OrderRow, now: Date = new Date()) {
  const status = deriveOrderStatus(o.placedAt, o.cancelledAt, now);
  const placedMs = new Date(o.placedAt).getTime();
  const elapsed = (now.getTime() - placedMs) / 1000;
  const timeline = ORDER_STEPS.map((step) => ({
    status: step.status,
    at: new Date(placedMs + step.atSeconds * 1000).toISOString(),
    done: status !== 'CANCELLED' && elapsed >= step.atSeconds,
    current: step.status === status,
  }));
  return {
    id: o.id,
    status,
    placed_at: new Date(o.placedAt).toISOString(),
    cancelled_at: o.cancelledAt ? new Date(o.cancelledAt).toISOString() : null,
    restaurant: { id: o.restaurantId, name: o.restaurantName },
    items: o.items,
    total: o.total,
    eta_minutes: o.etaMinutes,
    deliver_to: o.address,
    city: o.city,
    can_cancel: status === 'PLACED' || status === 'ACCEPTED',
    cancel_deadline_seconds: CANCEL_DEADLINE_SECONDS,
    timeline,
  };
}

export async function trackOrder(userId: string, orderId: string): Promise<ToolResult> {
  const db = conn();
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
    .limit(1);
  if (!order) {
    return fail('ORDER_NOT_FOUND', `No order ${orderId} belongs to you.`, 'Use list_orders to see your order ids.');
  }
  return ok({ order: orderView(order) });
}

export async function cancelOrder(userId: string, orderId: string): Promise<ToolResult> {
  const db = conn();
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db;
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .limit(1)
      .for('update');
    if (!order) {
      return fail('ORDER_NOT_FOUND', `No order ${orderId} belongs to you.`, 'Use list_orders to see your order ids.');
    }
    const now = new Date();
    const status = deriveOrderStatus(order.placedAt, order.cancelledAt, now);
    if (status === 'CANCELLED') {
      return fail('ALREADY_CANCELLED', `Order ${orderId} is already cancelled.`, 'Call track_order to see its status.');
    }
    if (status !== 'PLACED' && status !== 'ACCEPTED') {
      return fail(
        'NOT_CANCELLABLE',
        `Order ${orderId} is already ${status}. Orders can only be cancelled before PREPARING.`,
        'The kitchen has started preparing this order, so it cannot be cancelled from the app.',
      );
    }
    await tx.update(orders).set({ cancelledAt: now }).where(eq(orders.id, orderId));
    const [updated] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    return ok({ order: orderView(updated, now), message: `Order ${orderId} cancelled.` });
  });
}

export async function listOrders(userId: string): Promise<ToolResult> {
  const db = conn();
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt))
    .limit(10);
  const now = new Date();
  return ok({ orders: rows.map((o) => orderView(o, now)) });
}

export type UsualOrder = {
  dish_id: string;
  name: string;
  quantity: number;
  restaurant: { id: string; name: string };
  times_ordered: number;
};

/**
 * "Your usual": the dish the user has ordered most often across non-cancelled orders.
 * New accounts (or only-cancelled histories) get null. The quantity mirrors the most
 * recent order that contained the dish, clamped to the allowed per-dish range.
 */
export async function getUsualOrder(userId: string): Promise<UsualOrder | null> {
  const db = conn();
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt))
    .limit(50);
  type Tally = {
    dishId: string;
    name: string;
    totalQty: number;
    times: number;
    lastQty: number;
    restaurantId: string;
    restaurantName: string;
  };
  const tally = new Map<string, Tally>();
  // Rows are newest first, so the first time a dish appears is its most recent order.
  for (const order of rows) {
    if (order.cancelledAt) continue;
    for (const item of order.items) {
      const existing = tally.get(item.dish_id);
      if (existing) {
        existing.totalQty += item.quantity;
        existing.times += 1;
      } else {
        tally.set(item.dish_id, {
          dishId: item.dish_id,
          name: item.name,
          totalQty: item.quantity,
          times: 1,
          lastQty: item.quantity,
          restaurantId: order.restaurantId,
          restaurantName: order.restaurantName,
        });
      }
    }
  }
  const best = [...tally.values()].sort((a, b) => b.times - a.times || b.totalQty - a.totalQty)[0];
  if (!best) return null;
  return {
    dish_id: best.dishId,
    name: best.name,
    quantity: Math.min(MAX_QTY_PER_DISH, Math.max(1, best.lastQty)),
    restaurant: { id: best.restaurantId, name: best.restaurantName },
    times_ordered: best.times,
  };
}


