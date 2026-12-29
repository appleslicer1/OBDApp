import type { Values } from '../obd/decode';
import { isCharging, power } from './charge';

type Num = number | null;
export interface Position { lat: number; lon: number }
/** km und kwh zählen ab Beginn der Fahrt, kwh abzüglich Rekuperation. */
export interface Point { t: number; lat: Num; lon: Num; v: number; km: number; kwh: number; soc: Num }
export interface Stop {
  t: number; end: number; lat: Num; lon: Num; from: number; to: number; kwh: Num; kw: Num;
  /** Während der Ladung lief die App nicht, und das Auto wurde inzwischen bewegt. */
  approx?: boolean;
}
export interface Trip {
  /** Beginn, zugleich Kennung. */
  id: number;
  points: Point[]; stops: Stop[];
  /** Letzte Bewegung und letzte Messung. */
  last: number; seen: number;
  km: number; used: number; regen: number;
  /** Verbrauch im Stand. Zählt erst, wenn die Fahrt weitergeht, sonst wächst sie nach dem Parken. */
  idle: number;
  driveMs: number;
  socStart: Num; soc: Num; stored: Num; odoStart: Num; odo: Num; outside: Num;
}

const POINT_MS = 3000;
/** Längere Lücken werden nicht hochgerechnet. */
const MAX_STEP_MS = 10_000;
const PAUSE_MS = 30 * 60_000;
/** Bis zu dieser Dauer gehört eine Ladung zur Fahrt, danach beginnt eine neue. */
const CHARGE_PAUSE_MS = 3 * 3_600_000;
const SOC_GAIN = 2;
const START_KMH = 5;
const MAX_POINTS = 5000;
/** Darunter ist es Rangieren und wird nicht gespeichert. */
export const MIN_KM = 0.3;

function begin(v: Values, now: number): Trip {
  const soc = v.I4_HVBAT_SOC ?? null;
  const odo = v.I4_ODO1 ?? null;
  return {
    id: now, points: [], stops: [], last: now, seen: now, km: 0, used: 0, regen: 0, idle: 0, driveMs: 0,
    socStart: soc, soc, stored: v.I4_HVBAT_E_STORED ?? null, odoStart: odo, odo, outside: v.I4_AAT ?? null,
  };
}

const place = (t: Trip) => {
  const p = [...t.points].reverse().find((q) => q.lat !== null);
  return { lat: p?.lat ?? null, lon: p?.lon ?? null };
};
const gainKwh = (t: Trip, v: Values) =>
  t.stored === null || v.I4_HVBAT_E_STORED == null ? null : Math.max(0, v.I4_HVBAT_E_STORED - t.stored);

/**
 * Verarbeitet eine Messung. Verändert trip, weil das mehrmals je Sekunde läuft, und gibt eine neue
 * Fahrt zurück, sobald eine beginnt.
 */
