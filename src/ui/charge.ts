import type { Values } from '../obd/decode';

export interface Sample { t: number; soc: number; kw: number; temp: number | null }
export interface ChargeSession { samples: Sample[]; startKwh: number | null; kwh: number | null }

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
  const sample = { t: now, soc, kw: -power(v)!, temp: v.I4_HVBAT_T ?? null };
  if (fresh) return { samples: [sample], startKwh: stored, kwh: 0 };
  const startKwh = s.startKwh ?? stored;
  let samples = [...s.samples, sample];
  // Lange AC-Ladungen ausdünnen; der erste und der letzte Punkt bleiben.
  if (samples.length > MAX) samples = samples.filter((_, i) => i % 2 === 0 || i === samples.length - 1);
  return { samples, startKwh, kwh: startKwh === null || stored === null ? s.kwh : stored - startKwh };
}

/** Erfundene Ladekurve für die Demo. */
export function demoCharge(now: number): ChargeSession {
  const samples: Sample[] = [];
  for (let i = 0, soc = 12; soc < 80; i++) {
    const kw = soc < 16 ? 90 + (soc - 12) * 26 : soc < 32 ? 194 - (soc - 16) * 1.2 : Math.max(62, 175 - (soc - 32) * 2.4);
    samples.push({ t: i * 10_000, soc, kw: kw + 2 * Math.sin(i / 3), temp: 22 + (soc - 12) * 0.35 });
    soc += ((kw * 10) / 3600 / 77) * 100;
  }
  const end = samples.at(-1)!.t;
  return { samples: samples.map((s) => ({ ...s, t: now - end + s.t })), startKwh: 0, kwh: 52.4 };
}

const KEY = 'letzte-ladung';
export function load(): ChargeSession | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as ChargeSession | null;
    return Array.isArray(s?.samples) && s.samples.length ? s : null;
  } catch {
    return null;
  }
}
export function save(s: ChargeSession): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Speicher voll oder gesperrt: Die Aufzeichnung läuft trotzdem weiter.
  }
}
