import type { BleLink, Channel } from './ble';

// Nur der Teil von Web Bluetooth, den die App nutzt.
interface Characteristic extends EventTarget {
  uuid: string;
  properties: BleLink['services'][number]['characteristics'][number]['properties'];
  startNotifications(): Promise<Characteristic | undefined>;
  writeValue?(v: BufferSource): Promise<void>;
  writeValueWithResponse?(v: BufferSource): Promise<void>;
  writeValueWithoutResponse?(v: BufferSource): Promise<void>;
}
interface Service { uuid: string; getCharacteristics(): Promise<Characteristic[]> }
interface Server { connect(): Promise<Server>; disconnect(): void; getPrimaryServices(): Promise<Service[]> }
interface Device extends EventTarget { name?: string; gatt: Server }
interface Bluetooth {
  requestDevice(o: { acceptAllDevices: true; optionalServices: string[] }): Promise<Device>;
}

/**
 * Spricht direkt mit dem Browser statt über das Capacitor-Plugin. Das Plugin verwirft Daten still,
 * wenn der Browser Geräte-ID oder UUID anders schreibt als beim Abonnieren.
 */
export async function openWebLink(services: string[], onLost: () => void): Promise<BleLink> {
  const { bluetooth } = navigator as unknown as { bluetooth: Bluetooth };
  const device = await bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: services });
  device.addEventListener('gattserverdisconnected', onLost);
  const server = await device.gatt.connect();
  try {
    const chars = new Map<string, Characteristic>();
    const found: BleLink['services'] = [];
    for (const s of await server.getPrimaryServices()) {
      const list = await s.getCharacteristics();
      for (const c of list) chars.set(`${s.uuid}|${c.uuid}`, c);
      found.push({
        uuid: s.uuid,
        characteristics: list.map((c) => {
          const p = c.properties;
          return {
            uuid: c.uuid,
            descriptors: [],
            properties: {
              broadcast: p.broadcast, read: p.read, write: p.write, notify: p.notify, indicate: p.indicate,
              writeWithoutResponse: p.writeWithoutResponse, authenticatedSignedWrites: p.authenticatedSignedWrites,
            },
          };
        }),
      });
    }
    const get = (ch: Channel, uuid: string) => chars.get(`${ch.service}|${uuid}`)!;
    return {
      name: device.name ?? 'Dongle',
      services: found,
      async subscribe(ch, onValue) {
        const c = get(ch, ch.notify);
        // Manche Browser melden Daten nur am Objekt, das startNotifications zurückgibt.
        // Das erste Objekt, das liefert, zählt, sonst käme alles doppelt an.
        let source: Characteristic | null = null;
        const listen = (target: Characteristic) =>
          target.addEventListener('characteristicvaluechanged', (e) => {
            source ??= target;
            const value = (e.target as unknown as { value?: DataView } | null)?.value;
            if (source === target && value) onValue(value);
          });
        listen(c);
        const started = await c.startNotifications();
        if (started && started !== c) listen(started);
      },
      async write(ch, bytes) {
        const c = get(ch, ch.write);
        if (ch.noResponse && c.writeValueWithoutResponse) return c.writeValueWithoutResponse(bytes);
        if (!ch.noResponse && c.writeValueWithResponse) return c.writeValueWithResponse(bytes);
        if (!c.writeValue) throw new Error('Der Browser kann nicht an den Dongle senden.');
        return c.writeValue(bytes);
      },
      async close() {
        device.gatt.disconnect();
      },
    };
  } catch (e) {
    device.gatt.disconnect();
    throw e;
  }
}
