import { afterEach, expect, it, vi } from 'vitest';
import type { Values } from '../obd/decode';
import { consumption, deleteTrip, demoTrips, lines, loadTrips, missingKm, saveTrip, step, toTable, type Point, type Trip } from './trip';

const car = (speed: number, kw: number, soc = 60, odo = 1000): Values => ({
  I4_VSS: speed, I4_HVBAT_V: 400, I4_HVBAT_CURRENT: (kw * 1000) / 400, I4_HVBAT_SOC: soc, I4_HVBAT_E_STORED: soc * 0.75, I4_ODO1: odo,
});
const HOUR = 3_600_000;
/** Fährt eine Weile konstant, Messung jede Sekunde. */
function drive(trip: Trip | null, from: number, seconds: number, v: Values, pos = { lat: 48, lon: 11 }) {
  let t = trip;
  for (let s = 0; s <= seconds; s++) t = step(t, v, from + s * 1000, { lat: pos.lat + s * 0.0002, lon: pos.lon });
  return t!;
}

it('rechnet Strecke, Verbrauch und Rückgewinnung', () => {
  let t = drive(null, 0, 1800, car(100, 20));
  expect(t.km).toBeCloseTo(50, 1);
  expect(consumption(t.km, t.used - t.regen)).toBeCloseTo(20, 1);
  t = drive(t, 1801_000, 360, car(50, -30));
  expect(t.regen).toBeCloseTo(3, 1);
  expect(t.points.length).toBeGreaterThan(700);
  expect(missingKm(t)).toBe(0);
});

it('beginnt erst beim Losfahren und rechnet Lücken nicht hoch', () => {
  expect(step(null, car(0, 1), 0, null)).toBeNull();
  expect(step(null, { ...car(50, 1), I4_VSS: null }, 0, null)).toBeNull();
  const t = drive(null, 0, 60, car(60, 10));
  drive(t, 5 * 60_000, 60, car(60, 10, 59, 1008));
  expect(t.km).toBeCloseTo(2, 1);
  expect(missingKm(t)).toBeCloseTo(6, 1);
});

it('zählt Standverbrauch an der Ampel, aber nicht nach dem Parken', () => {
  const t = drive(null, 0, 60, car(60, 10));
  const before = t.used;
  drive(t, 61_000, 60, car(0, 6));
  expect(t.used).toBe(before);
  step(t, car(60, 10), 122_000, null);
  expect(t.used - before).toBeCloseTo(0.1, 1);
});

it('beginnt nach langer Pause eine neue Fahrt', () => {
  const t = drive(null, 0, 60, car(60, 10));
  expect(step(t, car(60, 10), 20 * 60_000, null)).toBe(t);
  expect(step(t, car(60, 10), 2 * HOUR, null)?.id).toBe(2 * HOUR);
});

it('trägt einen beobachteten Ladestopp ein und führt die Fahrt fort', () => {
  const t = drive(null, 0, 60, car(60, 10, 20));
  for (let m = 2; m <= 40; m++) step(t, car(0, -120, 18 + m), m * 60_000, { lat: 48.5, lon: 11.5 });
  expect(step(t, car(60, 10, 58), 42 * 60_000, null)).toBe(t);
  expect(t.stops).toHaveLength(1);
  expect(t.stops[0]).toMatchObject({ from: 20, to: 58, lat: 48.5, end: 40 * 60_000 });
  expect(t.stops[0].kwh).toBeCloseTo(28.5);
  expect(t.stops[0].kw).toBeCloseTo(120);
  expect(t.regen).toBe(0);
});

it('erkennt einen Ladestopp auch, wenn die App dabei geschlossen war', () => {
  const t = drive(null, 0, 60, car(60, 10, 20));
  const spot = t.points.at(-1)!;
  expect(step(t, car(60, 10, 70), 45 * 60_000, null)).toBe(t);
  expect(t.stops).toMatchObject([{ from: 20, to: 70, t: 60_000, end: 45 * 60_000, lat: spot.lat }]);
  expect(t.stops[0].approx).toBeUndefined();
  const moved = drive(null, 0, 60, car(60, 10, 20));
  step(moved, car(60, 10, 70, 1030), 45 * 60_000, null);
  expect(moved.stops[0].approx).toBe(true);
});

it('ergänzt eine nur anfangs beobachtete Ladung und trennt Laden über Nacht ab', () => {
  const t = drive(null, 0, 60, car(60, 10, 20));
  step(t, car(0, -120, 21), 2 * 60_000, null);
  step(t, car(60, 10, 70), 40 * 60_000, null);
  expect(t.stops).toMatchObject([{ from: 20, to: 70, end: 40 * 60_000 }]);
  const night = drive(null, 0, 60, car(60, 10, 20));
  step(night, car(0, -11, 21), 2 * 60_000, null);
  expect(step(night, car(60, 10, 90), 9 * HOUR, null)?.id).toBe(9 * HOUR);
  expect(night.stops).toHaveLength(1);
});

it('färbt nach Tempo oder Verbrauch und verbindet keine Lücken', () => {
  const p = (km: number, v: number, kwh: number, lat: number | null): Point => ({ t: km * 1000, km, v, kwh, lat, lon: lat && 11, soc: 50 });
  const pts = [p(0, 50, 0, 48), p(0.5, 50, 0.05, 48.0045), p(1, 50, 0.1, 48.009), p(1.5, 130, 0.3, 48.0135), p(2, 130, 0.5, 48.018), p(2.1, 130, 0.5, null), p(9, 130, 2, 48.09), p(9.5, 130, 1.9, 48.0945)];
  expect(lines(pts, 'tempo').map((l) => [l.bin, l.path.length])).toEqual([[1, 3], [3, 2], [4, 2], [4, 2]]);
  const use = lines(pts, 'verbrauch');
  expect(use[0].bin).toBe(1);
  expect(use.at(-1)!.bin).toBe(0);
});

it('hält lange Fahrten klein und speichert Rangieren nicht', () => {
  const m = new Map<string, string>([['fahrt-7', '{kaputt'], ['ladung-1', '{}']]);
  vi.stubGlobal('localStorage', {
    get length() { return m.size; }, key: (i: number) => [...m.keys()][i],
    getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, x: string) => m.set(k, x), removeItem: (k: string) => m.delete(k),
  });
  let t: Trip | null = null;
  for (let s = 0; s < 40_000; s += 3) t = step(t, car(110, 20), 5 + s * 1000, { lat: 48 + s * 1e-4, lon: 11 });
  expect(t!.points.length).toBeLessThanOrEqual(5000);
  saveTrip(drive(null, 0, 5, car(20, 3)));
  expect(loadTrips()).toHaveLength(0);
  saveTrip(t!);
  expect(loadTrips()).toEqual([t]);
  expect(m.get('fahrt-5')!.length).toBeLessThan(330_000);
  deleteTrip(5);
  expect(loadTrips()).toHaveLength(0);
});
afterEach(() => { vi.unstubAllGlobals(); });

it('liefert Demofahrten mit Ladestopp und eine Tabelle ohne verrutschte Spalten', () => {
  const [long, short] = demoTrips(Date.now());
  expect(long.stops).toHaveLength(1);
  expect(long.km).toBeGreaterThan(60);
  expect(consumption(long.km, long.used - long.regen)).toBeGreaterThan(12);
  expect(consumption(long.km, long.used - long.regen)).toBeLessThan(30);
  expect(short.stops).toHaveLength(0);
  const rows = toTable([long, short]).split('\n').map((r) => r.split('\t').length);
  expect(new Set(rows)).toEqual(new Set([10]));
});
