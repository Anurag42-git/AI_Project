import { describe, expect, it } from 'vitest';
import { deriveOrderStatus, isRestaurantOpenNow, isWithinOpenHours, parseOpenHours } from '@/lib/time';
import { etaMinutes, haversineKm, normalizeCity, travelMinutes } from '@/lib/geo';

/** 2026-12-27 19:00 IST = 13:30 UTC */
const atIst = (hour: number, minute = 0) => new Date(Date.UTC(2026, 11, 27, hour - 5, minute - 30));

describe('opening hours in Asia/Kolkata', () => {
  it('parses HH:MM-HH:MM', () => {
    expect(parseOpenHours('10:00-23:00')).toEqual({ start: 600, end: 1380 });
    expect(parseOpenHours('18:00-02:00')).toEqual({ start: 1080, end: 120 });
    expect(parseOpenHours('whenever')).toBeNull();
  });

  it('evaluates daytime hours', () => {
    expect(isWithinOpenHours('10:00-23:00', atIst(9, 59))).toBe(false);
    expect(isWithinOpenHours('10:00-23:00', atIst(10, 0))).toBe(true);
    expect(isWithinOpenHours('10:00-23:00', atIst(22, 59))).toBe(true);
    expect(isWithinOpenHours('10:00-23:00', atIst(23, 0))).toBe(false);
  });

  it('evaluates overnight hours such as 18:00-02:00', () => {
    expect(isWithinOpenHours('18:00-02:00', atIst(17, 59))).toBe(false);
    expect(isWithinOpenHours('18:00-02:00', atIst(18, 0))).toBe(true);
    expect(isWithinOpenHours('18:00-02:00', atIst(23, 30))).toBe(true);
    expect(isWithinOpenHours('18:00-02:00', atIst(1, 59))).toBe(true);
    expect(isWithinOpenHours('18:00-02:00', atIst(2, 0))).toBe(false);
  });

  it('is_open=false always closes a restaurant even inside its hours', () => {
    expect(isRestaurantOpenNow({ isOpen: false, openHours: '00:00-23:59' }, atIst(12))).toBe(false);
    expect(isRestaurantOpenNow({ isOpen: true, openHours: '10:00-23:00' }, atIst(12))).toBe(true);
    expect(isRestaurantOpenNow({ isOpen: true, openHours: 'garbage' }, atIst(12))).toBe(false);
  });
});

describe('order lifecycle derived from placed_at', () => {
  const placed = new Date('2026-12-27T12:00:00Z');
  const at = (seconds: number) => new Date(placed.getTime() + seconds * 1000);

  it('moves PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED', () => {
    expect(deriveOrderStatus(placed, null, at(0))).toBe('PLACED');
    expect(deriveOrderStatus(placed, null, at(44))).toBe('PLACED');
    expect(deriveOrderStatus(placed, null, at(45))).toBe('ACCEPTED');
    expect(deriveOrderStatus(placed, null, at(120))).toBe('PREPARING');
    expect(deriveOrderStatus(placed, null, at(300))).toBe('OUT_FOR_DELIVERY');
    expect(deriveOrderStatus(placed, null, at(900))).toBe('DELIVERED');
    expect(deriveOrderStatus(placed, null, at(99999))).toBe('DELIVERED');
  });

  it('is CANCELLED as soon as cancelled_at is set', () => {
    expect(deriveOrderStatus(placed, at(30), at(20))).toBe('CANCELLED');
    expect(deriveOrderStatus(placed, at(200), at(500))).toBe('CANCELLED');
  });
});

describe('ETA and cities', () => {
  it('ETA = prep + distance travel time at 20 km/h', () => {
    expect(travelMinutes(0)).toBe(1);
    expect(travelMinutes(7)).toBe(21);
    expect(etaMinutes(10, 7)).toBe(31);
    expect(haversineKm(12.9716, 77.5946, 12.9716, 77.5946)).toBe(0);
    expect(haversineKm(12.9716, 77.5946, 13.04221, 77.61355)).toBeGreaterThan(7);
  });

  it('normalises city aliases', () => {
    expect(normalizeCity('bangalore')).toBe('Bengaluru');
    expect(normalizeCity('New Delhi')).toBe('Delhi');
    expect(normalizeCity('mumbai')).toBe('Mumbai');
    expect(normalizeCity('Atlantis')).toBeNull();
  });
});
