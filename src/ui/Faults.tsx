import { useEffect, useRef, useState } from 'react';
import type { Elm, FaultResult } from '../obd/elm';
import { ALL_ECUS, ecuName, KNOWN_ECUS } from '../obd/faults';

export type FaultResults = Record<string, FaultResult>;

interface Props {
  elm: Elm; results: FaultResults; onResults: (r: FaultResults) => void;
  disabled: boolean; onRunning: (on: boolean) => void;
}

export function Faults({ elm, results, onResults, disabled, onRunning }: Props) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [message, setMessage] = useState('');
  const [ask, setAsk] = useState(false);
  const active = useRef(false);
  useEffect(() => () => { active.current = false; }, []);

  async function run(ecus: string[], search: boolean, passenger = false) {
    active.current = true;
    onRunning(true);
    setMessage('');
    setAsk(false);
    setProgress({ done: 0, total: ecus.length });
    try {
      const speed = await elm.read('60', 'D107');
      if (speed.status === 'ok' && speed.values.I4_VSS) {
        // Die Suche spricht auch unbekannte Steuergeräte an, das bleibt dem Stand vorbehalten.
        if (search) {
          setMessage('Das Auto fährt. Alle Adressen durchsuchen geht nur im Stand.');
          return;
        }
        if (!passenger) {
          setAsk(true);
          return;
        }
      }
      const next: FaultResults = {};
      onResults({});
      const again: string[] = [];
      if (search) await elm.setFast(true);
      try {
        for (const [i, ecu] of ecus.entries()) {
          if (!active.current) break;
          const r = await elm.readFaults(ecu);
          // Wer antwortet, aber nicht rechtzeitig fertig wird, kommt mit mehr Zeit noch einmal dran.
          const replied = r.raw.some((l) => l.startsWith(`6${ecu}F1`));
          if (search && r.status !== 'ok' && replied) again.push(ecu);
          // Beim Suchen sind Adapterfehler auf unbelegten Adressen normal.
          if (r.status !== 'silent' && (replied || !search)) {
            next[ecu] = r;
            onResults({ ...next });
          }
          setProgress({ done: i + 1, total: ecus.length });
        }
      } finally {
        if (search) await elm.setFast(false);
      }
      for (const ecu of again) {
        if (!active.current) break;
        next[ecu] = await elm.readFaults(ecu);
        onResults({ ...next });
      }
      if (!active.current) setMessage('Abgebrochen. Die Liste ist unvollständig.');
      else if (!Object.keys(next).length) setMessage('Kein Steuergerät hat geantwortet. Schalte die Fahrbereitschaft ein und versuch es erneut.');
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      active.current = false;
      setProgress(null);
      onRunning(false);
    }
  }

  const all = Object.entries(results);
  const withFaults = all.flatMap(([ecu, r]) => (r.status === 'ok' && r.faults.length ? [{ ecu, faults: r.faults }] : []));
  const clean = all.filter(([, r]) => r.status === 'ok' && !r.faults.length).map(([ecu]) => ecuName(ecu));
  const failed = all.filter(([, r]) => r.status !== 'ok').map(([ecu]) => ecuName(ecu));
  const count = withFaults.reduce((n, e) => n + e.faults.length, 0);

  return (
    <section className="faults">
      <h1>Fehlerspeicher</h1>
      <p>Zeigt, welche Fehler die Steuergeräte gespeichert haben. Die App liest nur und löscht nichts.</p>
      <div className="actions">
        {progress
          ? <button onClick={() => { active.current = false; }}>Lesen abbrechen</button>
          : (
            <>
              <button className="primary" disabled={disabled} onClick={() => run(KNOWN_ECUS, false)}>Fehler lesen</button>
              <button disabled={disabled} onClick={() => run(ALL_ECUS, true)}>Alle durchsuchen (etwa 2 Min.)</button>
            </>
          )}
      </div>
      {progress && (
        <>
          <progress max={progress.total} value={progress.done} aria-label="Fortschritt" />
          <p>{progress.done} von {progress.total} Adressen geprüft</p>
        </>
      )}
      {ask && (
        <div role="alert">
          <p className="notice">Das Auto fährt. Bediene die App nur, wenn du Beifahrer bist.</p>
          <div className="actions">
            <button disabled={disabled} onClick={() => run(KNOWN_ECUS, false, true)}>Ich bin Beifahrer, Fehler lesen</button>
          </div>
        </div>
      )}
      {message && <p className="notice" role="status">{message}</p>}
      {all.length > 0 && (
        <p><strong>{count === 0 ? 'Keine Fehler gefunden' : count === 1 ? '1 Fehler gefunden' : `${count} Fehler gefunden`}</strong>, {all.length} Steuergeräte haben geantwortet.</p>
      )}
      {withFaults.map(({ ecu, faults }) => (
        <div key={ecu}>
          <h2>{ecuName(ecu)}</h2>
          {faults.map((f) => (
            <div className="row fault" key={f.code}>
              <b>{f.code}</b>
              <span className={f.active ? 'now' : ''}>{f.active ? 'liegt gerade an' : f.confirmed ? 'gespeichert' : 'noch nicht bestätigt'}</span>
            </div>
          ))}
        </div>
      ))}
      {clean.length > 0 && <p className="hint">Ohne Fehler: {clean.join(', ')}</p>}
      {failed.length > 0 && <p className="hint">Nicht lesbar: {failed.join(', ')}</p>}
    </section>
  );
}
