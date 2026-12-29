import type { ReactNode } from 'react';
import type { Tab } from './useLive';

export function Row({ name, children }: { name: string; children: ReactNode }) {
  return <div className="row"><dt>{name}</dt><dd>{children}</dd></div>;
}

/** Die wichtigsten Zahlen einer Ansicht, höchstens drei. */
export function Figures({ items }: { items: [name: string, value: string | null, unit: string][] }) {
  return (
    <dl className="figures">
      {items.map(([name, value, unit]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value ?? '–'}{value !== null && unit && <small> {unit}</small>}</dd>
        </div>
      ))}
    </dl>
  );
}

const ICONS: Record<Tab, ReactNode> = {
  live: <><path d="M4 17a8.5 8.5 0 1 1 16 0" /><path d="M12 15l4-5" /><circle cx="12" cy="15.5" r="1.2" /></>,
  fahrten: <><circle cx="6" cy="18.5" r="2" /><circle cx="18" cy="5.5" r="2" /><path d="M8 18.5h7a3.25 3.25 0 0 0 0-6.5H9a3.25 3.25 0 0 1 0-6.5h7" /></>,
  laden: <path d="M13 3 5.5 13.5H12L11 21l7.5-10.5H12z" />,
  reifen: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="3.5" /><path d="M12 3.5v5M12 15.5v5M3.5 12h5M15.5 12h5" /></>,
  diagnose: <path d="M3 12.5h4l2.5-7 4.5 13 2.5-6H21" />,
};

export function TabBar({ tabs, names, current, onChange }: {
  tabs: readonly Tab[]; names: Record<Tab, string>; current: Tab; onChange: (t: Tab) => void;
}) {
  return (
    <nav aria-label="Ansichten">
      {tabs.map((t) => (
        <button key={t} aria-current={current === t ? 'page' : undefined} onClick={() => onChange(t)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{ICONS[t]}</svg>
          {names[t]}
        </button>
      ))}
    </nav>
  );
}

export function DeleteButton({ label, confirming, onAsk, onDelete, onKeep }: {
  label: string; confirming: boolean; onAsk: () => void; onDelete: () => void; onKeep: () => void;
}) {
  return confirming ? (
    <div className="actions pair">
      <button className="danger" onClick={onDelete}>Endgültig löschen</button>
      <button onClick={onKeep}>Behalten</button>
    </div>
  ) : <button className="quiet danger" onClick={onAsk}>{label}</button>;
}
