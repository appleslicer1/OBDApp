import { BleClient, type BleService } from '@capacitor-community/bluetooth-le';
import { Capacitor } from '@capacitor/core';
import { loadDevice, saveDevice, type SavedDevice } from './saved';
import type { Transport } from './transport';
import { openWebLink } from './webble';

const short = (id: string) => `0000${id}-0000-1000-8000-00805f9b34fb`;

/** Bekannte Layouts für Vgate-BLE-Adapter. Sie werden zuerst probiert. */
const PROFILES = [
  { service: short('18f0'), notify: short('2af0'), write: short('2af1') },
  {
    service: 'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
    notify: 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
    write: 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
  },
];
export const SERVICES = [
  ...PROFILES.map((p) => p.service), short('fff0'), short('ffe0'), '49535343-fe7d-4ae5-8fa9-9fafd205e455',
];

export interface Channel { service: string; notify: string; write: string; noResponse: boolean }

/** Ein verbundenes Gerät, unabhängig davon, ob iOS oder der Browser die Verbindung hält. */
export interface BleLink {
  id: string;
  name: string;
  services: Pick<BleService, 'uuid' | 'characteristics'>[];
  subscribe(ch: Channel, onValue: (v: DataView) => void): Promise<void>;
  write(ch: Channel, bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  close(): Promise<void>;
}

/** Alle Kombinationen aus Empfangskanal, Sendekanal und Schreibart, bekannte Layouts zuerst. */
export function listChannels(services: BleLink['services']): Channel[] {
  const all = services.flatMap((s) => {
    const notify = s.characteristics.filter((c) => c.properties.notify || c.properties.indicate);
    const write = s.characteristics.filter((c) => c.properties.write || c.properties.writeWithoutResponse);
    return notify.flatMap((n) =>
      write.flatMap((w) => {
        const base = { service: s.uuid, notify: n.uuid, write: w.uuid };
        return [
          ...(w.properties.write ? [{ ...base, noResponse: false }] : []),
          ...(w.properties.writeWithoutResponse ? [{ ...base, noResponse: true }] : []),
        ];
      }),
    );
  });
  const rank = (c: Channel) => {
    const i = PROFILES.findIndex(
      (p) =>
        c.service.toLowerCase() === p.service &&
        c.notify.toLowerCase() === p.notify &&
        c.write.toLowerCase() === p.write,
    );
    return i < 0 ? PROFILES.length : i;
  };
  return all.sort((a, b) => rank(a) - rank(b));
}

async function openNativeLink(saved: SavedDevice | null, onLost: () => void): Promise<BleLink> {
  await BleClient.initialize();
  await BleClient.setDisplayStrings({
    scanning: 'Suche Dongle …', cancel: 'Abbrechen',
    availableDevices: 'Gefundene Geräte', noDeviceFound: 'Kein Gerät gefunden',
  });
  const known = saved && (await BleClient.getDevices([saved.id]).catch(() => []))[0];
  const { deviceId, name = saved?.name } =
    known ?? (await BleClient.requestDevice({ optionalServices: SERVICES, displayMode: 'list' }));
  await BleClient.connect(deviceId, onLost);
  const close = () => BleClient.disconnect(deviceId).catch(() => undefined);
  try {
    return {
      id: deviceId,
      name: name ?? 'Dongle',
      services: await BleClient.getServices(deviceId),
      subscribe: (ch, onValue) => BleClient.startNotifications(deviceId, ch.service, ch.notify, onValue),
      write: (ch, bytes) => {
        const data = new DataView(bytes.buffer);
        return ch.noResponse
          ? BleClient.writeWithoutResponse(deviceId, ch.service, ch.write, data)
          : BleClient.write(deviceId, ch.service, ch.write, data);
      },
      close,
    };
  } catch (e) {
    await close();
    throw e;
  }
}

const openLink = (saved: SavedDevice | null, onLost: () => void, log: (line: string) => void) =>
  Capacitor.isNativePlatform() ? openNativeLink(saved, onLost) : openWebLink(SERVICES, saved, onLost, log);

const visible = (s: string) => JSON.stringify(s).slice(1, -1);
const id = (uuid: string) => uuid.toLowerCase().replace(/^0000(....)-0000-1000-8000-00805f9b34fb$/, '$1');

export class BleTransport implements Transport {
  label = 'Dongle';
  readonly log: string[] = [];
  private link: BleLink | null = null;
  private channel: Channel | null = null;
  private started = Date.now();
  private open_: typeof openLink;
  private probeMs: number;

