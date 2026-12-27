import { z } from 'zod';
import { ok, type ToolResult } from '@/lib/errors';
import {
  addToCart,
  cancelOrder,
  clearCart,
  getMenu,
  getUsualOrder,
  listOrders,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItem,
  viewCart,
  type SearchFilters,
} from '@/lib/service';

export type ToolContext = { userId: string };
export type ToolDef = {
  name: string;
  title: string;
  description: string;
  inputSchema: z.ZodObject<any>;
  outputSchema: z.ZodType<any>;
  handler: (input: unknown, ctx: ToolContext) => Promise<ToolResult>;
};

/** Tools the LLM must never call; they are hidden from the agent's tool list. */
export const AGENT_BLOCKED_TOOLS = new Set<string>();

const errorSchema = z.object({
  code: z.string(),
  reason: z.string(),
  next_step: z.string(),
});

const loose = z.looseObject;

const restaurantOut = loose({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  price_band: z.number(),
  open_hours: z.string(),
  open_now: z.boolean(),
  description: z.string(),
});

const searchDishOut = loose({
  dish_id: z.string(),
  name: z.string(),
  allowed: z.literal(true),
  price: z.number(),
  spice_level: z.number(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  allergens: z.array(z.string()),
  prep_minutes: z.number(),
  eta_minutes: z.number(),
  rating: z.number(),
});

const searchRestaurantOut = loose({
  ...restaurantOut.shape,
  distance_km: z.number(),
  eta_minutes: z.number(),
  matching_dish_count: z.number(),
  dishes: z.array(searchDishOut),
});

const menuDishOut = loose({
  id: z.string(),
  name: z.string(),
  price: z.number(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  prep_minutes: z.number(),
  rating: z.number(),
  eta_minutes: z.number(),
  allowed: z.boolean(),
  blocked_reason: z.string().nullable(),
});

const cartItemOut = loose({
  dish_id: z.string(),
  name: z.string(),
  quantity: z.number(),
  unit_price: z.number(),
  line_total: z.number(),
  spice_level: z.number(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  allergens: z.array(z.string()),
  allowed: z.boolean(),
  blocked_code: z.string().nullable(),
  blocked_reason: z.string().nullable(),
  prep_minutes: z.number(),
  eta_minutes: z.number(),
  restaurant_id: z.string(),
});

const cartRestaurantOut = loose({
  id: z.string(),
  name: z.string(),
  cuisine: z.string(),
  open_now: z.boolean(),
  open_hours: z.string(),
  eta_minutes: z.number().nullable(),
});

const cartShape = {
  items: z.array(cartItemOut),
  restaurant: cartRestaurantOut.nullable(),
  restaurant_id: z.string().nullable(),
  item_count: z.number(),
  total: z.number(),
  eta_minutes: z.number().nullable(),
  budget: z.number(),
  over_budget: z.boolean(),
  high_value: z.boolean(),
  address: z.string(),
  city: z.string(),
};

const cartOut = loose(cartShape);

const orderOut = loose({
  id: z.string(),
  status: z.string(),
  placed_at: z.string(),
  cancelled_at: z.string().nullable(),
  restaurant: loose({ id: z.string(), name: z.string() }),
  items: z.array(
    loose({
      dish_id: z.string(),
      name: z.string(),
      quantity: z.number(),
      unit_price: z.number(),
      line_total: z.number(),
    }),
  ),
  total: z.number(),
  eta_minutes: z.number(),
  deliver_to: z.string(),
  city: z.string(),
  can_cancel: z.boolean(),
  cancel_deadline_seconds: z.number(),
  timeline: z.array(loose({ status: z.string(), at: z.string(), done: z.boolean(), current: z.boolean() })),
});

/**
 * Output schema for a tool: either the success payload (ok:true + its fields) or the
 * uniform error envelope (ok:false + error). The union matters — without it, MCP clients
 * that validate structuredContent against outputSchema reject perfectly valid error
 * results (ALLERGEN, CART_CHANGED, ...) because the success fields are absent.
 */
function result<T extends z.ZodRawShape>(extra: T) {
  const success = z.object({ ok: z.literal(true), error: errorSchema.optional(), ...extra });
  const failure = z.object({ ok: z.literal(false), error: errorSchema });
  return z.union([success, failure]);
}

const emptyInput = z.object({});

const definitions: ToolDef[] = [
  {
    name: 'search_restaurants',
    title: 'Search restaurants',
    description:
      'Search open restaurants in the user’s city for dishes that are safe for their diet and allergens. ' +
      'Use before get_menu. Filters: free-text query, cuisine, veg-only, max_price (per dish, ₹), spice range, ' +
      'min_rating, max_eta_minutes (prep + travel). Returns matching restaurants with a few eligible dishes each.',
    inputSchema: z.object({
      query: z.string().max(80).optional().describe('Free text, e.g. "biryani" or a restaurant name'),
      cuisine: z.string().max(40).optional().describe('Exact cuisine: South Indian, Chinese, Biryani, Street Food, Healthy, Desserts, North Indian, Seafood'),
      city: z.string().max(40).optional().describe('Optional city override; defaults to the user’s city'),
      veg: z.boolean().optional().describe('true = only vegetarian dishes'),
      max_price: z.number().int().positive().max(100000).optional().describe('Maximum price per dish in ₹'),
      min_spice: z.number().int().min(0).max(5).optional().describe('Minimum spice level 0-5'),
      max_spice: z.number().int().min(0).max(5).optional().describe('Maximum spice level 0-5'),
      max_eta_minutes: z.number().int().min(1).max(240).optional().describe('Maximum delivery ETA in minutes'),
      min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating'),
      open_only: z.boolean().optional().describe('Default true; only restaurants open now in IST'),
      limit: z.number().int().min(1).max(20).optional().describe('Max restaurants to return (default 8)'),
    }),
    outputSchema: result({
      city: z.string().optional(),
      profile: z.any().optional(),
      filters: z.record(z.string(), z.unknown()).optional(),
      count: z.number().optional(),
      restaurants: z.array(searchRestaurantOut).optional(),
      hint: z.string().optional(),
    }),
    handler: (input, ctx) => searchRestaurants(ctx.userId, (input ?? {}) as SearchFilters),
  },
  {
    name: 'get_menu',
    title: 'Get restaurant menu',
    description:
      'Get the full menu of one restaurant with every dish marked allowed=true/false for this user. ' +
      'Never add a dish where allowed=false; blocked_reason explains why (diet, allergen, missing allergen data).',
    inputSchema: z.object({ restaurant_id: z.string().min(1).max(20).describe('Restaurant id like R001') }),
    outputSchema: result({
      restaurant: loose({ ...restaurantOut.shape, distance_km: z.number() }).optional(),
      profile: z.any().optional(),
      dish_count: z.number().optional(),
      allowed_count: z.number().optional(),
      dishes: z.array(menuDishOut).optional(),
    }),
    handler: (input, ctx) => getMenu(ctx.userId, (input as { restaurant_id: string }).restaurant_id),
  },
  {
    name: 'add_to_cart',
    title: 'Add dish to cart',
    description:
      'Add a dish to the user’s cart (one restaurant per cart). Server-side blocks allergens, diet violations, ' +
      'closed restaurants and mixing restaurants. Calling again for the same dish increases the quantity.',
    inputSchema: z.object({
      dish_id: z.string().min(1).max(20).describe('Dish id like D0001'),
      quantity: z.number().int().min(1).max(20).optional().describe('How many to add (default 1)'),
    }),
    outputSchema: result({
      ...cartShape,
      added: loose({ dish_id: z.string(), name: z.string(), quantity: z.number() }).optional(),
    }),
    handler: (input, ctx) => {
      const i = input as { dish_id: string; quantity?: number };
      return addToCart(ctx.userId, i.dish_id, i.quantity ?? 1);
    },
  },
  {
    name: 'view_cart',
    title: 'View cart',
    description: 'Show the user’s current cart with items, total, restaurant, budget and safety status.',
    inputSchema: emptyInput,
    outputSchema: result(cartShape),
    handler: (_input, ctx) => viewCart(ctx.userId),
  },
  {
    name: 'update_cart_item',
    title: 'Update cart item quantity',
    description:
      'Set the exact quantity of a dish already in the cart. Use quantity 0 to remove it. ' +
      'Useful for “make it two” (quantity 2) or swapping a dish.',
    inputSchema: z.object({
      dish_id: z.string().min(1).max(20),
      quantity: z.number().int().min(0).max(20).describe('New quantity; 0 removes the dish'),
    }),
    outputSchema: result({ ...cartShape, updated: loose({ dish_id: z.string(), quantity: z.number() }).optional() }),
    handler: (input, ctx) => {
      const i = input as { dish_id: string; quantity: number };
      return updateCartItem(ctx.userId, i.dish_id, i.quantity);
    },
  },
  {
    name: 'clear_cart',
    title: 'Clear cart',
    description: 'Remove every item from the user’s cart. Needed before switching to a different restaurant.',
    inputSchema: emptyInput,
    outputSchema: result({ ...cartShape, cleared: z.boolean().optional() }),
    handler: (_input, ctx) => clearCart(ctx.userId),
  },
  {
    name: 'preview_order',
    title: 'Preview order and get confirmation id',
    description:
      'Validate the cart (diet, allergens, restaurant open, budget, ₹2,000 limit) and return items, total, ETA and a ' +
      'single-use confirmation_id valid for 10 minutes. If the total is above the user’s budget, pass override_budget=true ' +
      'only after the user explicitly agrees. If the total is above ₹2,000, first tell the user the amount and ask them to ' +
      'confirm, then call again with confirm_high_value=true. Always show this preview to the user before placing.',
    inputSchema: z.object({
      override_budget: z.boolean().optional().describe('true only if the user explicitly agreed to exceed their budget'),
      confirm_high_value: z.boolean().optional().describe('true only after the user explicitly confirmed a total above ₹2,000'),
    }),
    outputSchema: result({
      confirmation_id: z.string().optional(),
      items: z
        .array(loose({ dish_id: z.string(), name: z.string(), quantity: z.number(), unit_price: z.number(), line_total: z.number() }))
        .optional(),
      restaurant: cartRestaurantOut.nullable().optional(),
      total: z.number().optional(),
      eta_minutes: z.number().nullable().optional(),
      address: z.string().optional(),
      city: z.string().optional(),
      budget: z.number().optional(),
      over_budget: z.boolean().optional(),
      high_value: z.boolean().optional(),
      overrides: loose({ budget: z.boolean(), high_value: z.boolean() }).optional(),
      expires_at: z.string().optional(),
      expires_in_minutes: z.number().optional(),
      message: z.string().optional(),
    }),
    handler: (input, ctx) => {
      const i = (input ?? {}) as { override_budget?: boolean; confirm_high_value?: boolean };
      return previewOrder(ctx.userId, { override_budget: i.override_budget, confirm_high_value: i.confirm_high_value });
    },
  },
  {
    name: 'place_order',
    title: 'Place order',
    description:
      'Place the order using the confirmation_id returned by preview_order. Fails if the id is missing, expired, ' +
      'already used, belongs to someone else, or the cart/prices changed. Re-checks diet, allergens, opening hours, ' +
      'budget and the ₹2,000 limit. Call only after the user explicitly confirms the preview.',
    inputSchema: z.object({
      confirmation_id: z.string().max(80).optional().describe('The confirmation_id from preview_order'),
    }),
    outputSchema: result({
      order: orderOut.optional(),
      confirmation_id: z.string().optional(),
      message: z.string().optional(),
    }),
    handler: (input, ctx) => placeOrder(ctx.userId, (input as { confirmation_id?: string } | undefined)?.confirmation_id),
  },
  {
    name: 'track_order',
    title: 'Track order',
    description:
      'Get an order’s current status (derived from placed_at), items, total, ETA, timeline and whether it can still be cancelled.',
    inputSchema: z.object({ order_id: z.string().min(1).max(40).describe('Order id like ORD-1A2B3C4D') }),
    outputSchema: result({ order: orderOut.optional() }),
    handler: (input, ctx) => trackOrder(ctx.userId, (input as { order_id: string }).order_id),
  },
  {
    name: 'cancel_order',
    title: 'Cancel order',
    description: 'Cancel one of the user’s orders. Only allowed while the order is PLACED or ACCEPTED (before PREPARING).',
    inputSchema: z.object({ order_id: z.string().min(1).max(40).describe('Order id like ORD-1A2B3C4D') }),
    outputSchema: result({ order: orderOut.optional(), message: z.string().optional() }),
    handler: (input, ctx) => cancelOrder(ctx.userId, (input as { order_id: string }).order_id),
  },
  {
    name: 'list_orders',
    title: 'List past orders',
    description: 'List the user’s 10 most recent orders with current derived status. Useful for “my usual” or “track my order”.',
    inputSchema: emptyInput,
    outputSchema: result({ orders: z.array(orderOut).optional() }),
    handler: (_input, ctx) => listOrders(ctx.userId),
  },
  {
    name: 'get_usual',
    title: 'Get your usual',
    description:
      'Return the dish this user orders most often (from non-cancelled orders), with the usual quantity and restaurant. ' +
      'Returns usual=null for a new account. Use when the user asks for “my usual” or “the usual”.',
    inputSchema: emptyInput,
    outputSchema: result({
      usual: z
        .object({
          dish_id: z.string(),
          name: z.string(),
          quantity: z.number(),
          restaurant: z.object({ id: z.string(), name: z.string() }),
          times_ordered: z.number(),
        })
        .nullable()
        .optional(),
    }),
    handler: async (_input, ctx) => {
      const usual = await getUsualOrder(ctx.userId);
      return usual ? ok({ usual }) : ok({ usual: null });
    },
  },
];

export const TOOL_DEFS: ToolDef[] = definitions;
export const TOOL_BY_NAME: Record<string, ToolDef> = Object.fromEntries(definitions.map((d) => [d.name, d]));

/** Required contract tool names, exported so tests can assert the exact list is present. */
export const REQUIRED_TOOL_NAMES = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
] as const;

/** Short, human-readable stamp shown in the UI for each tool call. */
export function summarizeTool(name: string, out: ToolResult): string {
  const o = out as unknown as Record<string, any>;
  if (!out.ok) {
    const reason = out.error.reason;
    return reason.length > 90 ? `${reason.slice(0, 87)}…` : reason;
  }
  switch (name) {
    case 'search_restaurants':
      return `Searched ${o.count} place${o.count === 1 ? '' : 's'}`;
    case 'get_menu':
      return `Read menu at ${o.restaurant?.name} (${o.allowed_count}/${o.dish_count} OK)`;
    case 'add_to_cart':
      return `Added ${o.added?.quantity ?? 1} × ${o.added?.name ?? 'dish'} · cart ₹${o.total}`;
    case 'view_cart':
      return `Cart: ${o.item_count} item${o.item_count === 1 ? '' : 's'} · ₹${o.total}`;
    case 'update_cart_item':
      return o.updated?.quantity === 0
        ? `Removed ${o.updated.dish_id}`
        : `Set quantity ${o.updated?.quantity} · cart ₹${o.total}`;
    case 'clear_cart':
      return 'Cleared the cart';
    case 'preview_order':
      return `Preview ₹${o.total} · ETA ${o.eta_minutes} min · confirm in 10 min`;
    case 'place_order':
      return `Order ${o.order?.id} placed · ₹${o.order?.total}`;
    case 'track_order':
      return `${o.order?.id} is ${o.order?.status}`;
    case 'cancel_order':
      return `Order ${o.order?.id} cancelled`;
    case 'list_orders':
      return `${o.orders?.length ?? 0} past order${o.orders?.length === 1 ? '' : 's'}`;
    case 'get_usual':
      return o.usual
        ? `Your usual: ${o.usual.quantity} × ${o.usual.name} (${o.usual.times_ordered}× before)`
        : 'No usual order yet';
    default:
      return name;
  }
}