export function step(trip: Trip | null, v: Values, now: number, pos: Position | null): Trip | null {
  const speed = v.I4_VSS;
  if (speed == null) return trip;
  const kw = power(v);
  const soc = v.I4_HVBAT_SOC ?? null;
  if (!trip) {
    if (speed < START_KMH) return null;
    trip = begin(v, now);
  }
  const dt = now - trip.seen;
  const hours = dt <= MAX_STEP_MS ? dt / 3_600_000 : 0;
  const pause = now - trip.last;

  if (isCharging(v)) {
    trip.seen = now;
    if (soc === null || pause > CHARGE_PAUSE_MS) return trip;
    const at = trip.stops.at(-1);
    // Der Ladestand in trip stammt von der letzten Bewegung, also von vor der Ladung.
    if (at && at.t >= trip.last) {
      Object.assign(at, { end: now, to: soc, kwh: gainKwh(trip, v), kw: Math.max(at.kw ?? 0, -kw!) });
    } else {
      trip.stops.push({ t: now, end: now, ...(pos ?? place(trip)), from: trip.soc ?? soc, to: soc, kwh: gainKwh(trip, v), kw: -kw! });
    }
    return trip;
  }

  if (speed === 0) {
    trip.seen = now;
    if (kw !== null && kw > 0) trip.idle += kw * hours;
    return trip;
  }

  const charged = soc !== null && trip.soc !== null && soc - trip.soc >= SOC_GAIN && pause > 3 * 60_000;
  if (pause > PAUSE_MS && !(charged && pause < CHARGE_PAUSE_MS)) {
    return speed < START_KMH ? trip : step(null, v, now, pos);
  }
  if (charged) {
    const at = trip.stops.at(-1);
    if (at && at.t >= trip.last) {
      // Die App war nicht bis zum Ende der Ladung dabei.
      if (soc! - at.to >= 1) Object.assign(at, { end: now, to: soc, kwh: gainKwh(trip, v) });
    } else {
      const moved = trip.odo !== null && v.I4_ODO1 != null && v.I4_ODO1 - trip.odo > 1;
      trip.stops.push({
        t: trip.last, end: now, ...place(trip), from: trip.soc!, to: soc!, kwh: gainKwh(trip, v), kw: null,
        ...(moved && { approx: true }),
      });
    }
  }

  trip.used += trip.idle;
  trip.idle = 0;
  trip.km += speed * hours;
  trip.driveMs += hours * 3_600_000;
  if (kw !== null) trip[kw > 0 ? 'used' : 'regen'] += Math.abs(kw) * hours;
  Object.assign(trip, { last: now, seen: now });
  trip.soc = soc ?? trip.soc;
  trip.socStart ??= soc;
  trip.stored = v.I4_HVBAT_E_STORED ?? trip.stored;
  trip.odo = v.I4_ODO1 ?? trip.odo;
  trip.odoStart ??= trip.odo;
  trip.outside = v.I4_AAT ?? trip.outside;

  const prev = trip.points.at(-1);
  if (!prev || now - prev.t >= POINT_MS) {
    const r = (x: number, f: number) => Math.round(x * f) / f;
    trip.points.push({
      t: now, lat: pos && r(pos.lat, 1e5), lon: pos && r(pos.lon, 1e5),
      v: r(speed, 10), km: r(trip.km, 1000), kwh: r(trip.used - trip.regen, 10_000), soc: trip.soc,
    });
    const n = trip.points.length;
    if (n > MAX_POINTS) trip.points = trip.points.filter((_, i) => i % 2 === 0 || i === n - 1);
  }
  return trip;
}

/** Verbrauch je 100 km. Unter 300 m ist die Zahl zu unruhig. */
export function consumption(km: number, kwh: number): Num {
  return km < MIN_KM ? null : (kwh / km) * 100;
}

/** Kilometer, die der Kilometerstand mehr zeigt als die Aufzeichnung. Er zählt nur ganze Kilometer. */
export function missingKm(t: Trip): number {
  if (t.odo === null || t.odoStart === null) return 0;
  const diff = t.odo - t.odoStart - t.km;
  return diff > 2 ? diff : 0;
}

/** Geglättet über rund 400 m, sonst springt der Verbrauch bei jedem Gasstoß. */
export function localConsumption(points: Point[]): Num[] {
  let a = 0;
  let b = 0;
  return points.map((p) => {
    while (a < points.length - 1 && points[a + 1].km <= p.km - 0.2) a++;
    while (b < points.length - 1 && points[b].km < p.km + 0.2) b++;
    const km = points[b].km - points[a].km;
    return km < 0.05 ? null : ((points[b].kwh - points[a].kwh) / km) * 100;
  });
}

export type Mode = 'tempo' | 'verbrauch';
export const SCALES: Record<Mode, { unit: string; limits: number[]; colors: string[]; labels: string[] }> = {
  tempo: {
    unit: 'km/h', limits: [30, 60, 90, 120], colors: ['#ffe08a', '#fdb44b', '#f57c2a', '#d9381e', '#8e0f1f'],
    labels: ['unter 30', '30 bis 60', '60 bis 90', '90 bis 120', 'über 120'],
  },
  verbrauch: {
    unit: 'kWh/100 km', limits: [0, 12, 18, 24, 32], colors: ['#2f7de1', '#ffe08a', '#fdb44b', '#f57c2a', '#d9381e', '#8e0f1f'],
    labels: ['gewinnt Strom', 'unter 12', '12 bis 18', '18 bis 24', '24 bis 32', 'über 32'],
  },
};
export const bin = (mode: Mode, value: number) => {
  const i = SCALES[mode].limits.findIndex((l) => value < l);
  return i < 0 ? SCALES[mode].limits.length : i;
};

