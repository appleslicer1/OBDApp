import raw from '../data/obdb-i4.json';

export interface Fmt {
  bix?: number; len: number; min?: number; max?: number;
  mul?: number; div?: number; add?: number; nullmax?: number; sign?: boolean; unit: string;
}
export interface Signal { id: string; name: string; fmt: Fmt }
export interface Command { ecu: string; did: string; confirmed2023: boolean; signals: Signal[] }

export const COMMANDS = raw.commands as Command[];
export const DATA_SOURCE = { url: raw.source, commit: raw.commit, license: raw.license };

export const keyOf = (c: { ecu: string; did: string }) => `${c.ecu}.${c.did}`;
const byKey = new Map(COMMANDS.map((c) => [keyOf(c), c]));

export function command(ecu: string, did: string): Command {
  const c = byKey.get(`${ecu}.${did}`);
  if (!c) throw new Error(`Abfrage ${ecu}.${did} steht nicht im Katalog`);
  return c;
}

export const ECU_NAMES: Record<string, string> = {
  '07': 'Hochvoltakku', '14': 'Ladeanschluss', '15': 'Ladegerät', '1A': 'Antrieb',
  '29': 'Bremsen und Reifen', '30': 'Lenkung', '56': 'Türen und Schloss',
  '60': 'Kombiinstrument', '63': 'Navigation', '78': 'Klima',
};
