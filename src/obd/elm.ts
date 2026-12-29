import { command, type Command } from './catalog';
import { decodeCommand, type Values } from './decode';
import { decodeFaults, FAULT_REQUEST, type Fault } from './faults';
import { parseResponse, type UdsResult } from './isotp';
import type { Transport } from './transport';

export type ReadResult =
  | { status: 'ok'; values: Values; raw: string[] }
  | { status: 'rejected'; code: number; raw: string[] }
  | { status: 'silent' | 'error'; detail: string; raw: string[] };

export type FaultResult =
  | { status: 'ok'; faults: Fault[]; raw: string[] }
  | { status: 'rejected'; code: number; raw: string[] }
  | { status: 'silent' | 'error'; detail: string; raw: string[] };

/**
 * Lange Antworten kommen in mehreren CAN-Rahmen. Nach dem ersten wartet das Auto auf eine Quittung
 * (Flow Control). ELM327-Nachbauten setzen das unterschiedlich um, darum probieren wir Varianten durch.
 */
export interface Variant {
  name: string;
  /** Einmalige Einstellungen. */
  setup: string[];
  /** Einstellungen je Steuergerät. */
  select: (ecu: string) => string[];
  request: (ecu: string, uds: string) => string;
  /** Quittung, die die App selbst sendet. */
  ack?: (ecu: string) => string;
}

const short = (_: string, uds: string) => uds;
// Volle 8 Byte: Manche Steuergeräte ignorieren kürzere Rahmen.
const full = (ecu: string, uds: string) => `${ecu}0${uds.length / 2}${uds}`.padEnd(16, '0');
const AUTO = ['ATCAF1', 'ATCFC1', 'ATAT1', 'ATST96'];
const RAW = ['ATCAF0', 'ATCEA'];

export const VARIANTS: Variant[] = [
  {
    name: 'Adapter, Quittung mit Adresse',
    setup: [...AUTO, 'ATFCSH6F1', 'ATFCSD07300000', 'ATFCSM1'],
    select: (e) => [`ATFCSD${e}300000`, `ATCEA${e}`], request: short,
  },
  {
    // Die Pause nach der ersten Teilantwort bleibt unter den üblichen 1000 ms, nach denen das Auto aufgibt.
    name: 'App quittiert selbst',
    setup: [...RAW, 'ATCFC0', 'ATAT0', 'ATST32'],
    select: () => [], request: full, ack: (e) => `${e}30${'0'.repeat(12)}`,
  },
  {
    name: 'Rohdaten, Quittung mit Adresse',
    setup: [...RAW, 'ATCFC1', 'ATAT1', 'ATST96', 'ATFCSH6F1', 'ATFCSD07300000', 'ATFCSM1'],
    select: (e) => [`ATFCSD${e}300000`], request: full,
  },
  {
    name: 'Adapter, Quittung ohne Adresse',
    setup: [...AUTO, 'ATFCSH6F1', 'ATFCSD300000', 'ATFCSM1'],
    select: (e) => [`ATCEA${e}`], request: short,
  },
  {
    name: 'Adapter, automatische Quittung',
    setup: [...AUTO, 'ATFCSM0'],
    select: (e) => [`ATCEA${e}`], request: short,
  },
];

const INIT = ['ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATSP6', 'ATSH6F1'];
const ADAPTER_ERRORS = /CAN ERROR|BUS ERROR|BUS BUSY|BUFFER FULL|FB ERROR|DATA ERROR|RX ERROR|STOPPED|UNABLE|^\?$|^ERR/;

function failure(r: Exclude<UdsResult, { kind: 'data' }>, raw: string[]) {
  if (r.kind === 'rejected') return { status: 'rejected' as const, code: r.code, raw };
  if (r.kind === 'broken') return { status: 'error' as const, detail: r.reason, raw };
  const err = raw.find((l) => ADAPTER_ERRORS.test(l));
  return err
    ? { status: 'error' as const, detail: err, raw }
    : { status: 'silent' as const, detail: 'Keine Antwort', raw };
}

/**
 * Spricht mit dem ELM327. Öffentlich gibt es nur read() und readFaults(): gesendet werden
 * ausschließlich Leseabfragen aus dem Katalog (Dienst 22) und das Auflisten von Fehlern (Dienst 19).
 */
export class Elm {
  version = '';
  variant: Variant = VARIANTS[0];
  /** Falsch, wenn keine Variante lange Antworten vollständig liefert. */
  longReplies = true;
  private buffer = '';
  private waiter: ((text: string) => void) | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private ecu = '';
  private stale = false;
  private lost = false;
  private transport: Transport;
  private timeoutMs: number;
  private settleMs: number;

  constructor(transport: Transport, timeoutMs = 5000, settleMs = 1100) {
    this.transport = transport;
    this.timeoutMs = timeoutMs;
    this.settleMs = settleMs;
  }

  async connect(onLost: () => void): Promise<void> {
    await this.transport.open(
      (t) => this.receive(t),
      () => {
        if (this.lost) return;
        this.lost = true;
        this.waiter?.('');
        onLost();
      },
    );
    try {
      this.version = (await this.send('ATZ')).filter((l) => l !== 'ATZ').join(' ');
      for (const c of INIT) await this.expectOk(c);
      await this.chooseVariant();
    } catch (e) {
      await this.close();
      throw e;
    }
  }

