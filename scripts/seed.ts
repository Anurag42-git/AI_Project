/**
 * Idempotent seed: upserts the 120 restaurants and 3,000 dishes from twiggy_genie_v1.
 * Safe to run repeatedly; it never touches users, carts, orders or tokens.
 * Usage: npm run seed
 */
import fs from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { loadEnv } from './env';
import { getDb, getSql } from '../src/lib/db';
import { dishes, restaurants } from '../src/lib/db/schema';

loadEnv();

type RawRestaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
};

type RawDish = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
};

function readJson<T>(name: string): T {
  return JSON.parse(fs.readFileSync(path.join(process.cwd(), 'twiggy_genie_v1', name), 'utf8')) as T;
}

const excluded = (column: string) => sql.raw(`excluded.${column}`);

async function main() {
  const rawRestaurants = readJson<RawRestaurant[]>('restaurants.json');
  const rawDishes = readJson<RawDish[]>('dishes.json');
  const db = getDb();

  const restaurantRows = rawRestaurants.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: r.description,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.open_hours,
    isOpen: r.is_open,
    priceBand: r.price_band,
  }));

  for (let i = 0; i < restaurantRows.length; i += 100) {
    await db
      .insert(restaurants)
      .values(restaurantRows.slice(i, i + 100))
      .onConflictDoUpdate({
        target: restaurants.id,
        set: {
          name: excluded('name'),
          city: excluded('city'),
          cuisine: excluded('cuisine'),
          description: excluded('description'),
          lat: excluded('lat'),
          lng: excluded('lng'),
          rating: excluded('rating'),
          openHours: excluded('open_hours'),
          isOpen: excluded('is_open'),
          priceBand: excluded('price_band'),
        },
      });
  }

  const restaurantIds = new Set(restaurantRows.map((r) => r.id));
  const dishRows = rawDishes.map((d) => {
    if (!restaurantIds.has(d.restaurant_id)) {
      throw new Error(`Dish ${d.id} references unknown restaurant ${d.restaurant_id}`);
    }
    if (!Array.isArray(d.allergens)) {
      throw new Error(`Dish ${d.id} has non-array allergens`);
    }
    return {
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
      allergens: d.allergens,
      price: d.price,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    };
  });

  for (let i = 0; i < dishRows.length; i += 250) {
    await db
      .insert(dishes)
      .values(dishRows.slice(i, i + 250))
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: excluded('restaurant_id'),
          name: excluded('name'),
          vegType: excluded('veg_type'),
          jainFriendly: excluded('jain_friendly'),
          spiceLevel: excluded('spice_level'),
          allergens: excluded('allergens'),
          price: excluded('price'),
          prepMinutes: excluded('prep_minutes'),
          rating: excluded('rating'),
        },
      });
  }

  const counts = await getSql()`
    select (select count(*)::int from restaurants) as restaurants,
           (select count(*)::int from dishes) as dishes,
           (select count(*)::int from restaurants where is_open = false) as closed_restaurants
  `;
  console.log('Seed complete:', counts[0]);
  await getSql().end();
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
