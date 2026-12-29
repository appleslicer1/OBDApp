import type { Values } from '../obd/decode';

type Num = number | null;
/** Alles nach temp fehlt in Aufzeichnungen älterer Versionen. */
export interface Sample {
  t: number; soc: number; kw: number; temp: Num;
  tempMin?: Num; tempMax?: Num; outside?: Num; cockpit?: Num; volts?: Num; amps?: Num; stored?: Num; cellMin?: Num; cellMax?: Num;
}
export interface ChargeSession { samples: Sample[]; startKwh: Num; kwh: Num; note?: string }
/** Der erste Messpunkt bleibt immer erhalten, sein Zeitpunkt kennzeichnet die Ladung. */
export const chargeId = (s: ChargeSession) => s.samples[0].t;

const EVERY_MS = 5000;
/** Nach so langer Pause beginnt eine neue Aufzeichnung. */
const GAP_MS = 15 * 60_000;
const MAX = 2000;

/** Positiv heißt aus dem Akku, negativ in den Akku. */
export function power(v: Values): number | null {
  const [volts, amps] = [v.I4_HVBAT_V, v.I4_HVBAT_CURRENT];
  return volts == null || amps == null ? null : (volts * amps) / 1000;
}

/** Beim Rollen fließt auch Strom in den Akku, darum zählt nur der Stand. */
export function isCharging(v: Values): boolean {
  const kw = power(v);
  return kw !== null && kw < -0.5 && v.I4_VSS === 0;
}

/**
 * Ladestand wie im Cockpit: Energieinhalt durch nutzbare Kapazität. I4_HVBAT_SOC rechnet die
 * Reserve des Akkus mit und liegt darum einige Prozentpunkte höher.
 */
export function cockpitSoc(v: Values): number | null {
  const [kwh, cap] = [v.I4_HVBAT_E_STORED, v.I4_HVBAT_E_CAP];
  return kwh == null || !cap ? null : Math.min(100, Math.max(0, (kwh / cap) * 100));
}

export type Flow = 'drive' | 'regen' | 'charge' | null;
export function flow(v: Values): Flow {
  const kw = power(v);
  if (kw === null || Math.abs(kw) < 0.5) return null;
  if (kw > 0) return 'drive';
  if (isCharging(v)) return 'charge';
  return v.I4_VSS ? 'regen' : null;
}

export function record(s: ChargeSession | null, v: Values, now: number): ChargeSession | null {
  const soc = v.I4_HVBAT_SOC;
  if (!isCharging(v) || soc == null) return s;
  const last = s?.samples.at(-1);
  // Ein deutlich niedrigerer Ladestand heißt: Dazwischen wurde gefahren.
  const fresh = !s || !last || now - last.t > GAP_MS || soc < last.soc - 1;
  if (!fresh && now - last.t < EVERY_MS) return s;
  const stored = v.I4_HVBAT_E_STORED ?? null;
  const r = (x: number | null | undefined) => (x == null ? null : Math.round(x * 1000) / 1000);
  const sample: Sample = {
    t: now, soc, kw: r(-power(v)!)!, temp: r(v.I4_HVBAT_T),
    tempMin: r(v.I4_HVBAT_CT_MIN), tempMax: r(v.I4_HVBAT_CT_MAX), outside: r(v.I4_AAT), cockpit: r(cockpitSoc(v)),
    volts: r(v.I4_HVBAT_V), amps: r(-v.I4_HVBAT_CURRENT!), stored: r(stored),
    cellMin: r(v.I4_CELL_V_MIN), cellMax: r(v.I4_CELL_V_MAX),
  };
  if (fresh) return { samples: [sample], startKwh: stored, kwh: 0 };
  const startKwh = s.startKwh ?? stored;
  let samples = [...s.samples, sample];
  // Lange AC-Ladungen ausdünnen; der erste und der letzte Punkt bleiben.
  if (samples.length > MAX) samples = samples.filter((_, i) => i % 2 === 0 || i === samples.length - 1);
  return { ...s, samples, startKwh, kwh: startKwh === null || stored === null ? s.kwh : stored - startKwh };
}

