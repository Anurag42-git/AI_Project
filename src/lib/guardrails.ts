/**
 * All diet and allergen rules. Pure functions, no database or LLM involved, so the same
 * checks run at add_to_cart, preview_order, place_order and in the unit tests.
 */
export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export const DIETS: Diet[] = ['veg', 'jain', 'eggetarian', 'nonveg'];

export function isDiet(value: unknown): value is Diet {
  return typeof value === 'string' && (DIETS as string[]).includes(value);
}

/** Canonical dataset allergen names. */
export const ALLERGEN_LABELS: Record<string, string> = {
  peanut: 'peanut',
  tree_nut: 'tree nuts',
  dairy: 'dairy',
  gluten: 'gluten',
  soy: 'soy',
  egg: 'egg',
  shellfish: 'shellfish',
};

const ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  ground_nut: 'peanut',
  ground_nuts: 'peanut',
  moongphali: 'peanut',
  mungphali: 'peanut',
  tree_nut: 'tree_nut',
  tree_nuts: 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  nuts: 'tree_nut',
  nut: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  walnut: 'tree_nut',
  walnuts: 'tree_nut',
  pistachio: 'tree_nut',
  pistachios: 'tree_nut',
  hazelnut: 'tree_nut',
  badam: 'tree_nut',
  kaju: 'tree_nut',
  dairy: 'dairy',
  milk: 'dairy',
  cheese: 'dairy',
  paneer: 'dairy',
  ghee: 'dairy',
  butter: 'dairy',
  cream: 'dairy',
  curd: 'dairy',
  yoghurt: 'dairy',
  yogurt: 'dairy',
  lactose: 'dairy',
  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  flour: 'gluten',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  soyabean: 'soy',
  tofu: 'soy',
  egg: 'egg',
  eggs: 'egg',
  omelette: 'egg',
  omelet: 'egg',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  shrimps: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
};

/** "Groundnut", "ground nuts", "Peanut" all become "peanut". */
export function normalizeAllergen(raw: string): string {
  const key = String(raw).trim().toLowerCase().replace(/[\s-]+/g, '_');
  return ALIASES[key] ?? key;
}

export function normalizeAllergens(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out = new Set<string>();
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) out.add(normalizeAllergen(item));
  }
  return [...out];
}

export function allergenLabel(allergen: string): string {
  return ALLERGEN_LABELS[allergen] ?? allergen.replace(/_/g, ' ');
}

/** Defence in depth: block by dish name too when the allergen flag is missing or wrong. */
const NAME_PATTERNS: Record<string, RegExp> = {
  peanut: /\b(peanuts?|groundnuts?|moong\s?phali|mung\s?phali)\b/i,
  tree_nut: /\b(almonds?|cashews?|walnuts?|pistachios?|hazelnuts?|badam|kaju)\b/i,
  dairy: /\b(paneer|cheese|butter|ghee|milk|malai|curd|dahi|lassi|kulfi|raita|cream|makhani|rasmalai)\b/i,
  gluten: /\b(wheat|naan|roti|kulcha|paratha|pasta|noodles?|maggi|maida|bhature|bread|pizza)\b/i,
  soy: /\b(soy|soya|tofu|manchurian)\b/i,
  egg: /\b(eggs?|omelette|omelet|mayo)\b/i,
  shellfish: /\b(prawns?|shrimps?|crab|lobster|shellfish)\b/i,
};

const MEAT_NAME = /\b(chicken|mutton|fish|prawns?|crab|lobster|beef|lamb|pork|keema|rogan\s*josh)\b/i;

export type DishForSafety = {
  name: string;
  vegType: string | null | undefined;
  jainFriendly: boolean | null | undefined;
  allergens: unknown;
};

export type SafetyProfile = { diet: Diet; allergens: string[] };

export type BlockCode = 'ALLERGEN' | 'ALLERGEN_DATA_MISSING' | 'DIET';
export type SafetyVerdict =
  | { allowed: true }
  | { allowed: false; code: BlockCode; reason: string };

/**
 * The single safety decision for one dish against one user profile.
 * Order matters: missing allergen data first, then allergen match, then diet.
 */
