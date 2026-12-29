import { expect, it } from 'vitest';
import { cockpitSoc, flow, isCharging, record, type ChargeSession } from './charge';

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
