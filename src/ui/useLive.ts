import { useEffect, useRef, useState } from 'react';
import type { Values } from '../obd/decode';
import type { Elm } from '../obd/elm';
import { chargeId, deleteCharge, demoCharges, loadCharges, record, saveCharge, type ChargeSession } from './charge';

export type Tab = 'live' | 'fahrten' | 'laden' | 'reifen' | 'diagnose';

/** Abstand in Sekunden; 0 heißt: in jeder Runde. Gleiche Steuergeräte stehen zusammen, das spart Umschalten. */
type Plan = [ecu: string, did: string, every: number][];
const CORE: Plan = [
  ['07', 'E54D', 0], ['07', 'E561', 0], ['07', 'E5CE', 5], ['07', 'E5C7', 5], ['07', 'DDC0', 15],
  ['07', 'E553', 15], ['07', 'E545', 600],
  ['60', 'D107', 1.5], ['60', 'D112', 60], ['60', 'D10D', 60],
];
const TYRES: Plan = [['29', 'DC98', 10], ['29', 'DC99', 10], ['29', 'DC9A', 10], ['29', 'DC9B', 10]];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Hält das Display an, sonst trennt iOS die Verbindung. Nicht jeder Browser kann das. */
function useAwake(on: boolean): void {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let lock: { release(): Promise<void> } | null = null;
    let active = true;
    const request = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock.request('screen').then((l) => {
        if (active) lock = l;
        else void l.release();
      }, () => undefined);
    };
    request();
    document.addEventListener('visibilitychange', request);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', request);
      void lock?.release();
    };
  }, [on]);
}

export function useLive(elm: Elm | null, tab: Tab, demo: boolean, onSample: (v: Values, now: number) => void) {
  const [values, setValues] = useState<Values>({});
  const [fresh, setFresh] = useState(true);
  const [charges, setCharges] = useState<ChargeSession[]>([]);
  const [saved, setSaved] = useState(true);
  const latest = useRef<Values>({});
  /** Neueste zuerst. Nur die erste kann noch wachsen. */
  const all = useRef<ChargeSession[]>([]);
  const due = useRef(new Map<string, number>());
  const sample = useRef(onSample);
  sample.current = onSample;
  useAwake(elm !== null);

  useEffect(() => {
    latest.current = {};
    due.current.clear();
    all.current = demo ? demoCharges(Date.now()) : loadCharges();
    setValues({});
    setFresh(true);
    setCharges(all.current);
    setSaved(true);
  }, [elm, demo]);

  const paused = tab === 'diagnose';
  const tyres = tab === 'reifen';
  useEffect(() => {
    if (!elm || paused) return;
    let active = true;
    let lastOk = Date.now();
    const plan = tyres ? [...CORE, ...TYRES] : CORE;
    (async () => {
      while (active) {
        for (const [ecu, did, every] of plan) {
          if (!active) return;
          if (Date.now() < (due.current.get(did) ?? 0)) continue;
          const r = await elm.read(ecu, did);
          if (!active) return;
          if (r.status === 'ok') {
            lastOk = Date.now();
            latest.current = { ...latest.current, ...r.values };
            setValues(latest.current);
          }
          // Strom und Spannung liegen jetzt dicht beieinander, darum hier aufzeichnen.
          if (did === 'E561' && r.status === 'ok' && !demo) {
            sample.current(latest.current, Date.now());
            const current = all.current[0] ?? null;
            const next = record(current, latest.current, Date.now());
            if (next && next !== current) {
              const grown = current && chargeId(current) === chargeId(next);
              all.current = [next, ...all.current.slice(grown ? 1 : 0)];
              setCharges(all.current);
              setSaved(saveCharge(next));
            }
          }
          // Was das Auto ablehnt oder nicht beantwortet, bremst sonst jede Runde.
          const wait = r.status === 'ok' ? every : r.status === 'rejected' ? 3600 : 10;
          due.current.set(did, Date.now() + wait * 1000);
          setFresh(Date.now() - lastOk < 8000);
        }
        await pause(50);
      }
    })().catch(() => active && setFresh(false));
    return () => {
      active = false;
    };
  }, [elm, demo, paused, tyres]);

  function setNote(id: number, note: string) {
    all.current = all.current.map((c) => (chargeId(c) === id ? { ...c, note } : c));
    setCharges(all.current);
    const changed = all.current.find((c) => chargeId(c) === id);
    if (!demo && changed) setSaved(saveCharge(changed));
  }

  function remove(id: number) {
    all.current = all.current.filter((c) => chargeId(c) !== id);
    setCharges(all.current);
    if (!demo) deleteCharge(id);
    setSaved(true);
  }

  return { values, fresh, charges, saved, setNote, remove };
}