  constructor(open: typeof openLink = openLink, probeMs = 1500) {
    this.open_ = open;
    this.probeMs = probeMs;
  }

  async open(onData: (text: string) => void, onLost: () => void): Promise<void> {
    const link = await this.open_(loadDevice(), () => {
      this.note('Verbindung getrennt');
      onLost();
    }, (line) => this.note(line));
    this.link = link;
    this.label = link.name;
    this.note(`Verbunden mit ${link.name}`);
    for (const s of link.services) {
      const chars = s.characteristics.map((c) => {
        const p = Object.entries(c.properties).filter(([, on]) => on).map(([k]) => k);
        return `${id(c.uuid)} (${p.join(', ')})`;
      });
      this.note(`Dienst ${id(s.uuid)}: ${chars.join('; ')}`);
    }
    try {
      this.channel = await this.probe(link, onData);
      // Erst jetzt steht fest, dass es wirklich ein OBD-Dongle ist.
      saveDevice({ id: link.id, name: link.name });
    } catch (e) {
      await this.close();
      throw e;
    }
  }

  /** Fragt jeden Kanal nach der Adapterkennung und nimmt den ersten, der antwortet. */
  private async probe(link: BleLink, onData: (text: string) => void): Promise<Channel> {
    const channels = listChannels(link.services);
    if (!channels.length) throw new Error('Dieses Gerät ist kein OBD-Dongle. Wähle „IOS-Vlink“.');

    const subscribed = new Map<string, boolean>();
    let current = '';
    let chosen = false;
    let heard = '';
    let wake = () => {};

    for (let round = 1; round <= 2; round++) {
      for (const ch of channels) {
        const key = `${ch.service}|${ch.notify}`;
        const title = `${id(ch.service)} ${id(ch.notify)}/${id(ch.write)} ${ch.noResponse ? 'ohne' : 'mit'} Bestätigung`;
        try {
          if (!subscribed.has(key)) {
            const decoder = new TextDecoder();
            await link.subscribe(ch, (v) => {
              const text = decoder.decode(v, { stream: true });
              this.note(`< ${visible(text)}`);
              if (key !== current) return;
              if (chosen) return onData(text);
              heard += text;
              if (heard.includes('>')) wake();
            });
            subscribed.set(key, true);
          }
          current = key;
          heard = '';
          this.note(`Prüfe ${title}`);
          const answered = new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(false), this.probeMs);
            wake = () => {
              clearTimeout(timer);
              resolve(true);
            };
          });
          await this.send(link, ch, 'ATI\r');
          if (await answered) {
            // Nachzügler früherer Versuche abwarten, damit sie nicht als Antwort zählen.
            await new Promise((r) => setTimeout(r, 200));
            chosen = true;
            return ch;
          }
          this.note('Keine Antwort');
        } catch (e) {
          this.note(`Fehler: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
    throw new Error('Der Dongle ist verbunden, antwortet aber auf keinem Kanal. Zieh ihn kurz ab, steck ihn wieder ein und versuch es erneut.');
  }

  async write(text: string): Promise<void> {
    if (!this.link || !this.channel) throw new Error('Nicht verbunden');
    await this.send(this.link, this.channel, text);
  }

  private async send(link: BleLink, ch: Channel, text: string): Promise<void> {
    this.note(`> ${visible(text)}`);
    const bytes = new TextEncoder().encode(text);
    // 20 Byte passen immer in ein BLE-Paket.
    for (let i = 0; i < bytes.length; i += 20) await link.write(ch, bytes.slice(i, i + 20));
  }

  private note(line: string): void {
    if (this.log.length < 400) this.log.push(`${((Date.now() - this.started) / 1000).toFixed(2)} ${line}`);
  }

  async close(): Promise<void> {
    await this.link?.close();
  }
}
