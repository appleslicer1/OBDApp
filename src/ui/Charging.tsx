import { Clipboard } from '@capacitor/clipboard';
import { useState } from 'react';
import type { Values } from '../obd/decode';
import { chargeId, isCharging, power, toTable, type ChargeSession, type Sample } from './charge';
import { num } from './labels';
import { Row } from './Live';

const W = 360;
const H = 210;
const M = { l: 32, r: 10, t: 12, b: 34 };

function Curve({ samples }: { samples: Sample[] }) {
  const [picked, setPicked] = useState<number | null>(null);
  const first = samples[0].soc;
  const last = Math.max(...samples.map((s) => s.soc));
  // Mindestens 10 Prozentpunkte zeigen, sonst wirkt Rauschen wie eine Kurve.
  const lo = Math.max(0, Math.floor(Math.min(first, last - 10) / 10) * 10);
  const hi = Math.min(100, Math.max(lo + 10, Math.ceil(last / 10) * 10));
  const step = [5, 10, 25, 50, 100].find((s) => Math.max(...samples.map((p) => p.kw)) / s <= 4) ?? 100;
  const top = step * Math.max(1, Math.ceil(Math.max(...samples.map((p) => p.kw)) / step));
  const x = (soc: number) => M.l + ((soc - lo) / (hi - lo)) * (W - M.l - M.r);
  const y = (kw: number) => H - M.b - (kw / top) * (H - M.t - M.b);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const xStep = hi - lo > 50 ? 20 : hi - lo > 20 ? 10 : 5;
  const socs = Array.from({ length: Math.floor((hi - lo) / xStep) + 1 }, (_, i) => lo + i * xStep);
  const s = samples[Math.min(picked ?? samples.length - 1, samples.length - 1)];

  function pick(e: React.PointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    samples.forEach((p, i) => {
      if (Math.abs(x(p.soc) - px) < Math.abs(x(samples[best].soc) - px)) best = i;
    });
    setPicked(best);
  }

  return (
    <div className="chart">
      <p className="readout" aria-live="off">
        {picked === null ? 'Zuletzt' : 'Gewählt'}: <strong>{num(s.kw, 0)} kW</strong> bei {num(s.soc, 0)} %
        {s.temp !== null && `, Akku ${num(s.temp, 0)} °C`}
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Ladeleistung in Kilowatt über dem Ladestand"
        onPointerDown={pick} onPointerMove={pick} onPointerLeave={() => setPicked(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} />
            <text x={M.l - 6} y={y(t) + 4} textAnchor="end">{t}</text>
          </g>
        ))}
        {socs.map((t) => <text key={t} x={x(t)} y={H - M.b + 16} textAnchor="middle">{t}</text>)}
        <text x={(M.l + W - M.r) / 2} y={H - 3} textAnchor="middle">Ladestand in %</text>
        <polyline className="curve" points={samples.map((p) => `${x(p.soc).toFixed(1)},${y(p.kw).toFixed(1)}`).join(' ')} />
        {picked !== null && <line className="cross" x1={x(s.soc)} x2={x(s.soc)} y1={M.t} y2={H - M.b} />}
        <circle className="point" cx={x(s.soc)} cy={y(s.kw)} r="5" />
      </svg>
    </div>
  );
}

/** Ein Wert je 5 Prozentpunkte, damit die Tabelle lesbar bleibt. */
function rows(samples: Sample[]): Sample[] {
  const seen = new Set<number>();
  return samples.filter((s) => {
    const k = Math.floor(s.soc / 5);
    return !seen.has(k) && seen.add(k);
  });
}

const day = (t: number) =>
  new Date(t).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const range = (s: Sample[], get: (p: Sample) => number | null | undefined) => {
  const [a, b] = [get(s[0]), get(s.at(-1)!)];
  return a == null || b == null ? null : `${num(a, 0)} auf ${num(b, 0)}`;
};

interface Props {
  values: Values; charges: ChargeSession[]; saved: boolean; demo: boolean; connected: boolean;
  onNote: (id: number, note: string) => void; onDelete: (id: number) => void;
}

