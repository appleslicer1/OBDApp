import type { Values } from '../obd/decode';
import { num } from './labels';

/** Ab dieser Abweichung vom Solldruck heben wir den Reifen hervor. Eigene Schwelle, nicht die von BMW. */
const LOW_BAR = 0.2;
const WHEELS = [['FL', 'Vorn links', 'left'], ['FR', 'Vorn rechts', 'right'], ['RL', 'Hinten links', 'left'], ['RR', 'Hinten rechts', 'right']] as const;

function Tyre({ v, id, name, side }: { v: Values; id: string; name: string; side: string }) {
  const [bar, target, f] = [v[`I4_TP_${id}`], v[`I4_TP_SET_${id}`], v[`I4_TT_${id}`]];
  const diff = bar != null && target != null ? bar - target : null;
  return (
    <p className={`tyre ${side}`}>
      <span>{name}</span>
      <b>{bar == null ? '–' : num(bar, 1)}<small> bar</small></b>
      {diff !== null && (
        <span className={diff <= -LOW_BAR ? 'low' : ''}>
          {Math.abs(diff) < 0.05 ? 'passt zum Soll' : `${num(Math.abs(diff), 1)} ${diff < 0 ? 'unter' : 'über'} Soll`}
        </span>
      )}
      {f != null && <span>{num(((f - 32) * 5) / 9, 0)} °C</span>}
    </p>
  );
}

export function Tyres({ values }: { values: Values }) {
  const [a, b, c, d] = WHEELS.map(([id, name, side]) => <Tyre key={id} v={values} id={id} name={name} side={side} />);
  const known = WHEELS.some(([id]) => values[`I4_TP_${id}`] != null);
  return (
    <main>
      <section className="stage">
      <h1>Reifen</h1>
      {!known && <p>Lese Reifendruck … Nach längerem Stehen melden sich die Sensoren oft erst beim Fahren.</p>}
      <div className="tyres">
        {a}
        <svg viewBox="0 0 88 200" aria-hidden="true">
          <rect className="rubber" x="2" y="32" width="12" height="32" rx="4" /><rect className="rubber" x="74" y="32" width="12" height="32" rx="4" />
          <rect className="rubber" x="2" y="138" width="12" height="32" rx="4" /><rect className="rubber" x="74" y="138" width="12" height="32" rx="4" />
          <path className="plan" d="M20 14 Q44 -2 68 14 Q76 24 76 50 L76 160 Q76 188 64 194 Q44 200 24 194 Q12 188 12 160 L12 50 Q12 24 20 14 Z" />
          <path className="glass" d="M20 72 Q44 54 68 72 L63 90 Q44 82 25 90 Z M25 148 Q44 154 63 148 L67 168 Q44 178 21 168 Z" />
        </svg>
        {b}{c}{d}
      </div>
      </section>
      <p className="hint">Soll ist der Wert, den das Auto meldet. Warme Reifen haben mehr Druck als kalte. Zum Nachfüllen gilt der Aufkleber im Türrahmen.</p>
    </main>
  );
}
