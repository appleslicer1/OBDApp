import { afterEach, expect, it, vi } from 'vitest';
import { chargeId, cockpitSoc, deleteCharge, flow, isCharging, loadCharges, record, saveCharge, toTable, type ChargeSession } from './charge';

const at = (soc: number, amps = -268, speed = 0, kwh = 38) =>
  ({ I4_HVBAT_V: 430, I4_HVBAT_CURRENT: amps, I4_VSS: speed, I4_HVBAT_SOC: soc, I4_HVBAT_E_STORED: kwh });

it('unterscheidet Laden von Rekuperation und Fahren', () => {
  expect(isCharging(at(50))).toBe(true);
  expect(isCharging(at(50, -80, 60))).toBe(false);
  expect(isCharging(at(50, 18, 15))).toBe(false);
  expect(isCharging({ ...at(50), I4_VSS: null })).toBe(false);
});

it('zeichnet eine Ladung auf und beginnt nach Fahrt oder Pause neu', () => {
  let s: ChargeSession | null = record(null, at(50), 0);
  expect(record(s, at(50), 1000)).toBe(s);
  s = record(s, at(51, -268, 0, 39), 6000);
  expect(s?.samples.map((p) => Math.round(p.kw))).toEqual([115, 115]);
  expect(s?.kwh).toBe(1);
  expect(record(s, at(51, 20, 30), 12_000)).toBe(s);
  expect(record(s, at(45), 60_000)?.samples).toHaveLength(1);
  expect(record(s, at(52), 60 * 60_000)?.samples).toHaveLength(1);
});

it('dünnt lange Aufzeichnungen aus', () => {
  let s: ChargeSession | null = null;
  for (let i = 0; i < 5000; i++) s = record(s, at(20 + i / 100), i * 5000);
  expect(s!.samples.length).toBeLessThanOrEqual(2000);
  expect(s!.samples[0].t).toBe(0);
  expect(s!.samples.at(-1)!.t).toBe(4999 * 5000);
});

it('bestimmt die Richtung des Stroms', () => {
  expect(flow(at(50))).toBe('charge');
  expect(flow(at(50, -80, 60))).toBe('regen');
  expect(flow(at(50, 80, 60))).toBe('drive');
  expect(flow(at(50, 0.5, 0))).toBeNull();
  expect(flow({ ...at(50), I4_VSS: null })).toBeNull();
});

it('rechnet den Ladestand im Cockpit aus Energie und Kapazität', () => {
  expect(cockpitSoc({ I4_HVBAT_E_STORED: 52.5, I4_HVBAT_E_CAP: 77.16 })).toBeCloseTo(68.04);
  expect(cockpitSoc({ I4_HVBAT_E_STORED: 52.5, I4_HVBAT_E_CAP: null })).toBeNull();
});

afterEach(() => { vi.unstubAllGlobals(); });
function storage(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
  });
  return m;
}

it('exportiert Temperaturen und Leistung als Tabelle', () => {
  const v = { ...at(50), I4_HVBAT_T: 31.25, I4_HVBAT_CT_MIN: 29.5, I4_HVBAT_CT_MAX: 33, I4_AAT: 7.5, I4_HVBAT_E_CAP: 76 };
  const start = new Date(2026, 11, 29, 9, 5, 0).getTime();
  const s = { ...record(record(null, v, start), { ...v, I4_AAT: null }, start + 30_000)!, note: 'Ionity\t300\nkW' };
  const lines = toTable([s]).split('\n').map((l) => l.split('\t'));
  expect(lines).toHaveLength(3);
  expect(new Set(lines.map((l) => l.length)).size).toBe(1);
  const cell = (row: number, name: string) => lines[row][lines[0].indexOf(name)];
  expect(cell(1, 'Zeit')).toBe('2026-12-29 09:05:00');
  expect(cell(2, 'Minute')).toBe('0,50');
  expect(cell(1, 'Leistung kW')).toBe('115,24');
  expect(cell(1, 'Strom A')).toBe('268,00');
  expect(cell(1, 'Ladestand Cockpit %')).toBe('50,00');
  expect(cell(1, 'Akku kälteste Zelle °C')).toBe('29,50');
  expect(cell(1, 'Notiz')).toBe('Ionity 300 kW');
  expect(cell(2, 'Außen °C')).toBe('');
});

it('speichert mehrere Ladungen, übernimmt die alte und löscht einzeln', () => {
  const m = storage({
    'letzte-ladung': JSON.stringify({ samples: [{ t: 1000, soc: 40, kw: 100, temp: 20 }], startKwh: 30, kwh: 0 }),
    'ladung-5': '{kaputt', dongle: '{}',
  });
  saveCharge(record(null, at(50), 9000)!);
  expect(loadCharges().map(chargeId)).toEqual([9000, 1000]);
  expect(m.has('letzte-ladung')).toBe(false);
  expect(toTable(loadCharges()).split('\n')).toHaveLength(3);
  deleteCharge(9000);
  expect(loadCharges().map(chargeId)).toEqual([1000]);
});

it('meldet einen vollen Speicher und behält die Notiz beim Weiterladen', () => {
  vi.stubGlobal('localStorage', { setItem: () => { throw new Error('voll'); } });
  const s = { ...record(null, at(50), 0)!, note: 'Säule' };
  expect(saveCharge(s)).toBe(false);
  expect(record(s, at(51), 6000)?.note).toBe('Säule');
});
