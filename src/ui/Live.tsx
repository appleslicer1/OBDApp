import type { Values } from '../obd/decode';
import { num } from './labels';
import { isCharging, power } from './charge';

const PACK = { x: 104, y: 113, w: 172, h: 15 };

function Car({ soc }: { soc: number | null }) {
  const width = (PACK.w * Math.min(100, Math.max(0, soc ?? 0))) / 100;
  return (
    <svg className="car" viewBox="0 0 380 160" role="img"
      aria-label={soc === null ? 'Ladestand unbekannt' : `Akku zu ${num(soc, 0)} Prozent geladen`}>
      <path className="body" d="M18 116 C14 98 20 86 40 80 L104 70 C134 44 158 32 204 31 C250 31 284 46 318 66 L354 73 C364 80 366 98 361 116 L342 124 A27 27 0 0 0 290 124 L90 124 A27 27 0 0 0 38 124 Z" />
      <path className="glass" d="M122 70 C144 50 164 42 196 41 L198 69 Z M206 41 C240 41 266 50 290 66 L208 69 Z" />
      <circle className="wheel" cx="64" cy="126" r="20" />
      <circle className="wheel" cx="316" cy="126" r="20" />
      <rect className="pack" x={PACK.x} y={PACK.y} width={PACK.w} height={PACK.h} rx="3" />
      <rect className="charge" x={PACK.x} y={PACK.y} width={width} height={PACK.h} rx="3" />
    </svg>
  );
}

export function Row({ name, value, unit, digits = 1 }: { name: string; value: number | null | undefined; unit: string; digits?: number }) {
  return (
    <div className="row">
      <dt>{name}</dt>
      <dd>{value == null ? 'kein Wert' : `${num(value, digits)} ${unit}`}</dd>
    </div>
  );
}

const spread = (low: number | null | undefined, high: number | null | undefined, digits: number, unit: string) =>
  low == null || high == null ? null : `${num(low, digits)} bis ${num(high, digits)} ${unit}`;

export function Live({ values: v }: { values: Values }) {
  const soc = v.I4_HVBAT_SOC ?? null;
  const kw = power(v);
  const flow = kw === null ? 'Leistung unbekannt'
    : Math.abs(kw) < 0.5 ? 'kaum Leistung'
      : kw > 0 ? 'aus dem Akku' : isCharging(v) ? 'lädt' : 'Rekuperation';
  const temps = spread(v.I4_HVBAT_CT_MIN, v.I4_HVBAT_CT_MAX, 0, '°C');
  const cells = spread(v.I4_CELL_V_MIN, v.I4_CELL_V_MAX, 3, 'V');

  return (
    <main className="live">
      <section>
        <Car soc={soc} />
        <div className="hero-values">
          <p className="big">{soc === null ? '–' : num(soc, 0)}<small>%</small></p>
          <p className={kw !== null && kw < -0.5 ? 'power in' : 'power'}>
            <strong>{kw === null ? '–' : num(Math.abs(kw), Math.abs(kw) < 10 ? 1 : 0)} kW</strong>
            <span>{flow}</span>
          </p>
        </div>
      </section>
      <section>
        <h2>Akku</h2>
        <dl>
          <Row name="Energieinhalt" value={v.I4_HVBAT_E_STORED} unit="kWh" />
          <Row name="Kapazität" value={v.I4_HVBAT_E_CAP} unit="kWh" />
          {v.I4_SOH_AVG != null && <Row name="Akkugesundheit" value={v.I4_SOH_AVG} unit="%" />}
          <Row name="Temperatur" value={v.I4_HVBAT_T} unit="°C" />
          {temps && <div className="row"><dt>Kälteste bis wärmste Zelle</dt><dd>{temps}</dd></div>}
          {cells && <div className="row"><dt>Zellspannungen</dt><dd>{cells}</dd></div>}
          <Row name="Spannung" value={v.I4_HVBAT_V} unit="V" digits={0} />
          <Row name="Strom" value={v.I4_HVBAT_CURRENT} unit="A" digits={0} />
        </dl>
      </section>
      <section>
        <h2>Fahrzeug</h2>
        <dl>
          <Row name="Tempo" value={v.I4_VSS} unit="km/h" digits={0} />
          <Row name="Außentemperatur" value={v.I4_AAT} unit="°C" />
          <Row name="Kilometerstand" value={v.I4_ODO1} unit="km" digits={0} />
        </dl>
      </section>
    </main>
  );
}
