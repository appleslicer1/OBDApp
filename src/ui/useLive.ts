import { useEffect, useState } from 'react';
import type { Values } from '../obd/decode';
import type { Elm } from '../obd/elm';

/** Abstand in Sekunden; 0 heißt: in jeder Runde. Gleiche Steuergeräte stehen zusammen, das spart Umschalten. */
const PLAN: [ecu: string, did: string, every: number][] = [
  ['07', 'E5CE', 5], ['07', 'E54D', 0], ['07', 'E561', 0], ['07', 'E5C7', 20], ['07', 'DDC0', 20], ['07', 'DDBF', 10],
  ['60', 'D107', 0], ['60', 'D112', 60], ['60', 'D10D', 60],
];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function useLive(elm: Elm): { values: Values; fresh: boolean } {
  const [values, setValues] = useState<Values>({});
  const [fresh, setFresh] = useState(true);

  useEffect(() => {
    let active = true;
    const due = new Map<string, number>();
    let lastOk = Date.now();
    (async () => {
      while (active) {
        for (const [ecu, did, every] of PLAN) {
          if (!active) return;
          if (Date.now() < (due.get(did) ?? 0)) continue;
          const r = await elm.read(ecu, did);
          if (!active) return;
          if (r.status === 'ok') {
            lastOk = Date.now();
            setValues((v) => ({ ...v, ...r.values }));
          }
          // Was das Auto ablehnt oder nicht beantwortet, bremst sonst jede Runde.
          const wait = r.status === 'ok' ? every : r.status === 'rejected' ? 3600 : 10;
          due.set(did, Date.now() + wait * 1000);
          setFresh(Date.now() - lastOk < 8000);
        }
        await pause(50);
      }
    })().catch(() => active && setFresh(false));
    return () => {
      active = false;
    };
  }, [elm]);

  return { values, fresh };
}
