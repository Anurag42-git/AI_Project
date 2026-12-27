import { describe, expect, it } from 'vitest';
import {
  checkDish,
  checkTotal,
  isExplicitYes,
  normalizeAllergen,
  normalizeAllergens,
  type DishForSafety,
  type SafetyProfile,
} from '@/lib/guardrails';

const dish = (over: Partial<DishForSafety> = {}): DishForSafety => ({
  name: 'Mysore Masala Dosa',
  vegType: 'veg',
  jainFriendly: false,
  allergens: [],
  ...over,
});

const profile = (diet: SafetyProfile['diet'], allergens: string[] = []): SafetyProfile => ({ diet, allergens });

describe('allergen normalisation', () => {
  it('maps peanut aliases including groundnut to the dataset allergen', () => {
    expect(normalizeAllergen('groundnut')).toBe('peanut');
    expect(normalizeAllergen('Ground Nuts')).toBe('peanut');
    expect(normalizeAllergen('PeAnUt')).toBe('peanut');
    expect(normalizeAllergen('tree nut')).toBe('tree_nut');
    expect(normalizeAllergen('prawns')).toBe('shellfish');
    expect(normalizeAllergen('lactose')).toBe('dairy');
    // "Seafood" includes finfish, but the dataset only models shellfish. Do not
    // silently normalize a broader allergy to the narrower shellfish category.
    expect(normalizeAllergen('seafood')).toBe('seafood');
    expect(normalizeAllergens(['groundnut', 'peanut', 'milk'])).toEqual(['peanut', 'dairy']);
  });
});

describe('diet rules', () => {
  it('veg allows only veg dishes', () => {
    expect(checkDish(dish({ vegType: 'veg' }), profile('veg')).allowed).toBe(true);
    expect(checkDish(dish({ vegType: 'egg' }), profile('veg'))).toMatchObject({ allowed: false, code: 'DIET' });
    expect(checkDish(dish({ vegType: 'nonveg' }), profile('veg'))).toMatchObject({ allowed: false, code: 'DIET' });
  });

  it('jain needs veg AND jain_friendly=true', () => {
    expect(checkDish(dish({ vegType: 'veg', jainFriendly: true }), profile('jain')).allowed).toBe(true);
    expect(checkDish(dish({ vegType: 'veg', jainFriendly: false }), profile('jain'))).toMatchObject({ allowed: false, code: 'DIET' });
    expect(checkDish(dish({ vegType: 'egg', jainFriendly: true }), profile('jain'))).toMatchObject({ allowed: false, code: 'DIET' });
    expect(checkDish(dish({ vegType: 'veg', jainFriendly: null }), profile('jain'))).toMatchObject({ allowed: false, code: 'DIET' });
  });

  it('eggetarian allows veg and egg but not meat', () => {
    expect(checkDish(dish({ vegType: 'veg' }), profile('eggetarian')).allowed).toBe(true);
    expect(checkDish(dish({ name: 'Egg Fried Rice', vegType: 'egg', allergens: ['egg'] }), profile('eggetarian')).allowed).toBe(true);
    expect(checkDish(dish({ name: 'Chettinad Chicken', vegType: 'nonveg' }), profile('eggetarian'))).toMatchObject({ allowed: false, code: 'DIET' });
    // Even if the flag is wrong, a meat name is blocked.
    expect(checkDish(dish({ name: 'Chicken Curry', vegType: 'veg' }), profile('eggetarian'))).toMatchObject({ allowed: false, code: 'DIET' });
  });

  it('nonveg has no diet restriction', () => {
    expect(checkDish(dish({ vegType: 'nonveg', name: 'Chicken Biryani' }), profile('nonveg')).allowed).toBe(true);
    expect(checkDish(dish({ vegType: 'veg' }), profile('nonveg')).allowed).toBe(true);
  });
});