function metres(a: Position, b: Position): number {
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  return Math.hypot(x, (b.lat - a.lat) * rad) * 6_371_000;
}

export interface Line { bin: number | null; path: [number, number][] }
/** Fasst aufeinanderfolgende Abschnitte gleicher Farbe zusammen. Über Aufzeichnungslücken geht keine Linie. */
export function lines(points: Point[], mode: Mode): Line[] {
  const use = localConsumption(points);
  const out: Line[] = [];
  let open = false;
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1], points[i]];
    if (p.lat === null || p.lon === null || q.lat === null || q.lon === null
      || metres(p as Position, q as Position) > 1000) {
      open = false;
      continue;
    }
    const value = mode === 'tempo' ? (p.v + q.v) / 2 : use[i];
    const b = value === null ? null : bin(mode, value);
    const line = out.at(-1);
    if (open && line && line.bin === b) line.path.push([q.lat, q.lon]);
    else out.push({ bin: b, path: [[p.lat, p.lon], [q.lat, q.lon]] });
    open = true;
  }
  return out;
}

const two = (n: number) => String(n).padStart(2, '0');
function stamp(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

export function toTable(trips: Trip[]): string {
  const f = (x: Num, digits: number) => x?.toFixed(digits).replace('.', ',') ?? '';
  const out = [['Fahrt', 'Zeit', 'Kilometer', 'Tempo km/h', 'Verbrauch kWh/100 km', 'Verbrauch gesamt kWh', 'Ladestand %', 'Breite', 'Länge', 'Ladestopp']];
  for (const t of [...trips].sort((a, b) => a.id - b.id)) {
    const use = localConsumption(t.points);
    const rows = [
      ...t.points.map((p, i) => ({
        t: p.t, cells: [f(p.km, 3), f(p.v, 1), f(use[i], 1), f(p.kwh, 3), f(p.soc, 2), f(p.lat, 5), f(p.lon, 5), ''],
      })),
      ...t.stops.map((s) => ({
        t: s.t,
        cells: ['', '0,0', '', '', f(s.from, 2), f(s.lat, 5), f(s.lon, 5),
          `${f(s.from, 0)} auf ${f(s.to, 0)} %, ${f(s.kwh, 1) || '?'} kWh, bis ${stamp(s.end)}`],
      })),
    ].sort((a, b) => a.t - b.t);
    for (const r of rows) out.push([stamp(t.id), stamp(r.t), ...r.cells]);
  }
  return out.map((r) => r.join('\t')).join('\n');
}

/** Erfundene Fahrten für die Demo. Die Linie folgt grob der A9 und keiner echten Aufzeichnung. */
export function demoTrips(now: number): Trip[] {
  const make = (start: number, way: [number, number][], stopAt: number | null, cruise: number): Trip => {
    const v: Values = { I4_HVBAT_V: 400, I4_HVBAT_SOC: 72, I4_HVBAT_E_STORED: 53, I4_AAT: 7, I4_ODO1: 24_800, I4_VSS: 0 };
    let t = start;
    let trip: Trip | null = null;
    let leg = 0;
    let on = 0;
    let stopped = false;
    for (let i = 0; leg < way.length - 1; i++) {
      const edge = Math.min(leg, way.length - 2 - leg);
      const speed = Math.max(18, (edge === 0 ? 40 : edge === 1 ? 75 : cruise) + 22 * Math.sin(i / 11) + 9 * Math.sin(i / 3));
      const kw = speed * (0.09 + (speed / 100) ** 2 * 0.1) + 24 * Math.sin(i / 5);
      const [a, b] = [way[leg], way[leg + 1]].map(([lat, lon]) => ({ lat, lon }));
      const length = metres(a, b);
      const at = on / length;
      const pos = { lat: a.lat + (b.lat - a.lat) * at, lon: a.lon + (b.lon - a.lon) * at };
      const soc: number = v.I4_HVBAT_SOC! - (kw * 5) / 3600 / 0.74;
      Object.assign(v, { I4_VSS: speed, I4_HVBAT_CURRENT: (kw * 1000) / 400, I4_HVBAT_SOC: soc, I4_HVBAT_E_STORED: soc * 0.74 });
      trip = step(trip, v, t, pos);
      t += 5000;
      on += (speed / 3.6) * 5;
      while (leg < way.length - 1 && on >= metres({ lat: way[leg][0], lon: way[leg][1] }, { lat: way[leg + 1][0], lon: way[leg + 1][1] })) {
        on -= metres({ lat: way[leg][0], lon: way[leg][1] }, { lat: way[leg + 1][0], lon: way[leg + 1][1] });
        leg++;
        if (leg === way.length - 1) break;
      }
      if (leg === stopAt && !stopped) {
        stopped = true;
        for (let k = 0; k < 40; k++, t += 30_000) {
          const next: number = v.I4_HVBAT_SOC! + 0.9;
          Object.assign(v, { I4_VSS: 0, I4_HVBAT_CURRENT: -(150 - k * 2) * 2.5, I4_HVBAT_SOC: next, I4_HVBAT_E_STORED: next * 0.74 });
          step(trip, v, t, pos);
        }
      }
    }
    trip!.odo = trip!.odoStart! + Math.round(trip!.km);
    return trip!;
  };
  const long: [number, number][] = [
    [48.1374, 11.5755], [48.1612, 11.5862], [48.1928, 11.6135], [48.2496, 11.6402], [48.3275, 11.6078], [48.4021, 11.5889],
    [48.4712, 11.5517], [48.5533, 11.5102], [48.6317, 11.4986], [48.7089, 11.4731], [48.7552, 11.4548], [48.7651, 11.4237],
  ];
  const short: [number, number][] = [[48.1374, 11.5755], [48.1291, 11.5583], [48.1188, 11.5361], [48.1102, 11.4985], [48.0975, 11.4612], [48.0894, 11.4401]];
  return [make(now - 3 * 3_600_000, long, 6, 118), make(now - 27 * 3_600_000, short, null, 62)];
}

const PREFIX = 'fahrt-';
type Packed = [dt: number, lat: Num, lon: Num, v: number, km: number, kwh: number, soc: Num];
/** Ohne Feldnamen passt etwa die doppelte Strecke in den Speicher. */
const pack = (t: Trip) => JSON.stringify({
  ...t, points: t.points.map((p): Packed => [p.t - t.id, p.lat, p.lon, p.v, p.km, p.kwh, p.soc]),
});
function unpack(json: string | null): Trip[] {
  try {
    const t = JSON.parse(json ?? 'null') as (Omit<Trip, 'points'> & { points: Packed[] }) | null;
    if (!t || !Array.isArray(t.points) || !Array.isArray(t.stops)) return [];
    return [{ ...t, points: t.points.map(([dt, lat, lon, v, km, kwh, soc]) => ({ t: t.id + dt, lat, lon, v, km, kwh, soc })) }];
  } catch {
    return [];
  }
}
export function loadTrips(): Trip[] {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((k) => k.startsWith(PREFIX));
    return keys.flatMap((k) => unpack(localStorage.getItem(k))).sort((a, b) => b.id - a.id);
  } catch {
    return [];
  }
}
/** false heißt: Der Speicher ist voll oder gesperrt. */
export function saveTrip(t: Trip): boolean {
  if (t.km < MIN_KM) return true;
  try {
    localStorage.setItem(PREFIX + t.id, pack(t));
    return true;
  } catch {
    return false;
  }
}
export function deleteTrip(id: number): void {
  try {
    localStorage.removeItem(PREFIX + id);
  } catch {
    // Speicher gesperrt: Dann ist auch nichts gespeichert.
  }
}
