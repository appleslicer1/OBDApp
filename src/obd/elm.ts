import { command, type Command } from './catalog';
import { decodeCommand, type Values } from './decode';
import { parseReadResponse } from './isotp';
import type { Transport } from './transport';

export type ReadResult =
  | { status: 'ok'; values: Values; raw: string[] }
  | { status: 'rejected'; code: number; raw: string[] }
  | { status: 'silent' | 'error'; detail: string; raw: string[] };

/** auto: Adapter baut die Rahmen. manual: wir liefern Adresse und Länge selbst mit. */
export type Framing = 'auto' | 'manual';

const INIT = [
  'ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATSP6', 'ATAT1', 'ATST96',
  'ATSH6F1', 'ATFCSH6F1', 'ATFCSD07300000', 'ATFCSM1',
];
const ADAPTER_ERRORS = /CAN ERROR|BUS ERROR|BUS BUSY|BUFFER FULL|FB ERROR|DATA ERROR|RX ERROR|STOPPED|UNABLE|^\?$|^ERR/;

/**
 * Spricht mit dem ELM327. Öffentlich gibt es nur read(): gesendet werden
 * ausschließlich Leseabfragen (Dienst 22) aus dem Katalog.
 */
export class Elm {
  version = '';
  framing: Framing = 'auto';
  private buffer = '';
  private waiter: ((text: string) => void) | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private ecu = '';
  private stale = false;
  private lost = false;
  private transport: Transport;
  private timeoutMs: number;

  constructor(transport: Transport, timeoutMs = 5000) {
    this.transport = transport;
    this.timeoutMs = timeoutMs;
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
      await this.chooseFraming();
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
    const run = this.queue.then(() => this.readNow(cmd));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Manche ELM327-Nachbauten beherrschen ATCEA nicht. Dann bauen wir die Rahmen selbst. */
  private async chooseFraming(): Promise<void> {
    const probe = command('07', 'E5CE');
    for (const mode of ['auto', 'manual'] as const) {
      this.framing = mode;
      this.ecu = '';
      await this.expectOk(mode === 'auto' ? 'ATCAF1' : 'ATCAF0');
      if (mode === 'manual') await this.send('ATCEA');
      const r = await this.readNow(probe);
      if (r.status === 'ok' || r.status === 'rejected') return;
    }
    throw new Error(
      'Der Dongle antwortet, das Auto aber nicht. Schalte die Fahrbereitschaft ein und verbinde dich erneut.',
    );
  }

  private async readNow(cmd: Command): Promise<ReadResult> {
    if (this.ecu !== cmd.ecu) {
      this.ecu = '';
      const setup = [`ATCRA6${cmd.ecu}`, `ATFCSD${cmd.ecu}300000`];
      if (this.framing === 'auto') setup.push(`ATCEA${cmd.ecu}`);
      for (const c of setup) {
        const lines = await this.send(c);
        if (!lines.includes('OK')) {
          return { status: 'error', detail: `Dongle kennt ${c} nicht`, raw: lines };
        }
      }
      this.ecu = cmd.ecu;
    }
    const request = this.framing === 'auto' ? `22${cmd.did}` : `${cmd.ecu}0322${cmd.did}`;
    let raw: string[];
    try {
      raw = await this.send(request);
    } catch (e) {
      if (this.lost) throw e;
      return { status: 'error', detail: (e as Error).message, raw: [] };
    }
    const r = parseReadResponse(raw, cmd.ecu, cmd.did);
    if (r.kind === 'data') return { status: 'ok', values: decodeCommand(cmd, r.data), raw };
    if (r.kind === 'rejected') return { status: 'rejected', code: r.code, raw };
    if (r.kind === 'broken') return { status: 'error', detail: r.reason, raw };
    const err = raw.find((l) => ADAPTER_ERRORS.test(l));
    return err
      ? { status: 'error', detail: err, raw }
      : { status: 'silent', detail: 'Keine Antwort', raw };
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
