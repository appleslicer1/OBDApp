import fixtures from '../data/fixtures-2023.json';
import { COMMANDS, keyOf, type Fmt } from './catalog';
import type { Transport } from './transport';

const toHex = (n: number, digits: number) => n.toString(16).toUpperCase().padStart(digits, '0');

function encode(data: Uint8Array, fmt: Fmt, value: number): void {
  let raw = Math.round(((value - (fmt.add ?? 0)) * (fmt.div ?? 1)) / (fmt.mul ?? 1));
  if (raw < 0) raw += 2 ** fmt.len;
  const start = (fmt.bix ?? 0) / 8;
  const bytes = fmt.len / 8;
  for (let i = 0; i < bytes; i++) data[start + i] = Math.floor(raw / 256 ** (bytes - 1 - i)) % 256;
}

/** Erfundener Ablauf: 45 s Fahrt mit Rekuperation, dann 30 s Schnellladen. */
function scenario(t: number): Record<string, number> {
  const wave = Math.sin(t / 7);
  const charging = t % 75 > 45;
  const soc = 64 - (t % 1000) / 240;
  const cap = 77.2;
  const current = charging ? -268 : 75 + 110 * Math.sin(t / 7 + 0.9);
  return {
    I4_HVBAT_SOC: soc, I4_HVBAT_C_SOC_MIN: soc - 0.4, I4_HVBAT_C_SOC_MAX: soc + 0.3,
    I4_HVBAT_V: 392 - current * 0.04, I4_HVBAT_CURRENT: current,
    I4_HVBAT_E_STORED: (cap * (soc - 3)) / 100, I4_HVBAT_E_CAP: cap,
    I4_HVBAT_CT_MIN: 23.5, I4_HVBAT_CT_MAX: 26.1, I4_HVBAT_T: 24.8,
    I4_SOH_MIN: 95.1, I4_SOH_AVG: 95.8, I4_SOH_MAX: 96.4, I4_CELL_V_MIN: 3.861, I4_CELL_V_MAX: 3.874,
    I4_VSS: charging ? 0 : 74 + 28 * wave, I4_AAT: 6.5, I4_ODO1: 24817, I4_ODO2: 24817,
  };
}

const recorded = new Map(fixtures.cases.map((c) => [keyOf(c), c.response]));

function reply(ecu: string, did: string, t: number): string[] {
  const cmd = COMMANDS.find((c) => c.ecu === ecu && c.did === did);
  const values = scenario(t);
  if (cmd?.signals.some((s) => s.id in values)) {
    const size = Math.max(...cmd.signals.map((s) => (s.fmt.bix ?? 0) + s.fmt.len)) / 8;
    const data = new Uint8Array(size).fill(0xff);
    for (const s of cmd.signals) if (s.id in values) encode(data, s.fmt, values[s.id]);
    return frames(ecu, `62${did}${[...data].map((b) => toHex(b, 2)).join('')}`);
  }
  // Übrige Abfragen: echte Aufzeichnung von 2023 oder „nicht unterstützt“.
  return recorded.get(`${ecu}.${did}`) ?? frames(ecu, '7F2231');
}

export function frames(ecu: string, payload: string): string[] {
  const head = `6${ecu}F1`;
  const len = payload.length / 2;
  if (len <= 6) return [`${head}${toHex(len, 2)}${payload}`.padEnd(19, 'F')];
  const out = [`${head}1${toHex(len, 3)}${payload.slice(0, 10)}`];
  for (let i = 10, n = 1; i < payload.length; i += 12, n++) {
    out.push(`${head}2${toHex(n & 15, 1)}${payload.slice(i, i + 12)}`.padEnd(19, 'F'));
  }
  return out;
}

/** Simuliert Dongle und Auto auf Protokollebene, damit die Demo denselben Weg nimmt wie echte Daten. */
export class DemoTransport implements Transport {
  label = 'Demo';
  private onData: (t: string) => void = () => undefined;
  private ecu = '';
  private open_ = false;
  private started = Date.now();
  private delayMs: number;

  constructor(delayMs = 25) {
    this.delayMs = delayMs;
  }

  async open(onData: (t: string) => void): Promise<void> {
    this.onData = onData;
    this.open_ = true;
  }

  async write(text: string): Promise<void> {
    const cmd = text.trim();
    let out = 'OK';
    if (cmd === 'ATZ') out = 'ELM327 v2.2';
    else if (cmd.startsWith('ATCEA')) this.ecu = cmd.slice(5);
    else if (cmd.startsWith('22')) {
      out = reply(this.ecu, cmd.slice(2), (Date.now() - this.started) / 1000).join('\r');
    }
    else if (cmd.startsWith('19')) {
      const known = ['07', '14', '29', '30', '60', '63', '78'].includes(this.ecu);
      // Erfundene Codes.
      const faults: Record<string, string> = { 29: 'DE000128', 78: 'DE00022FDE000308' };
      out = known ? frames(this.ecu, `5902FF${faults[this.ecu] ?? ''}`).join('\r') : 'NO DATA';
    }
    setTimeout(() => this.open_ && this.onData(`${out}\r\r>`), this.delayMs);
  }

  async close(): Promise<void> {
    this.open_ = false;
  }
}
