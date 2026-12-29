import { BleClient, type BleService } from '@capacitor-community/bluetooth-le';
import type { Transport } from './transport';

const short = (id: string) => `0000${id}-0000-1000-8000-00805f9b34fb`;

/** Bekannte Layouts für Vgate-BLE-Adapter. Passt keines, nehmen wir das erste brauchbare Paar. */
const PROFILES = [
  { service: short('18f0'), notify: short('2af0'), write: short('2af1') },
  {
    service: 'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
    notify: 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
    write: 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
  },
];
const OTHER_SERVICES = [short('fff0'), short('ffe0')];

export interface Channel { service: string; notify: string; write: string; noResponse: boolean }

export function pickChannel(services: BleService[]): Channel | null {
  const usable = services.flatMap((s) => {
    const notify = s.characteristics.filter((c) => c.properties.notify || c.properties.indicate);
    const write = s.characteristics.filter((c) => c.properties.write || c.properties.writeWithoutResponse);
    return notify.flatMap((n) =>
      write.map((w) => ({
        service: s.uuid, notify: n.uuid, write: w.uuid, noResponse: !w.properties.write,
      })),
    );
  });
  for (const p of PROFILES) {
    const hit = usable.find(
      (u) =>
        u.service.toLowerCase() === p.service &&
        u.notify.toLowerCase() === p.notify &&
        u.write.toLowerCase() === p.write,
    );
    if (hit) return hit;
  }
  return usable[0] ?? null;
}

export class BleTransport implements Transport {
  label = 'Dongle';
  private deviceId = '';
  private channel: Channel | null = null;

  async open(onData: (text: string) => void, onLost: () => void): Promise<void> {
    await BleClient.initialize();
    await BleClient.setDisplayStrings({
      scanning: 'Suche Dongle …', cancel: 'Abbrechen',
      availableDevices: 'Gefundene Geräte', noDeviceFound: 'Kein Gerät gefunden',
    });
    const device = await BleClient.requestDevice({
      optionalServices: [...PROFILES.map((p) => p.service), ...OTHER_SERVICES],
      displayMode: 'list',
    });
    this.deviceId = device.deviceId;
    this.label = device.name ?? 'Dongle';
    await BleClient.connect(device.deviceId, () => onLost());
    try {
      this.channel = pickChannel(await BleClient.getServices(device.deviceId));
      if (!this.channel) throw new Error('Dieses Gerät ist kein OBD-Dongle. Wähle „IOS-Vlink“.');
      const decoder = new TextDecoder();
      await BleClient.startNotifications(
        device.deviceId, this.channel.service, this.channel.notify,
        (v) => onData(decoder.decode(v)),
      );
    } catch (e) {
      await this.close();
      throw e;
    }
  }

  async write(text: string): Promise<void> {
    if (!this.channel) throw new Error('Nicht verbunden');
    const { service, write, noResponse } = this.channel;
    const bytes = new TextEncoder().encode(text);
    // 20 Byte passen immer in ein BLE-Paket.
    for (let i = 0; i < bytes.length; i += 20) {
      const part = new DataView(bytes.slice(i, i + 20).buffer);
      if (noResponse) await BleClient.writeWithoutResponse(this.deviceId, service, write, part);
      else await BleClient.write(this.deviceId, service, write, part);
    }
  }

  async close(): Promise<void> {
    if (this.deviceId) await BleClient.disconnect(this.deviceId).catch(() => undefined);
  }
}
