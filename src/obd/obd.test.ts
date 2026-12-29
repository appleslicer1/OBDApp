import { afterEach, describe, expect, it, vi } from 'vitest';
import fixtures from '../data/fixtures-2023.json';
import { BleTransport, listChannels, type BleLink } from './ble';
import { command, COMMANDS } from './catalog';
import { decodeCommand } from './decode';
import { DemoTransport, frames } from './demo';
import { ALL_ECUS } from './faults';
import { Elm, VARIANTS } from './elm';
import { parseReadResponse } from './isotp';
import type { Transport } from './transport';
import { loadDevice, saveDevice } from './saved';
import { canReconnect, forgetWebDevice, openWebLink } from './webble';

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
    // Hier läuft der 16-Bit-Wert aus OBDb über, siehe catalog.ts.
    if (c.response[1] === '607F1217378FFFFFFFF') return expect(got.I4_HVBAT_CURRENT).toBeCloseTo(359.76, 3);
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
    for (const v of VARIANTS) {
      expect(v.request('07', '22E5CE')).toMatch(/^(22E5CE|070322E5CE000000)$/);
      expect(v.ack?.('07') ?? '0730000000000000').toBe('0730000000000000');
    }
    expect(() => elm.read('07', '1234')).toThrow(/Katalog/);
  });
  /** Verhalten aus dem Protokoll vom 29.12.2026: Vgate iCar Pro an einem i4 von 2024. */
  const vgate = (ack: boolean) => (c: string) => {
    if (c.startsWith('AT')) return 'OK';
    const [first, rest] = ['607F1100962E5CE1112', '607F121110D1120FFFF'];
    if (c === '22E5CE') return `${first}\rCAN ERROR`;
    if (c === '070322E5CE000000') return first;
    if (c === '0730000000000000' && ack) return rest;
    if (c === '22E54D') return '607F10562E54D9574';
    return 'NO DATA';
  };
  it('quittiert selbst, wenn der Dongle an der Quittung scheitert', async () => {
    const elm = new Elm(new Fake(vgate(true)), 100, 0);
    await elm.connect(() => {});
    expect(elm.variant.name).toBe('App quittiert selbst');
    const r = await elm.read('07', 'E5CE');
    expect(r.status === 'ok' && r.values.I4_HVBAT_SOC).toBeCloseTo(43.7);
  });
  it('verbindet sich auch, wenn nur kurze Antworten durchkommen', async () => {
    const elm = new Elm(new Fake(vgate(false)), 100, 0);
    await elm.connect(() => {});
    expect(elm.longReplies).toBe(false);
    expect((await elm.read('07', 'E54D')).status).toBe('ok');
  });
  it('kommt ohne ATCEA aus', async () => {
    const elm = new Elm(new Fake((c) =>
      /^ATCEA../.test(c) ? '?' : c.startsWith('AT') ? 'OK' : c === '070322E5CE000000' ? soc : 'NO DATA'), 100, 0);
    await elm.connect(() => {});
    expect((await elm.read('07', 'E5CE')).status).toBe('ok');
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

const id = (s: string) => `0000${s}-0000-1000-8000-00805F9B34FB`;
const ch = (uuid: string, properties: object) => ({ uuid, properties, descriptors: [] }) as never;
const VGATE: BleLink['services'] = [
  { uuid: id('FFF0'), characteristics: [ch(id('FFF1'), { notify: true, write: true })] },
  { uuid: id('18F0'), characteristics: [ch(id('2AF0'), { notify: true }), ch(id('2AF1'), { write: true, writeWithoutResponse: true })] },
];

describe('Bluetooth', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Gerät, das nur über einen Kanal und eine Schreibart antwortet. */
  function link(works: (c: { write: string; noResponse: boolean }) => boolean): BleLink {
    const subs = new Map<string, (v: DataView) => void>();
    return {
      id: 'a1', name: 'IOS-Vlink', services: VGATE,
      async subscribe(c, cb) { subs.set(c.service, cb); },
      async write(c, bytes) {
        if (!works(c)) return;
        const cmd = new TextDecoder().decode(bytes).trim();
        const out = cmd.startsWith('AT') ? 'OK' : soc;
        setTimeout(() => subs.get(c.service)!(new DataView(new TextEncoder().encode(`${out}\r\r>`).buffer)));
      },
      async close() {},
    };
  }

  it('probiert das Vgate-Layout zuerst und beide Schreibarten', () => {
    const got = listChannels(VGATE);
    expect(got.map((c) => [c.write, c.noResponse])).toEqual([
      [id('2AF1'), false], [id('2AF1'), true], [id('FFF1'), false],
    ]);
    expect(listChannels([])).toEqual([]);
  });
  it.each([
    ['nur ohne Bestätigung', (c: { noResponse: boolean }) => c.noResponse],
    ['nur auf einem anderen Dienst', (c: { write: string }) => c.write === id('FFF1')],
  ])('findet einen Dongle, der %s antwortet', async (_n, works) => {
    const elm = new Elm(new BleTransport(async () => link(works), 20));
    await elm.connect(() => {});
    expect((await elm.read('07', 'E5CE')).status).toBe('ok');
  });
  it('schreibt mit, was passiert ist, wenn nichts antwortet', async () => {
    const t = new BleTransport(async () => link(() => false), 5);
    await expect(new Elm(t).connect(() => {})).rejects.toThrow(/keinem Kanal/);
    expect(t.log.join()).toMatch(/2af1 \(write, writeWithoutResponse\).*Keine Antwort/);
  });
  it.each(['original', 'neu', 'beide'])('empfängt im Browser jedes Paket einmal (Ereignis am Objekt: %s)', async (where) => {
    const make = () => Object.assign(new EventTarget(), { uuid: id('2AF0'), properties: { notify: true }, value: undefined as DataView | undefined });
    const [first, second] = [make(), make()];
    Object.assign(first, { startNotifications: async () => second });
    const gatt = {
      connect: async () => gatt, disconnect() {},
      getPrimaryServices: async () => [{ uuid: id('18F0'), getCharacteristics: async () => [first] }],
    };
    vi.stubGlobal('navigator', { bluetooth: { requestDevice: async () => Object.assign(new EventTarget(), { gatt }) } });
    const l = await openWebLink([], null, () => {});
    const got: number[] = [];
    await l.subscribe({ service: id('18F0'), notify: id('2AF0'), write: '', noResponse: false }, (v) => got.push(v.getUint8(0)));
    for (const n of [1, 2]) {
      for (const o of where === 'original' ? [first] : where === 'neu' ? [second] : [first, second]) {
        o.value = new DataView(Uint8Array.of(n).buffer);
        o.dispatchEvent(new Event('characteristicvaluechanged'));
      }
    }
    expect(got).toEqual([1, 2]);
  });
});

describe('Stromrichtung, Rohdaten eines i4 von 2024', () => {
  it.each([['607F12168CAFFFFFFFF', '0000', -268.26], ['607F121F8B8FFFFFFFF', 'FFFF', 18.64]])('%s', (rest, high, want) => {
    const r = parseReadResponse([`607F1100762E561${high}`, rest as string], '07', 'E561');
    if (r.kind !== 'data') throw new Error(r.kind);
    expect(decodeCommand(command('07', 'E561'), r.data).I4_HVBAT_CURRENT).toBeCloseTo(want as number);
  });
});

describe('Fehlerspeicher', () => {
  const connect = async (answer: (c: string) => string) => {
    const t = new Fake((c) => (c.startsWith('AT') ? 'OK' : c === '22E5CE' ? soc : answer(c)));
    const elm = new Elm(t);
    await elm.connect(() => {});
    return { elm, t };
  };
  it('liest mehrere Fehler über mehrere Rahmen, auch nach „Antwort folgt“', async () => {
    const payload = `5902FF${'48123408'}${'D9040A2F'}${'21000124'.repeat(30)}`;
    const { elm, t } = await connect(() => [...frames('29', '7F1978'), ...frames('29', payload)].join('\r'));
    const r = await elm.readFaults('29');
    if (r.status !== 'ok') throw new Error(r.status);
    expect(r.faults).toHaveLength(32);
    expect(r.faults.slice(0, 3)).toEqual([
      { code: '481234', active: false, confirmed: true },
      { code: 'D9040A', active: true, confirmed: true },
      { code: '210001', active: false, confirmed: false },
    ]);
    expect(t.sent.at(-1)).toBe('19020C');
  });
  it('nennt einen Fehler nur aktiv, wenn er in diesem Fahrzyklus geprüft wurde', async () => {
    const { elm } = await connect(() => frames('29', '5902FFDE00016DDE00022F').join('\r'));
    expect(await elm.readFaults('29')).toMatchObject({ faults: [{ active: false, confirmed: true }, { active: true }] });
  });
  it('unterscheidet leer, abgelehnt und stumm', async () => {
    const { elm } = await connect(() => frames('29', '5902FF').join('\r'));
    expect(await elm.readFaults('29')).toMatchObject({ status: 'ok', faults: [] });
    const no = await connect(() => frames('29', '7F1911').join('\r'));
    expect(await no.elm.readFaults('29')).toMatchObject({ status: 'rejected', code: 0x11 });
    const off = await connect(() => 'NO DATA');
    expect((await off.elm.readFaults('29')).status).toBe('silent');
  });
  it('spricht nur Einzeladressen an', () => {
    expect(ALL_ECUS).toHaveLength(237);
    expect(ALL_ECUS).not.toContain('DF');
    expect(ALL_ECUS).not.toContain('F1');
  });
});

describe('Gespeicherter Dongle', () => {
  const saved = { id: 'a1', name: 'IOS-Vlink' };
  const device = (id: string) => {
    const gatt = { connect: async () => gatt, disconnect() {}, getPrimaryServices: async () => [] };
    return Object.assign(new EventTarget(), { id, name: 'IOS-Vlink', gatt });
  };
  const browser = (extra: object) => {
    const requestDevice = vi.fn(async (_: object) => device('a1'));
    vi.stubGlobal('navigator', { bluetooth: { requestDevice, ...extra } });
    return requestDevice;
  };
  afterEach(async () => { await forgetWebDevice(); vi.unstubAllGlobals(); });

  it('verbindet ohne Auswahl, wenn der Browser das Gerät kennt', async () => {
    const ask = browser({ getDevices: async () => [device('b2'), device('a1')] });
    expect((await openWebLink([], saved, () => {})).id).toBe('a1');
    expect(ask).not.toHaveBeenCalled();
  });
  it('fragt sonst einmal und merkt sich das Gerät bis zum Neuladen', async () => {
    const ask = browser({});
    await (await openWebLink([], saved, () => {})).close();
    await openWebLink([], saved, () => {});
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0]).toMatchObject({ acceptAllDevices: true });
    expect(canReconnect()).toBe(true);
    await forgetWebDevice();
    expect(canReconnect()).toBe(false);
    await openWebLink([], null, () => {});
    expect(ask.mock.calls[1][0]).toMatchObject({ acceptAllDevices: true });
  });
  it('erkennt das Gerät am Namen, wenn der Browser neue Kennungen vergibt', async () => {
    const ask = browser({ getDevices: async () => [device('neu')] });
    expect((await openWebLink([], saved, () => {})).id).toBe('neu');
    expect(ask).not.toHaveBeenCalled();
  });
  it('fragt bei mehreren gleichnamigen Geräten nach', async () => {
    const ask = browser({ getDevices: async () => [device('x'), device('y')] });
    await openWebLink([], saved, () => {});
    expect(ask).toHaveBeenCalledTimes(1);
  });
  it('wartet nicht ewig auf getDevices und schreibt das ins Protokoll', async () => {
    const ask = browser({ getDevices: () => new Promise(() => {}) });
    const log: string[] = [];
    await openWebLink([], saved, () => {}, (l) => log.push(l));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(log).toContain('getDevices: keine Antwort');
  });
  it('verbindet direkt, sobald der Browser den Dongle wieder sieht', async () => {
    const d = device('a1');
    let seen = false;
    const connect = d.gatt.connect;
    d.gatt.connect = async () => { if (!seen) throw new Error('unbekannt'); return connect(); };
    Object.assign(d, { watchAdvertisements: async () => { seen = true; d.dispatchEvent(new Event('advertisementreceived')); } });
    const ask = browser({ getDevices: async () => [d] });
    const log: string[] = [];
    await openWebLink([], saved, () => {}, (l) => log.push(l));
    expect(ask).not.toHaveBeenCalled();
    expect(log).toContain('Dongle gesehen');
  });
  it('öffnet sonst gleich die Auswahl', async () => {
    const d = device('a1');
    d.gatt.connect = async () => { throw new Error('kaputt'); };
    const ask = browser({ getDevices: async () => [d] });
    const log: string[] = [];
    await openWebLink([], saved, () => {}, (l) => log.push(l));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(log).toContain('Direkt verbinden: Error: kaputt');
  });
  it('bittet um ein weiteres Tippen, wenn der Browser die Auswahl verweigert', async () => {
    vi.useFakeTimers();
    const d = device('a1');
    d.gatt.connect = () => new Promise(() => {});
    Object.assign(d, { watchAdvertisements: () => new Promise(() => {}) });
    const ask = browser({ getDevices: async () => [d] });
    ask.mockRejectedValueOnce('kein Tippen');
    const result = expect(openWebLink([], saved, () => {})).rejects.toThrow(/noch einmal/);
    await vi.advanceTimersByTimeAsync(15_000);
    await result;
    vi.useRealTimers();
    await openWebLink([], saved, () => {});
    expect(ask).toHaveBeenCalledTimes(2);
  });
  it('übersteht kaputte und gesperrte Speicher', () => {
    vi.stubGlobal('localStorage', { getItem: () => '{kaputt', setItem: () => { throw new Error('voll'); } });
    expect(loadDevice()).toBeNull();
    expect(() => saveDevice(saved)).not.toThrow();
  });
});
