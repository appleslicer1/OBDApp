import { Clipboard } from '@capacitor/clipboard';
import { Capacitor } from '@capacitor/core';
import { useState } from 'react';
import { BleTransport } from '../obd/ble';
import { DATA_SOURCE } from '../obd/catalog';
import { DemoTransport } from '../obd/demo';
import { Elm } from '../obd/elm';
import type { Transport } from '../obd/transport';
import { Diagnose, type Results } from './Diagnose';
import { Live } from './Live';

const canUseBluetooth = Capacitor.isNativePlatform() || 'bluetooth' in navigator;

interface Session { elm: Elm; transport: Transport; demo: boolean }

function explain(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (/cancel|chooser/i.test(text)) return 'Kein Dongle ausgewählt.';
  if (/not enabled|disabled|unsupported|unauthorized|denied/i.test(text)) {
    return 'Bluetooth ist aus oder für diese App gesperrt. Schalte es in den iPhone-Einstellungen ein.';
  }
  return text;
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [log, setLog] = useState('');
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<'live' | 'diagnose'>('live');
  const [results, setResults] = useState<Results>({});

  async function start(demo: boolean) {
    setBusy(true);
    setError('');
    setLog('');
    setCopied(false);
    const transport: Transport = demo ? new DemoTransport() : new BleTransport();
    const elm = new Elm(transport);
    try {
      await elm.connect(() => {
        setSession(null);
        setLog(transport.log?.join('\n') ?? '');
        setError('Die Verbindung zum Dongle ist abgerissen. Verbinde dich erneut.');
      });
      setResults({});
      setTab(demo ? 'live' : 'diagnose');
      setSession({ elm, transport, demo });
    } catch (e) {
      setError(explain(e));
      setLog(transport.log?.join('\n') ?? '');
    } finally {
      setBusy(false);
    }
  }

  async function copyLog() {
    await Clipboard.write({ string: `${error}\n${navigator.userAgent}\n${log}` })
      .then(() => setCopied(true), () => setCopied(false));
  }

  async function stop() {
    const s = session;
    setSession(null);
    await s?.elm.close();
  }

  if (!session) {
    return (
      <main className="start">
        <h1>Dein i4,<br />ausgelesen</h1>
        {canUseBluetooth ? (
          <>
            <ol>
              <li>Dongle in die OBD-Buchse im Fahrerfußraum stecken</li>
              <li>Fahrbereitschaft einschalten</li>
              <li>Verbinden und „IOS-Vlink“ auswählen</li>
            </ol>
            <button className="primary" disabled={busy} onClick={() => start(false)}>
              {busy ? 'Verbinde …' : 'Mit Dongle verbinden'}
            </button>
          </>
        ) : (
          <p>Dieser Browser kann nicht mit dem Dongle sprechen. Nutze dafür die iPhone-App. Die Demo läuft auch hier.</p>
        )}
        <button disabled={busy} onClick={() => start(true)}>Demo ansehen</button>
        {error && <p className="notice" role="alert">{error}</p>}
        {log && (
          <>
            <button onClick={copyLog}>{copied ? 'Protokoll kopiert' : 'Protokoll kopieren'}</button>
            <details className="log"><summary>Protokoll anzeigen</summary><pre>{log}</pre></details>
          </>
        )}
        <footer>
          <p>Nicht während der Fahrt bedienen. Zieh den Dongle nach der Nutzung ab.</p>
          <p>
            Fahrzeugdaten: <a href={DATA_SOURCE.url} target="_blank" rel="noreferrer">OBDb</a>, {DATA_SOURCE.license}.
            Kein Produkt von BMW.
          </p>
        </footer>
      </main>
    );
  }

  return (
    <>
      <header>
        <span>{session.demo ? 'Demo mit erfundenen Werten' : `Verbunden mit ${session.transport.label}`}</span>
        <button onClick={stop}>{session.demo ? 'Demo beenden' : 'Trennen'}</button>
      </header>
      {tab === 'live'
        ? <Live elm={session.elm} />
        : <Diagnose elm={session.elm} source={session.demo ? 'demo' : 'auto'} log={session.transport.log} results={results} onResults={setResults} />}
      <nav aria-label="Ansichten">
        <button aria-current={tab === 'live' ? 'page' : undefined} onClick={() => setTab('live')}>Live</button>
        <button aria-current={tab === 'diagnose' ? 'page' : undefined} onClick={() => setTab('diagnose')}>Diagnose</button>
      </nav>
    </>
  );
}
