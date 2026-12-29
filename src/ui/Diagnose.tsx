import { Clipboard } from '@capacitor/clipboard';
import { useEffect, useRef, useState } from 'react';
import { COMMANDS, DATA_SOURCE, ECU_NAMES, keyOf, type Command } from '../obd/catalog';
import type { Elm, ReadResult } from '../obd/elm';
import { Faults, type FaultResults } from './Faults';
import { format, label } from './labels';

export type Results = Record<string, ReadResult>;

const STATUS = {
  ok: 'Wert da', rejected: 'Vom Auto abgelehnt', silent: 'Keine Antwort', error: 'Fehler',
} as const;

export function report(elm: Elm, source: string, results: Results, faults: FaultResults, log: string[] = []): string {
  return JSON.stringify({
    created: new Date().toISOString(), source, adapter: elm.version, variant: elm.variant.name, longReplies: elm.longReplies,
    catalog: DATA_SOURCE.commit,
    results: COMMANDS.filter((c) => results[keyOf(c)]).map((c) => ({ ecu: c.ecu, did: c.did, ...results[keyOf(c)] })),
    faults, log,
  }, null, 1);
}

function Entry({ cmd, result }: { cmd: Command; result: ReadResult }) {
  return (
    <details className="entry">
      <summary>
        <span className={`dot ${result.status}`} aria-hidden="true" />
        <span className="names">{cmd.signals.slice(0, 2).map(label).join(', ')}{cmd.signals.length > 2 && ' …'}</span>
        <span className="state">{STATUS[result.status]}</span>
      </summary>
      {result.status === 'ok' && (
        <dl>
          {cmd.signals.map((s) => (
            <div className="row" key={s.id}><dt>{label(s)}</dt><dd>{format(s, result.values[s.id])}</dd></div>
          ))}
        </dl>
      )}
      {result.status === 'rejected' && <p>Fehlercode 0x{result.code.toString(16).toUpperCase()}</p>}
      {'detail' in result && <p>{result.detail}</p>}
      <p>Abfrage {cmd.ecu}.{cmd.did}{cmd.confirmed2023 ? ', bei einem i4 von 2023 bestätigt' : ', bisher unbestätigt'}</p>
      <pre>{result.raw.join('\n') || 'Keine Rohdaten'}</pre>
    </details>
  );
}

interface Props { elm: Elm; source: string; log?: string[]; results: Results; onResults: (r: Results) => void;
  faults: FaultResults; onFaults: (f: FaultResults) => void }

export function Diagnose({ elm, source, log, results, onResults, faults, onFaults }: Props) {
  const [running, setRunning] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [message, setMessage] = useState('');
  const active = useRef(false);
  useEffect(() => () => { active.current = false; }, []);

  const done = Object.keys(results).length;
  const ok = Object.values(results).filter((r) => r.status === 'ok').length;

  async function run() {
    active.current = true;
    setRunning(true);
    setMessage('');
    const next: Results = {};
    onResults({});
    try {
      for (const c of COMMANDS) {
        if (!active.current) break;
        next[keyOf(c)] = await elm.read(c.ecu, c.did);
        onResults({ ...next });
      }
    } catch (e) {
      setMessage((e as Error).message);
    }
    active.current = false;
    setRunning(false);
  }

  async function copy() {
    try {
      await Clipboard.write({ string: report(elm, source, results, faults, log) });
      setMessage('Bericht kopiert');
    } catch {
      setMessage('Kopieren hat nicht geklappt. Erlaube den Zugriff auf die Zwischenablage.');
    }
  }

  return (
    <main>
      <section className="stage">
        <h1>Diagnose</h1>
        <p className="sub">Beide Prüfungen lesen nur. Sie löschen und verändern nichts am Auto.</p>
      </section>
      <Faults elm={elm} results={faults} onResults={onFaults} disabled={running} onRunning={setScanning} />
      <h2>Messwerte testen</h2>
      <p>Fragt {COMMANDS.length} Datenblöcke ab und zeigt, welche Werte dein i4 liefert.</p>
      {!elm.longReplies && (
        <p className="notice">Der Dongle liefert bisher nur kurze Antworten vollständig. Starte den Test trotzdem und kopiere den Bericht, er zeigt, woran es liegt.</p>
      )}
      <div className="actions">
        {running
          ? <button onClick={() => { active.current = false; }}>Test abbrechen</button>
          : <button className="primary" disabled={scanning} onClick={run}>{done ? 'Test wiederholen' : 'Test starten'}</button>}
        {!running && !scanning && (done > 0 || Object.keys(faults).length > 0) && <button onClick={copy}>Bericht kopieren</button>}
      </div>
      <p className="status" role="status">{message}</p>
      {(running || done > 0) && (
        <>
          <progress max={COMMANDS.length} value={done} aria-label="Fortschritt" />
          <p>{done} von {COMMANDS.length} geprüft, {ok} mit Werten</p>
        </>
      )}
      {Object.entries(ECU_NAMES).map(([ecu, name]) => {
        const items = COMMANDS.filter((c) => c.ecu === ecu && results[keyOf(c)]);
        return items.length > 0 && (
          <section key={ecu}>
            <h3>{name}</h3>
            {items.map((c) => <Entry key={keyOf(c)} cmd={c} result={results[keyOf(c)]} />)}
          </section>
        );
      })}
    </main>
  );
}
