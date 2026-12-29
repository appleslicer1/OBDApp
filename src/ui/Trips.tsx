import { Clipboard } from '@capacitor/clipboard';
import { lazy, Suspense, useMemo, useState } from 'react';
import { num } from './labels';
import { DeleteButton, Figures, Row } from './parts';
import type { Picked } from './TripMap';
import { consumption, MIN_KM, missingKm, SCALES, toTable, type Mode, type Trip } from './trip';
import type { Gps } from './useTrips';

// Die Karte ist groß und wird nur hier gebraucht.
const TripMap = lazy(() => import('./TripMap'));

const day = (t: number) =>
  new Date(t).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const clock = (t: number) => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
function span(ms: number): string {
  const min = Math.round(ms / 60_000);
  return min < 60 ? `${min} Min.` : `${Math.floor(min / 60)} Std. ${min % 60} Min.`;
}

const GPS_TEXT: Record<Gps, string> = {
  aus: 'Ohne Standort zeichnet die App Fahrten ohne Karte auf.',
  sucht: 'Standort eingeschaltet. Auf der Karte erscheint die Strecke, sobald das GPS genau genug ist.',
  an: 'Der Standort wird aufgezeichnet.',
  verboten: 'Der Standort ist gesperrt. Erlaube ihn in den iPhone-Einstellungen für diesen Browser oder diese App.',
  fehlt: 'Dieser Browser gibt keinen Standort heraus. Die Fahrt wird ohne Karte aufgezeichnet.',
};

interface Props {
  trips: Trip[]; saved: boolean; gps: Gps; demo: boolean; connected: boolean;
  onGps: (on: boolean) => void; onDelete: (id: number) => void;
}

