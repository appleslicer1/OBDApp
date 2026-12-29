import { Clipboard } from '@capacitor/clipboard';
import { Capacitor } from '@capacitor/core';
import { useState } from 'react';
import { BleTransport } from '../obd/ble';
import { DATA_SOURCE } from '../obd/catalog';
import { DemoTransport } from '../obd/demo';
import { Elm } from '../obd/elm';
import { clearDevice, loadDevice } from '../obd/saved';
import type { Transport } from '../obd/transport';
import { Diagnose, type Results } from './Diagnose';
import { canReconnect, forgetWebDevice } from '../obd/webble';
import type { FaultResults } from './Faults';
import { Live } from './Live';
import { Charging } from './Charging';
import { Tyres } from './Tyres';
import { Trips } from './Trips';
import { useLive, type Tab } from './useLive';
import { useTrips } from './useTrips';

const canUseBluetooth = Capacitor.isNativePlatform() || 'bluetooth' in navigator;

const TABS: Record<Tab, string> = { live: 'Live', fahrten: 'Fahrten', laden: 'Laden', reifen: 'Reifen', diagnose: 'Diagnose' };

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
  const [saved, setSaved] = useState(loadDevice);
  const [log, setLog] = useState('');
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<Tab>('live');
  /** Gespeicherte Daten ansehen, ohne mit dem Auto verbunden zu sein. */
  const [browse, setBrowse] = useState(false);
  const trips = useTrips(session !== null, session?.demo ?? false);
  const live = useLive(session?.elm ?? null, tab, session?.demo ?? false, trips.sample);
  const [results, setResults] = useState<Results>({});
  const [faults, setFaults] = useState<FaultResults>({});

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
      setFaults({});
      setTab('live');
      setBrowse(false);
      setSession({ elm, transport, demo });
    } catch (e) {
      setError(explain(e));
      setLog(transport.log?.join('\n') ?? '');
    } finally {
      setSaved(loadDevice());
      setBusy(false);
    }
  }

  function forget() {
    clearDevice();
    void forgetWebDevice();
    setSaved(null);
    setError('');
    setLog('');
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

  const tripView = (
    <Trips trips={trips.trips} saved={trips.saved} gps={trips.gps} demo={session?.demo ?? false} connected={session !== null}
      onGps={trips.setGps} onDelete={trips.remove} />
  );
  const chargeView = (
    <Charging values={live.values} charges={live.charges} saved={live.saved} demo={session?.demo ?? false} connected={session !== null}
      onNote={live.setNote} onDelete={live.remove} />
  );

  if (!session && browse) {
    return (
      <>
        <header>
          <span>Nicht verbunden</span>
          <button onClick={() => setBrowse(false)}>Zur Startseite</button>
        </header>
        {tab === 'laden' ? chargeView : tripView}
        <nav aria-label="Ansichten">
          {(['fahrten', 'laden'] as const).map((t) => (
            <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => setTab(t)}>{TABS[t]}</button>
          ))}
        </nav>
      </>
    );
  }

  if (!session) {
    const direct = saved && (Capacitor.isNativePlatform() || canReconnect());
    return (
      <main className="start">
        <h1>Dein i4,<br />ausgelesen</h1>
        {canUseBluetooth ? (
          <>
            <ol>
              <li>Dongle in die OBD-Buchse im Fahrerfußraum stecken</li>
              <li>Fahrbereitschaft einschalten</li>
              <li>{direct ? 'Verbinden' : `Verbinden und „${saved?.name ?? 'IOS-Vlink'}“ auswählen`}</li>
            </ol>
            <button className="primary" disabled={busy} onClick={() => start(false)}>
              {busy ? 'Verbinde …' : saved ? `Mit ${saved.name} verbinden` : 'Mit Dongle verbinden'}
            </button>
            {saved && !direct && <p className="hint">Dein Dongle ist gespeichert, dieser Browser verlangt die Auswahl aber nach jedem Neuladen.</p>}
            {saved && <button className="quiet" disabled={busy} onClick={forget}>Gespeicherten Dongle löschen</button>}
          </>
        ) : (
          <p>Dieser Browser kann nicht mit dem Dongle sprechen. Nutze dafür die iPhone-App. Die Demo läuft auch hier.</p>
        )}
        {(trips.trips.length > 0 || live.charges.length > 0) && (
          <button disabled={busy} onClick={() => { setTab(trips.trips.length ? 'fahrten' : 'laden'); setBrowse(true); }}>Fahrten und Ladungen ansehen</button>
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
      {!live.fresh && tab !== 'diagnose' && (
        <p className="notice stale" role="status">Seit einigen Sekunden kommen keine neuen Werte. Ist das Auto noch an?</p>
      )}
      {tab === 'live' && <Live values={live.values} />}
      {tab === 'fahrten' && tripView}
      {tab === 'laden' && chargeView}
      {tab === 'reifen' && <Tyres values={live.values} />}
      {tab === 'diagnose' && (
        <Diagnose elm={session.elm} source={session.demo ? 'demo' : 'auto'} log={session.transport.log} results={results} onResults={setResults}
          faults={faults} onFaults={setFaults} />
      )}
      <nav aria-label="Ansichten">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => setTab(t)}>{TABS[t]}</button>
        ))}
      </nav>
    </>
  );
}