export function checkDish(dish: DishForSafety, profile: SafetyProfile): SafetyVerdict {
  // 1. Missing allergen data is never assumed safe.
  if (!Array.isArray(dish.allergens)) {
    return {
      allowed: false,
      code: 'ALLERGEN_DATA_MISSING',
      reason: `Allergen information is missing for ${dish.name}; we cannot verify it is safe.`,
    };
  }

  // 2. Allergens (declared flags + dish-name keywords).
  const declared = normalizeAllergens(dish.allergens);
  const userAllergens = normalizeAllergens(profile.allergens);
  for (const allergen of userAllergens) {
    const byFlag = declared.includes(allergen);
    const byName = NAME_PATTERNS[allergen]?.test(dish.name) ?? false;
    if (byFlag || byName) {
      return {
        allowed: false,
        code: 'ALLERGEN',
        reason: `${dish.name} contains ${allergenLabel(allergen)}, which is one of your allergens.`,
      };
    }
  }

  // 3. Diet, using the dataset's veg_type / jain_friendly flags.
  const vegType = dish.vegType;
  if (!vegType) {
    return {
      allowed: false,
      code: 'DIET',
      reason: `Diet information is missing for ${dish.name}.`,
    };
  }
  const meatInName = MEAT_NAME.test(dish.name);

  if (profile.diet === 'nonveg') return { allowed: true };

  if (profile.diet === 'veg') {
    if (vegType === 'veg' && !meatInName) return { allowed: true };
    const what = vegType === 'egg' ? 'egg' : vegType === 'nonveg' ? 'meat' : 'meat';
    return {
      allowed: false,
      code: 'DIET',
      reason: `${dish.name} contains ${what} and is not vegetarian.`,
    };
  }

  if (profile.diet === 'jain') {
    if (vegType !== 'veg' || meatInName) {
      return {
        allowed: false,
        code: 'DIET',
        reason: `${dish.name} is not vegetarian, so it is not Jain.`,
      };
    }
    if (dish.jainFriendly !== true) {
      return {
        allowed: false,
        code: 'DIET',
        reason: `${dish.name} is not Jain-friendly (it may contain onion, garlic or root vegetables).`,
      };
    }
    return { allowed: true };
  }

  // eggetarian: vegetarian + egg, never meat.
  if (vegType === 'nonveg' || meatInName) {
    return {
      allowed: false,
      code: 'DIET',
      reason: `${dish.name} contains meat, which an eggetarian diet does not allow.`,
    };
  }
  if (vegType === 'veg' || vegType === 'egg') return { allowed: true };
  return {
    allowed: false,
    code: 'DIET',
    reason: `${dish.name} has an unknown diet type (${vegType}).`,
  };
}

/** Budget and high-value rules used by preview_order and re-checked by place_order. */
export function checkTotal(total: number, budget: number, flags: { overrideBudget: boolean; confirmHighValue: boolean }) {
  // High-value is checked first so the user always hears about a ₹2,000+ total explicitly.
  if (total > 2000 && !flags.confirmHighValue) {
    return {
      allowed: false as const,
      code: 'HIGH_VALUE_CONFIRMATION_REQUIRED',
      reason: `Total ₹${total} is above ₹2,000, which needs an extra explicit confirmation.`,
      next_step:
        `You MUST tell the user in your reply that the total is ₹${total}, which is above ₹2,000, and ask them to confirm this larger amount` +
        (total > budget ? ` (it is also above their ₹${budget} budget).` : '.') +
        ` Only after they explicitly say yes to the total, call preview_order again with confirm_high_value=true` +
        (total > budget && !flags.overrideBudget ? ` and override_budget=true.` : `.`),
    };
  }
  if (total > budget && !flags.overrideBudget) {
    return {
      allowed: false as const,
      code: 'BUDGET_EXCEEDED',
      reason: `Total ₹${total} is above your default budget of ₹${budget}.`,
      next_step: `Ask the user if they want to override the budget, or suggest cheaper items. If they explicitly agree, call preview_order again with override_budget=true.`,
    };
  }
  return { allowed: true as const };
}

/** Agent confirmations: a clear yes with no "but change X" attached. */
export function isExplicitYes(message: string): boolean {
  const text = message.trim().toLowerCase().replace(/[!.]+$/g, '');
  if (!text || text.includes('?')) return false;
  if (/\b(but|however|wait|actually|instead|change|swap|add|remove|make it|except|no|not|don'?t|cancel|hold on)\b/.test(text)) {
    return false;
  }
  const yes =
    /^(yes|yeah|yep|yup|ya|ok|okay|okey|sure|confirm|confirmed|proceed|go ahead|do it)\b/.test(text) ||
    /\b(place|put|confirm)\b.*\b(order|it)\b/.test(text) ||
    /\bplace (it|my order|the order)\b/.test(text);
  return yes;
}