  async close(): Promise<void> {
    this.lost = true;
    this.waiter?.('');
    await this.transport.close();
  }

  read(ecu: string, did: string): Promise<ReadResult> {
    const cmd = command(ecu, did);
    return this.enqueue(() => this.readNow(cmd));
  }

  readFaults(ecu: string): Promise<FaultResult> {
    if (!/^[0-9A-F]{2}$/.test(ecu)) throw new Error(`Ungültige Adresse ${ecu}`);
    return this.enqueue(async () => {
      const { result: r, raw } = await this.request(ecu, FAULT_REQUEST, '5902');
      return r.kind === 'data' ? { status: 'ok', faults: decodeFaults(r.data), raw } : failure(r, raw);
    });
  }

  /** Kurz warten beim Suchen, sonst dauert jede unbelegte Adresse 0,6 Sekunden. */
  setFast(on: boolean): Promise<void> {
    const normal = this.variant.setup.find((c) => c.startsWith('ATST')) ?? 'ATST96';
    return this.enqueue(async () => {
      await this.send(on ? 'ATST32' : normal);
    });
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async chooseVariant(): Promise<void> {
    const probe = command('07', 'E5CE');
    let partial: Variant | null = null;
    for (const v of VARIANTS) {
      if (!(await this.use(v))) continue;
      const r = await this.readNow(probe);
      if (r.status === 'ok' || r.status === 'rejected') return;
      if (r.raw.some((l) => l.startsWith('607F1'))) {
        partial ??= v;
        // Das Auto wartet noch auf die Quittung und nimmt erst danach neue Fragen an.
        await new Promise((resolve) => setTimeout(resolve, this.settleMs));
      }
    }
    if (partial && (await this.use(partial))) {
      this.longReplies = false;
      return;
    }
    throw new Error(
      'Der Dongle antwortet, das Auto aber nicht. Schalte die Fahrbereitschaft ein und verbinde dich erneut.',
    );
  }

  private async use(v: Variant): Promise<boolean> {
    this.variant = v;
    this.ecu = '';
    for (const c of v.setup) if (!(await this.send(c)).includes('OK')) return false;
    return true;
  }

  private async readNow(cmd: Command): Promise<ReadResult> {
    const { result: r, raw } = await this.request(cmd.ecu, `22${cmd.did}`, `62${cmd.did}`);
    return r.kind === 'data' ? { status: 'ok', values: decodeCommand(cmd, r.data), raw } : failure(r, raw);
  }

  private async request(ecu: string, uds: string, positive: string): Promise<{ result: UdsResult; raw: string[] }> {
    const v = this.variant;
    let raw: string[] = [];
    try {
      if (this.ecu !== ecu) {
        this.ecu = '';
        for (const c of [`ATCRA6${ecu}`, ...v.select(ecu)]) {
          const lines = await this.send(c);
          if (!lines.includes('OK')) return { result: { kind: 'broken', reason: `Dongle kennt ${c} nicht` }, raw: lines };
        }
        this.ecu = ecu;
      }
      raw = await this.send(v.request(ecu, uds));
      if (v.ack && raw.some((l) => l.startsWith(`6${ecu}F11`))) {
        raw = [...raw, ...(await this.send(v.ack(ecu)))];
      }
    } catch (e) {
      if (this.lost) throw e;
      return { result: { kind: 'broken', reason: (e as Error).message }, raw };
    }
    return { result: parseResponse(raw, ecu, positive), raw };
  }

  private async expectOk(cmd: string): Promise<void> {
    const lines = await this.send(cmd);
    if (!lines.includes('OK')) {
      throw new Error(`Der Dongle unterstützt ${cmd} nicht (Antwort: ${lines.join(' ') || 'leer'}).`);
    }
  }

  private receive(text: string): void {
    // Manche Adapter streuen Nullbytes ein.
    this.buffer += text.replace(/\0/g, '');
    const end = this.buffer.indexOf('>');
    if (end < 0) return;
    const reply = this.buffer.slice(0, end);
    this.buffer = this.buffer.slice(end + 1);
    this.waiter?.(reply);
  }

  private exchange(text: string, ms: number): Promise<string | null> {
    this.buffer = '';
    return new Promise((resolve, reject) => {
      const done = (r: string | null) => {
        clearTimeout(timer);
        this.waiter = null;
        resolve(r);
      };
      const timer = setTimeout(() => done(null), ms);
      this.waiter = done;
      this.transport.write(text).catch((e) => {
        clearTimeout(timer);
        this.waiter = null;
        reject(e);
      });
    });
  }

  private async send(cmd: string): Promise<string[]> {
    if (this.lost) throw new Error('Verbindung getrennt');
    if (this.stale) {
      // Nach einem Timeout läuft die alte Abfrage evtl. noch: abbrechen, bevor wir weiterfragen.
      await this.exchange('\r', 1000);
      this.stale = false;
    }
    const reply = await this.exchange(`${cmd}\r`, this.timeoutMs);
    if (this.lost) throw new Error('Verbindung getrennt');
    if (reply === null) {
      this.stale = true;
      throw new Error(`Der Dongle antwortet nicht auf ${cmd}.`);
    }
    return reply.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
  }
}