const COLUMNS: [string, (s: Sample, start: number) => Num | undefined, digits: number][] = [
  ['Minute', (s, start) => (s.t - start) / 60_000, 2],
  ['Ladestand %', (s) => s.soc, 2],
  ['Ladestand Cockpit %', (s) => s.cockpit, 2],
  ['Leistung kW', (s) => s.kw, 2],
  ['Akku kälteste Zelle °C', (s) => s.tempMin, 2],
  ['Akku °C', (s) => s.temp, 2],
  ['Akku wärmste Zelle °C', (s) => s.tempMax, 2],
  ['Außen °C', (s) => s.outside, 1],
  ['Spannung V', (s) => s.volts, 2],
  ['Strom A', (s) => s.amps, 2],
  ['Energieinhalt kWh', (s) => s.stored, 2],
  ['Niedrigste Zellspannung V', (s) => s.cellMin, 3],
  ['Höchste Zellspannung V', (s) => s.cellMax, 3],
];

/** Mit Tabulatoren und Dezimalkomma verteilen Numbers und Excel die Werte beim Einfügen auf Spalten. */
export function toTable(charges: ChargeSession[]): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const stamp = (t: number) => {
    const d = new Date(t);
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
  };
  const lines = [['Beginn', 'Notiz', 'Zeit', ...COLUMNS.map(([name]) => name)]];
  for (const c of [...charges].sort((a, b) => chargeId(a) - chargeId(b))) {
    const begin = chargeId(c);
    const note = (c.note ?? '').replace(/\s+/g, ' ').trim();
    for (const s of c.samples) {
      const cells = COLUMNS.map(([, get, digits]) => get(s, begin)?.toFixed(digits).replace('.', ',') ?? '');
      lines.push([stamp(begin), note, stamp(s.t), ...cells]);
    }
  }
  return lines.map((l) => l.join('\t')).join('\n');
}

/** Zwei erfundene Ladungen für die Demo, warm und kalt. */
export function demoCharges(now: number): ChargeSession[] {
  const make = (end: number, start: number, limit: number, note: string): ChargeSession => {
    const samples: Sample[] = [];
    let kwh = 0;
    for (let i = 0, soc = 12; soc < 80; i++) {
      const warm = soc < 16 ? 90 + (soc - 12) * 26 : soc < 32 ? 194 - (soc - 16) * 1.2 : Math.max(62, 175 - (soc - 32) * 2.4);
      const temp = start + (soc - 12) * 0.35;
      const kw = Math.min(warm, limit + (soc - 12) * 1.5) + 2 * Math.sin(i / 3);
      const volts = 360 + soc * 0.8;
      samples.push({
        t: i * 10_000, soc, kw, temp, tempMin: temp - 1.5, tempMax: temp + 2, outside: start / 3, cockpit: Math.max(0, soc - 3),
        volts, amps: (kw * 1000) / volts, stored: 7 + kwh, cellMin: volts / 108 - 0.01, cellMax: volts / 108 + 0.01,
      });
      soc += ((kw * 10) / 3600 / 77) * 100;
      kwh += (kw * 10) / 3600;
    }
    const shift = end - samples.at(-1)!.t;
    return { samples: samples.map((s) => ({ ...s, t: s.t + shift })), startKwh: 7, kwh, note };
  };
  return [make(now, 24, 400, 'Demo, Akku warm'), make(now - 3 * 86_400_000, 6, 55, 'Demo, Akku kalt')];
}

const PREFIX = 'ladung-';
/** Bis hierher speicherte die App nur eine Ladung. */
const OLD_KEY = 'letzte-ladung';

function parse(json: string | null): ChargeSession | null {
  try {
    const s = JSON.parse(json ?? 'null') as ChargeSession | null;
    return Array.isArray(s?.samples) && s.samples.length ? s : null;
  } catch {
    return null;
  }
}

/** Neueste zuerst. */
export function loadCharges(): ChargeSession[] {
  try {
    const old = parse(localStorage.getItem(OLD_KEY));
    if (old && saveCharge(old)) localStorage.removeItem(OLD_KEY);
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!);
    return keys.filter((k) => k.startsWith(PREFIX)).map((k) => parse(localStorage.getItem(k)))
      .filter((s) => s !== null).sort((a, b) => chargeId(b) - chargeId(a));
  } catch {
    return [];
  }
}
/** false heißt: Der Speicher ist voll oder gesperrt. */
export function saveCharge(s: ChargeSession): boolean {
  try {
    localStorage.setItem(PREFIX + chargeId(s), JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}
export function deleteCharge(id: number): void {
  try {
    localStorage.removeItem(PREFIX + id);
  } catch {
    // Speicher gesperrt: Dann ist auch nichts gespeichert.
  }
}
