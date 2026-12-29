import { ECU_NAMES } from './catalog';

/** Dienst 19, Unterfunktion 02: Fehler auflisten, die vorläufig (04) oder bestätigt (08) sind. */
export const FAULT_REQUEST = '19020C';

export interface Fault { code: string; active: boolean; confirmed: boolean }

/** Aufbau: eine Statusmaske, dann je Fehler 3 Byte Code und 1 Byte Status. */
export function decodeFaults(data: Uint8Array): Fault[] {
  const out: Fault[] = [];
  for (let i = 1; i + 4 <= data.length; i += 4) {
    const code = [...data.slice(i, i + 3)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    if (code === '000000') continue;
    const status = data[i + 3];
    // Bit 6: in diesem Fahrzyklus noch nicht geprüft. Bit 0 stammt dann von früher.
    out.push({ code, active: (status & 0x41) === 0x01, confirmed: (status & 0x08) !== 0 });
  }
  return out;
}

export const KNOWN_ECUS = Object.keys(ECU_NAMES);
/** Alle Einzeladressen. DF und EF sprechen mehrere Steuergeräte zugleich an und bleiben außen vor. */
export const ALL_ECUS = Array.from({ length: 0xef }, (_, i) => (i + 1).toString(16).toUpperCase().padStart(2, '0'))
  .filter((e) => e !== 'DF' && e !== 'EF');

export const ecuName = (ecu: string) => ECU_NAMES[ecu] ?? `Steuergerät ${ecu}`;
