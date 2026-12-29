import raw from '../data/obdb-i4.json';

export interface Fmt {
  bix?: number; len: number; min?: number; max?: number;
  mul?: number; div?: number; add?: number; nullmax?: number; sign?: boolean; unit: string;
}
export interface Signal { id: string; name: string; fmt: Fmt }
export interface Command { ecu: string; did: string; confirmed2023: boolean; signals: Signal[] }

/**
 * Der Akkustrom ist ein 32-Bit-Wert. OBDb liest nur die unteren 16 Bit, das läuft ab 327 A über.
 * Belegt durch Rohdaten: FFFF7378 beim Beschleunigen, 000068CA beim Schnellladen.
 * Positiv heißt Entladen, negativ Laden (an einem i4 von 2024 geprüft).
 */
const CURRENT: Fmt = { len: 32, sign: true, mul: -1, div: 100, min: -2000, max: 2000, unit: 'amps' };

/** Von einem Nutzer an einem i4 gemessen: https://github.com/OBDb/BMW-i4/issues/40. Am i4 von 2024 plausibel. */
const EXTRA: Command[] = [
  {
    ecu: '07', did: 'E545', confirmed2023: false,
    signals: [
      { id: 'I4_SOH_MIN', name: 'State of health, minimum', fmt: { bix: 16, len: 16, div: 100, max: 110, unit: 'percent' } },
      { id: 'I4_SOH_AVG', name: 'State of health, average', fmt: { bix: 32, len: 16, div: 100, max: 110, unit: 'percent' } },
      { id: 'I4_SOH_MAX', name: 'State of health, maximum', fmt: { bix: 48, len: 16, div: 100, max: 110, unit: 'percent' } },
    ],
  },
  {
    ecu: '07', did: 'E553', confirmed2023: false,
    signals: [
      { id: 'I4_CELL_V_MIN', name: 'Lowest cell voltage', fmt: { len: 16, div: 1000, min: 1, max: 5, unit: 'volts' } },
      { id: 'I4_CELL_V_MAX', name: 'Highest cell voltage', fmt: { bix: 16, len: 16, div: 1000, min: 1, max: 5, unit: 'volts' } },
    ],
  },
];

const fromObdb = (raw.commands as Command[]).map((c) => ({
  ...c,
  signals: c.signals.map((s) => (s.id === 'I4_HVBAT_CURRENT' ? { ...s, fmt: CURRENT } : s)),
}));
const battery = fromObdb.findIndex((c) => c.ecu !== '07');
export const COMMANDS: Command[] = [...fromObdb.slice(0, battery), ...EXTRA, ...fromObdb.slice(battery)];
export const DATA_SOURCE = { url: raw.source, commit: raw.commit, license: raw.license };

export const keyOf = (c: { ecu: string; did: string }) => `${c.ecu}.${c.did}`;
const byKey = new Map(COMMANDS.map((c) => [keyOf(c), c]));

export function command(ecu: string, did: string): Command {
  const c = byKey.get(`${ecu}.${did}`);
  if (!c) throw new Error(`Abfrage ${ecu}.${did} steht nicht im Katalog`);
  return c;
}

export const ECU_NAMES: Record<string, string> = {
  '07': 'Hochvoltakku', '14': 'Antriebselektronik', '15': 'Ladegerät', '1A': 'Antrieb',
  '29': 'Bremsen und Reifen', '30': 'Lenkung', '56': 'Türen und Schloss',
  '60': 'Kombiinstrument', '63': 'Navigation', '78': 'Klima',
};