export function Charging({ values, charges, saved, demo, connected, onNote, onDelete }: Props) {
  const [selected, setSelected] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [confirming, setConfirming] = useState(false);
  const kw = power(values);
  const charging = isCharging(values);
  const session = charges.find((c) => chargeId(c) === selected) ?? charges[0];
  const s = session?.samples ?? [];
  const temps = s.length ? range(s, (p) => p.temp) : null;

  async function copy(list: ChargeSession[]) {
    const ok = await Clipboard.write({ string: toTable(list) }).then(() => true, () => false);
    const n = list.reduce((sum, c) => sum + c.samples.length, 0);
    setMessage(ok ? `${n} Messpunkte kopiert` : 'Kopieren hat nicht geklappt. Versuch es noch einmal.');
  }

  function choose(id: number | null) {
    setSelected(id);
    setMessage('');
    setConfirming(false);
  }

  return (
    <main>
      {charging && kw !== null ? (
        <>
          <h1>Lädt</h1>
          <p className="charge-now">{num(-kw, -kw < 20 ? 1 : 0)}<small>kW</small></p>
          {values.I4_HVBAT_T != null && <p>Akku {num(values.I4_HVBAT_T, 1)} °C</p>}
        </>
      ) : <h1>{connected ? 'Lädt gerade nicht' : 'Ladungen'}</h1>}
      {!saved && <p className="notice" role="alert">Die Ladung lässt sich nicht speichern. Kopiere sie, bevor du die App schließt, und lösche alte Ladungen.</p>}
      {!session ? (
        <p>Verbinde dich beim Laden mit dem Auto und lass die App offen. Dann zeichnet sie hier die Ladekurve auf.</p>
      ) : (
        <>
          <h2>{demo ? 'Ladekurve mit erfundenen Werten' : 'Ladekurve in kW'}</h2>
          <label className="field">
            Ladung
            <select value={chargeId(session)} onChange={(e) => choose(Number(e.target.value))}>
              {charges.map((c) => <option key={chargeId(c)} value={chargeId(c)}>{day(chargeId(c))}{c.note && `, ${c.note}`}</option>)}
            </select>
          </label>
          <Curve key={chargeId(session)} samples={s} />
          <dl>
            <Row name="Geladen" value={session.kwh} unit="kWh" />
            <div className="row"><dt>Ladestand</dt><dd>{range(s, (p) => p.soc)} %</dd></div>
            {temps && <div className="row"><dt>Akkutemperatur</dt><dd>{temps} °C</dd></div>}
            <Row name="Aufgezeichnet" value={(s.at(-1)!.t - s[0].t) / 60_000} unit="Minuten" digits={0} />
            <Row name="Höchste Leistung" value={Math.max(...s.map((p) => p.kw))} unit="kW" digits={0} />
          </dl>
          <label className="field">
            Notiz
            <input value={session.note ?? ''} maxLength={80} placeholder="Säule und Leistung, z. B. 300 kW"
              onChange={(e) => onNote(chargeId(session), e.target.value)} />
          </label>
          <div className="actions">
            <button className="primary" onClick={() => copy([session])}>Ladung kopieren</button>
            {charges.length > 1 && <button onClick={() => copy(charges)}>Alle {charges.length} kopieren</button>}
          </div>
          {message && <p role="status">{message}</p>}
          <details>
            <summary>Werte als Tabelle</summary>
            <table>
              <thead><tr><th>Ladestand</th><th>Leistung</th><th>Akku</th></tr></thead>
              <tbody>
                {rows(s).map((p) => (
                  <tr key={p.t}>
                    <td>{num(p.soc, 0)} %</td><td>{num(p.kw, 0)} kW</td><td>{p.temp === null ? '–' : `${num(p.temp, 0)} °C`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          {confirming ? (
            <div className="actions">
              <button onClick={() => { onDelete(chargeId(session)); choose(null); }}>Endgültig löschen</button>
              <button className="quiet" onClick={() => setConfirming(false)}>Behalten</button>
            </div>
          ) : <button className="quiet" onClick={() => setConfirming(true)}>Diese Ladung löschen</button>}
        </>
      )}
    </main>
  );
}
