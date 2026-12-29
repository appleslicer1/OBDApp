import { describe, expect, it } from 'vitest';
import fixtures from '../data/fixtures-2023.json';
import { pickChannel } from './ble';
import { command, COMMANDS } from './catalog';
import { decodeCommand } from './decode';
import { DemoTransport, frames } from './demo';
import { Elm } from './elm';
import { parseReadResponse } from './isotp';
import type { Transport } from './transport';

/** Spielt einen Adapter nach; null als Antwort heißt: er schweigt. */
class Fake implements Transport {
  label = 'fake';
  sent: string[] = [];
  drop = () => {};
  private onData = (_: string) => {};
  private answer: (cmd: string) => string | null;
  constructor(answer: (cmd: string) => string | null) { this.answer = answer; }
  async open(onData: (t: string) => void, onLost: () => void) { this.onData = onData; this.drop = onLost; }
  async write(t: string) {
    const cmd = t.trim();
    this.sent.push(cmd);
    const a = this.answer(cmd);
    if (a !== null) queueMicrotask(() => { this.onData(a.slice(0, 5)); this.onData(`${a.slice(5)}\r>`); });
  }
  async close() {}
}
const soc = frames('07', '62E5CE1A901A901A90').join('\r');

describe('Decoder gegen echte Antworten eines i4 von 2023', () => {
  it.each(fixtures.cases.map((c, i) => [`${c.ecu}.${c.did} #${i}`, c] as const))('%s', (_n, c) => {
    const r = parseReadResponse(c.response, c.ecu, c.did);
    if (r.kind !== 'data') throw new Error(r.kind);
    const got = decodeCommand(command(c.ecu, c.did), r.data);
    for (const [id, want] of Object.entries(c.expected)) expect(got[id], id).toBeCloseTo(want as number, 3);
  });
});

describe('ISO-TP', () => {
  it('meldet Absage, wartet aber bei 0x78 auf die Antwort', () => {
    expect(parseReadResponse(frames('07', '7F2231'), '07', 'E5CE')).toEqual({ kind: 'rejected', code: 0x31 });
    const r = parseReadResponse([...frames('07', '7F2278'), ...soc.split('\r')], '07', 'E5CE');
    expect(r.kind).toBe('data');
  });
  it('erkennt fehlende Rahmen und fremde Steuergeräte', () => {
    const long = frames('29', `62DC98${'11'.repeat(20)}`);
    expect(parseReadResponse([long[0], ...long.slice(2)], '29', 'DC98').kind).toBe('broken');
    expect(parseReadResponse(long.slice(0, 2), '29', 'DC98').kind).toBe('broken');
    expect(parseReadResponse(soc.split('\r'), '15', 'E5CE').kind).toBe('none');
  });
});

describe('Elm', () => {
  it('liest über den Demo-Adapter jede Abfrage im Katalog', async () => {
    const elm = new Elm(new DemoTransport(0));
    await elm.connect(() => {});
    const seen = new Set<string>();
    for (const c of COMMANDS) seen.add((await elm.read(c.ecu, c.did)).status);
    expect([...seen].sort()).toEqual(['ok', 'rejected']);
  });
  it('sendet nur AT-Befehle und Leseabfragen und lehnt Unbekanntes ab', async () => {
    const t = new Fake((c) => (c.startsWith('AT') ? 'OK' : soc));
    const elm = new Elm(t);
    await elm.connect(() => {});
    expect(t.sent.every((c) => /^(AT|22[0-9A-F]{4}$)/.test(c))).toBe(true);
    expect(() => elm.read('07', '1234')).toThrow(/Katalog/);
  });
  it('wechselt auf eigene Rahmen, wenn der Dongle ATCEA nicht kennt', async () => {
    const t = new Fake((c) =>
      c.startsWith('ATCEA') ? '?' : c.startsWith('AT') ? 'OK' : c === '070322E5CE' ? soc : 'NO DATA');
    const elm = new Elm(t);
    await elm.connect(() => {});
    expect(elm.framing).toBe('manual');
  });
  it('erklärt, wenn das Auto schläft', async () => {
    const elm = new Elm(new Fake((c) => (c.startsWith('AT') ? 'OK' : 'NO DATA')));
    await expect(elm.connect(() => {})).rejects.toThrow(/Fahrbereitschaft/);
  });
  it('erholt sich nach einem Timeout', async () => {
    let mute = false;
    const elm = new Elm(new Fake((c) => {
      if (c.startsWith('AT')) return 'OK';
      if (mute && c) { mute = false; return null; }
      return c ? soc : 'STOPPED';
    }), 30);
    await elm.connect(() => {});
    mute = true;
    expect((await elm.read('07', 'E5CE')).status).toBe('error');
    expect((await elm.read('07', 'E5CE')).status).toBe('ok');
  });
  it('bricht offene Abfragen ab, wenn die Verbindung wegfällt', async () => {
    let mute = false;
    let lost = 0;
    const t = new Fake((c) => (c.startsWith('AT') ? 'OK' : mute ? null : soc));
    const elm = new Elm(t);
    await elm.connect(() => { lost++; });
    mute = true;
    const p = elm.read('07', 'E5CE');
    setTimeout(() => t.drop(), 5);
    await expect(p).rejects.toThrow(/getrennt/);
    expect(lost).toBe(1);
  });
});

it('wählt das Vgate-Layout vor anderen Kanälen', () => {
  const ch = (uuid: string, p: object) => ({ uuid, properties: p, descriptors: [] }) as never;
  const id = (s: string) => `0000${s}-0000-1000-8000-00805F9B34FB`;
  const got = pickChannel([
    { uuid: id('FFF0'), characteristics: [ch(id('FFF1'), { notify: true, write: true })] },
    { uuid: id('18F0'), characteristics: [ch(id('2AF0'), { notify: true }), ch(id('2AF1'), { write: true })] },
  ]);
  expect(got?.write).toBe(id('2AF1'));
  expect(pickChannel([])).toBeNull();
});
