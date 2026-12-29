import { useState } from 'react';
import type { Values } from '../obd/decode';
import { isCharging, power, type ChargeSession, type Sample } from './charge';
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

interface Props { values: Values; session: ChargeSession | null; demo: boolean }

export function Charging({ values, session, demo }: Props) {
  const kw = power(values);
  const charging = isCharging(values);
  const s = session?.samples ?? [];
  const minutes = s.length ? (s.at(-1)!.t - s[0].t) / 60_000 : 0;

  return (
    <main>
      {charging && kw !== null ? (
        <>
          <h1>Lädt</h1>
          <p className="charge-now">{num(-kw, -kw < 20 ? 1 : 0)}<small>kW</small></p>
        </>
      ) : <h1>Lädt gerade nicht</h1>}
      {s.length === 0 ? (
        <p>Verbinde dich beim Laden mit dem Auto und lass die App offen. Dann zeichnet sie hier die Ladekurve auf.</p>
      ) : (
        <>
          <h2>{demo ? 'Ladekurve mit erfundenen Werten' : charging ? 'Ladekurve in kW' : `Letzte Ladung am ${new Date(s[0].t).toLocaleDateString('de-DE')}, in kW`}</h2>
          <Curve samples={s} />
          <dl>
            <Row name="Geladen" value={session!.kwh} unit="kWh" />
            <div className="row"><dt>Ladestand</dt><dd>{num(s[0].soc, 0)} auf {num(s.at(-1)!.soc, 0)} %</dd></div>
            <Row name="Aufgezeichnet" value={minutes} unit="Minuten" digits={0} />
            <Row name="Höchste Leistung" value={Math.max(...s.map((p) => p.kw))} unit="kW" digits={0} />
          </dl>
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
        </>
      )}
    </main>
  );
}
