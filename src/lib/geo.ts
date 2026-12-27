/** The six cities in the dataset, with a default delivery point for each. */
export const CITY_CENTERS: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

export const CITY_NAMES = Object.keys(CITY_CENTERS);

/** Average two-wheeler delivery speed used to turn distance into travel time. */
export const DELIVERY_SPEED_KMH = 20;

export function normalizeCity(input: string | undefined | null): string | null {
  if (!input) return null;
  const key = input.trim().toLowerCase().replace(/[^a-z]/g, '');
  const aliases: Record<string, string> = {
    bangalore: 'Bengaluru',
    bengaluru: 'Bengaluru',
    mumbai: 'Mumbai',
    bombay: 'Mumbai',
    delhi: 'Delhi',
    newdelhi: 'Delhi',
    hyderabad: 'Hyderabad',
    chennai: 'Chennai',
    madras: 'Chennai',
    pune: 'Pune',
  };
  return aliases[key] ?? null;
}

/** Great-circle distance in km. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

export function travelMinutes(distanceKm: number): number {
  return Math.max(1, Math.ceil((distanceKm / DELIVERY_SPEED_KMH) * 60));
}

/** Delivery ETA = dish prep time + travel time from the restaurant to the user. */
export function etaMinutes(prepMinutes: number, distanceKm: number): number {
  return prepMinutes + travelMinutes(distanceKm);
}