export function Trips({ trips: all, saved, gps, demo, connected, onGps, onDelete }: Props) {
  const [selected, setSelected] = useState<number | 'alle' | null>(null);
  const [mode, setMode] = useState<Mode>('tempo');
  const [picked, setPicked] = useState<Picked | null>(null);
  const [message, setMessage] = useState('');
  const [confirming, setConfirming] = useState(false);
  const trips = useMemo(() => all.filter((t) => t.km >= MIN_KM), [all]);
  const every = selected === 'alle' && trips.length > 1;
  const shown = useMemo(
    () => (every ? trips : trips.filter((t) => t.id === selected).concat(trips).slice(0, 1)),
    [trips, selected, every],
  );
  const one = every ? null : shown[0];
  const sum = (get: (t: Trip) => number) => shown.reduce((n, t) => n + get(t), 0);
  const km = sum((t) => t.km);
  const stops = shown.flatMap((t) => t.stops);
  const hasTrack = shown.some((t) => t.points.some((p) => p.lat !== null));
  const missing = sum(missingKm);
  const scale = SCALES[mode];

  function choose(id: number | 'alle' | null) {
    setSelected(id);
    setPicked(null);
    setMessage('');
    setConfirming(false);
  }
  async function copy() {
    const ok = await Clipboard.write({ string: toTable(shown) }).then(() => true, () => false);
    setMessage(ok ? 'Kopiert, mitsamt den Standorten' : 'Kopieren hat nicht geklappt. Versuch es noch einmal.');
  }

  const use = consumption(km, sum((t) => t.used - t.regen));
  const drive = Math.round(sum((t) => t.driveMs) / 60_000);
  const problem = gps === 'verboten' || gps === 'fehlt';
  const location = connected && !demo && (
    <section className="location">
      <p role="status" className={problem ? 'notice' : ''}>{GPS_TEXT[gps]}</p>
      {gps === 'aus'
        ? <button className="primary" onClick={() => onGps(true)}>Standort aufzeichnen</button>
        : <button className="quiet" onClick={() => onGps(false)}>Standort ausschalten</button>}
    </section>
  );
  // Nur wenn etwas zu tun ist, steht der Standort oben.
  const urgent = gps === 'aus' || problem;

  return (
    <main>
      <section className="stage">
        <h1>Fahrten</h1>
        {urgent && location}
        {!shown.length ? (
          <p>Noch keine Fahrt aufgezeichnet. Verbinde dich vor dem Losfahren und lass die App offen, dann läuft die Aufzeichnung von selbst.</p>
        ) : (
          <>
            <select aria-label="Fahrt" value={every ? 'alle' : one!.id} onChange={(e) => choose(e.target.value === 'alle' ? 'alle' : Number(e.target.value))}>
              {trips.length > 1 && <option value="alle">Alle {trips.length} Fahrten</option>}
              {trips.map((t) => <option key={t.id} value={t.id}>{day(t.id)}, {num(t.km, t.km < 10 ? 1 : 0)} km</option>)}
            </select>
            {hasTrack ? (
              <>
                <div className="switch" role="group" aria-label="Farbe der Strecke">
                  <button aria-pressed={mode === 'tempo'} onClick={() => setMode('tempo')}>Tempo</button>
                  <button aria-pressed={mode === 'verbrauch'} onClick={() => setMode('verbrauch')}>Verbrauch</button>
                </div>
                <Suspense fallback={<div className="map" />}>
                  <TripMap trips={shown} mode={mode} onPick={setPicked} />
                </Suspense>
                <ul className="legend" aria-label={`Farben in ${scale.unit}`}>
                  {scale.labels.map((l, i) => <li key={l}><i style={{ background: scale.colors[i] }} />{l}</li>)}
                </ul>
                <p className="readout">
                  {picked
                    ? <>{clock(picked.point.t)} Uhr: <strong>{num(picked.point.v, 0)} km/h</strong>{picked.use !== null && <>, <strong>{num(picked.use, 0)} kWh/100 km</strong></>}</>
                    : `In ${scale.unit}. Tippe auf die Strecke.`}
                </p>
              </>
            ) : <p>Zu {every ? 'diesen Fahrten' : 'dieser Fahrt'} gibt es keinen Standort, darum fehlt die Karte.</p>}
            <Figures items={[
              ['Strecke', num(km, km < 100 ? 1 : 0), 'km'],
              ['Verbrauch', use === null ? null : num(use, 1), 'kWh/100 km'],
              ['Fahrzeit', drive < 60 ? String(drive) : `${Math.floor(drive / 60)}:${String(drive % 60).padStart(2, '0')}`, drive < 60 ? 'Min.' : 'Std.'],
            ]} />
          </>
        )}
      </section>
      {!saved && <p className="notice" role="alert">Die Fahrt lässt sich nicht speichern. Kopiere sie, bevor du die App schließt, und lösche alte Fahrten.</p>}
      {shown.length > 0 && (
        <>
          {missing > 0 && <p className="notice">Laut Kilometerstand fehlen etwa {num(missing, 0)} km. Während dieser Zeit lief die App nicht.</p>}
          {stops.length > 0 && (
            <>
              <h2>{stops.length === 1 ? 'Ladestopp' : `${stops.length} Ladestopps`}</h2>
              <dl>
                {stops.map((s) => (
                  <Row key={s.t} name={`${every ? day(s.t) : `${clock(s.t)} Uhr`}, ${span(s.end - s.t)}`}>
                    {num(s.from, 0)} auf {num(s.to, 0)} %{s.kwh ? `, ${num(s.kwh, 1)} kWh` : ''}
                  </Row>
                ))}
              </dl>
            </>
          )}
          <h2>Details</h2>
          <dl>
            {one && <Row name="Zeit">{clock(one.id)} bis {clock(one.last)} Uhr</Row>}
            {one?.socStart != null && one.soc !== null && <Row name="Ladestand">{num(one.socStart, 0)} auf {num(one.soc, 0)} %</Row>}
            <Row name="Netto verbraucht">{num(sum((t) => t.used - t.regen), 1)} kWh</Row>
            <Row name="Zurückgewonnen">{num(sum((t) => t.regen), 1)} kWh</Row>
            {one?.outside != null && <Row name="Außentemperatur">{num(one.outside, 1)} °C</Row>}
          </dl>
          <div className="actions">
            <button onClick={copy}>{every ? 'Alle Fahrten kopieren' : 'Fahrt kopieren'}</button>
          </div>
          <p className="status" role="status">{message}</p>
          {one && (
            <DeleteButton label="Diese Fahrt löschen" confirming={confirming} onAsk={() => setConfirming(true)}
              onKeep={() => setConfirming(false)} onDelete={() => { onDelete(one.id); choose(null); }} />
          )}
        </>
      )}
      {!urgent && location}
    </main>
  );
}
