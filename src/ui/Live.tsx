import type { Values } from '../obd/decode';
import { num } from './labels';
import { Figures, Row } from './parts';
import { cockpitSoc, flow, power, type Flow } from './charge';

const PACK = { x: 100, y: 111, w: 142, h: 17 };
const FLOW_TEXT = {
  drive: 'Strom fließt vom Akku zum Motor', regen: 'Strom fließt vom Motor in den Akku', charge: 'Strom fließt vom Ladekabel in den Akku',
};

/** Drei Pfeile, die nacheinander aufleuchten. from ist der erste in Flussrichtung. */
function Arrows({ from, y, left }: { from: number; y: number; left: boolean }) {
  const dir = left ? -1 : 1;
  return [0, 1, 2].map((i) => {
    const x = from + i * 14 * dir;
    return (
      <path key={i} className="arrow" style={{ animationDelay: `${i * 0.2}s` }}
        d={`M${x} ${y - 9} L${x + 8 * dir} ${y} L${x} ${y + 9}`} />
    );
  });
}

/** still: nur die Zeichnung, ohne Akku und ohne Platz für die Ladepfeile. */
export function Car({ soc, flow: f, still = false }: { soc: number | null; flow: Flow; still?: boolean }) {
  const width = (PACK.w * Math.min(100, Math.max(0, soc ?? 0))) / 100;
  const label = [soc === null ? 'Ladestand unbekannt' : `Akku zu ${num(soc, 0)} Prozent geladen`, f && FLOW_TEXT[f]];
  return (
    <svg className={`car ${f ?? ''}`} viewBox={still ? '12 22 358 130' : '6 22 414 130'}
      {...(still ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label.filter(Boolean).join('. ') })}>
      <path className="body" d="M18 116 C14 98 20 86 40 80 L104 70 C134 44 158 32 204 31 C250 31 284 46 318 66 L354 73 C364 80 366 98 361 116 L342 124 A27 27 0 0 0 290 124 L90 124 A27 27 0 0 0 38 124 Z" />
      <path className="glass" d="M122 70 C144 50 164 42 196 41 L198 69 Z M206 41 C240 41 266 50 290 66 L208 69 Z" />
      <circle className="wheel" cx="64" cy="126" r="20" />
      <circle className="wheel" cx="316" cy="126" r="20" />
      {!still && (
        <>
          <circle className="motor" cx="316" cy="126" r="9" />
          <rect className="pack" x={PACK.x} y={PACK.y} width={PACK.w} height={PACK.h} rx="3" />
          <rect className="charge-level" x={PACK.x} y={PACK.y} width={width} height={PACK.h} rx="3" />
        </>
      )}
      {f === 'drive' && <Arrows from={251} y={119} left={false} />}
      {f === 'regen' && <Arrows from={287} y={119} left />}
      {f === 'charge' && (
        <>
          <Arrows from={414} y={88} left />
          <path className="wire" d="M368 88 H232 Q222 88 222 98 V103" />
          <path className="wire" d="M215 97 L222 105 L229 97" />
          <circle className="port" cx="352" cy="88" r="5" />
        </>
      )}
    </svg>
  );
}

const value = (x: number | null | undefined, digits: number, unit: string) => (x == null ? 'kein Wert' : `${num(x, digits)} ${unit}`);
const figure = (x: number | null | undefined, digits: number) => (x == null ? null : num(x, digits));
const spread = (low: number | null | undefined, high: number | null | undefined, digits: number, unit: string) =>
  low == null || high == null ? null : `${num(low, digits)} bis ${num(high, digits)} ${unit}`;

export function Live({ values: v }: { values: Values }) {
  const soc = v.I4_HVBAT_SOC ?? null;
  const kw = power(v);
  const direction = flow(v);
  const cockpit = cockpitSoc(v);
  const temps = spread(v.I4_HVBAT_CT_MIN, v.I4_HVBAT_CT_MAX, 0, '°C');
  const cells = spread(v.I4_CELL_V_MIN, v.I4_CELL_V_MAX, 3, 'V');

  return (
    <main>
      <section className="stage">
        <Car soc={soc} flow={direction} />
        <div className="hero-values">
          <div>
            <p className="big">{soc === null ? '–' : num(soc, 0)}<small>%</small></p>
            {cockpit !== null && <p className="cockpit" aria-label={`Im Cockpit ${num(cockpit, 0)} Prozent`}>({num(cockpit, 0)} %)</p>}
          </div>
          <p className={`power ${direction ?? ''}`}>{kw === null ? '–' : num(Math.abs(kw), Math.abs(kw) < 10 ? 1 : 0)}<small>kW</small></p>
        </div>
        <Figures items={[
          ['Tempo', figure(v.I4_VSS, 0), 'km/h'], ['Akku', figure(v.I4_HVBAT_T, 0), '°C'], ['Außen', figure(v.I4_AAT, 1), '°C'],
        ]} />
      </section>
      <h2>Akku</h2>
      <dl>
        <Row name="Energieinhalt">{value(v.I4_HVBAT_E_STORED, 1, 'kWh')}</Row>
        <Row name="Kapazität">{value(v.I4_HVBAT_E_CAP, 1, 'kWh')}</Row>
        {v.I4_SOH_AVG != null && <Row name="Akkugesundheit">{value(v.I4_SOH_AVG, 1, '%')}</Row>}
        {temps && <Row name="Kälteste bis wärmste Zelle">{temps}</Row>}
        {cells && <Row name="Zellspannungen">{cells}</Row>}
        <Row name="Spannung">{value(v.I4_HVBAT_V, 0, 'V')}</Row>
        <Row name="Strom">{value(v.I4_HVBAT_CURRENT, 0, 'A')}</Row>
      </dl>
      <h2>Fahrzeug</h2>
      <dl><Row name="Kilometerstand">{value(v.I4_ODO1, 0, 'km')}</Row></dl>
    </main>
  );
}