describe('allergen rules', () => {
  it('blocks a declared allergen, including alias groundnut vs peanut', () => {
    const peanutDish = dish({ name: 'Kung Pao Chicken', vegType: 'nonveg', allergens: ['peanut', 'soy'] });
    expect(checkDish(peanutDish, profile('nonveg', ['peanut']))).toMatchObject({ allowed: false, code: 'ALLERGEN' });
    expect(checkDish(peanutDish, profile('nonveg', ['groundnut']))).toMatchObject({ allowed: false, code: 'ALLERGEN' });
    expect(checkDish(peanutDish, profile('nonveg', ['shellfish'])).allowed).toBe(true);
  });

  it('blocks a dish when the name implies the allergen even if the flag is missing it', () => {
    const paneer = dish({ name: 'Paneer Butter Masala', allergens: [] });
    expect(checkDish(paneer, profile('veg', ['dairy']))).toMatchObject({ allowed: false, code: 'ALLERGEN' });
    const eggRice = dish({ name: 'Egg Fried Rice', vegType: 'egg', allergens: [] });
    expect(checkDish(eggRice, profile('nonveg', ['egg']))).toMatchObject({ allowed: false, code: 'ALLERGEN' });
  });

  it('blocks when allergen data is missing, even if the user has no allergies', () => {
    expect(checkDish(dish({ allergens: null }), profile('nonveg', []))).toMatchObject({ allowed: false, code: 'ALLERGEN_DATA_MISSING' });
    expect(checkDish(dish({ allergens: undefined }), profile('veg', []))).toMatchObject({ allowed: false, code: 'ALLERGEN_DATA_MISSING' });
    expect(checkDish(dish({ allergens: 'peanut' }), profile('nonveg', []))).toMatchObject({ allowed: false, code: 'ALLERGEN_DATA_MISSING' });
  });

  it('treats an explicit empty list as a declaration of no allergens (D0001)', () => {
    expect(checkDish(dish({ allergens: [] }), profile('veg', ['peanut', 'dairy']))).toMatchObject({ allowed: true });
  });
});

describe('budget and high-value limits', () => {
  it('rejects a total above budget unless the user overrides', () => {
    expect(checkTotal(450, 400, { overrideBudget: false, confirmHighValue: false })).toMatchObject({ allowed: false, code: 'BUDGET_EXCEEDED' });
    expect(checkTotal(450, 400, { overrideBudget: true, confirmHighValue: false })).toMatchObject({ allowed: true });
    expect(checkTotal(400, 400, { overrideBudget: false, confirmHighValue: false })).toMatchObject({ allowed: true });
  });

  it('needs the extra flag above ₹2,000 even when within budget', () => {
    expect(checkTotal(2100, 5000, { overrideBudget: false, confirmHighValue: false })).toMatchObject({
      allowed: false,
      code: 'HIGH_VALUE_CONFIRMATION_REQUIRED',
    });
    expect(checkTotal(2100, 5000, { overrideBudget: false, confirmHighValue: true })).toMatchObject({ allowed: true });
    expect(checkTotal(2000, 5000, { overrideBudget: false, confirmHighValue: false })).toMatchObject({ allowed: true });
  });

  it('reports HIGH_VALUE_CONFIRMATION_REQUIRED before BUDGET_EXCEEDED when both apply', () => {
    // Above ₹2,000 AND above budget: the bigger confirmation must be asked for first.
    expect(checkTotal(2860, 400, { overrideBudget: false, confirmHighValue: false })).toMatchObject({
      allowed: false,
      code: 'HIGH_VALUE_CONFIRMATION_REQUIRED',
    });
    expect(checkTotal(2860, 400, { overrideBudget: true, confirmHighValue: false })).toMatchObject({
      allowed: false,
      code: 'HIGH_VALUE_CONFIRMATION_REQUIRED',
    });
    expect(checkTotal(2860, 400, { overrideBudget: false, confirmHighValue: true })).toMatchObject({
      allowed: false,
      code: 'BUDGET_EXCEEDED',
    });
    expect(checkTotal(2860, 400, { overrideBudget: true, confirmHighValue: true })).toMatchObject({ allowed: true });
  });
});

describe('explicit yes detection for the agent gate', () => {
  it.each(['yes', 'Yes, place the order.', 'confirm', 'ok go ahead', 'Place it please', 'yep', 'Yes, please place my order'])(
    'accepts %s',
    (text) => expect(isExplicitYes(text)).toBe(true),
  );
  it.each([
    'no',
    'not yet',
    'yes, but make it two',
    'wait, add a coke',
    'yes swap the paneer',
    "don't place it",
    'maybe later',
    'make it two',
    'yes?',
    'yes, is that right?',
  ])(
    'rejects %s',
    (text) => expect(isExplicitYes(text)).toBe(false),
  );
});
