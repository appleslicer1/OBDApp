import type { BleLink, Channel } from './ble';
import type { SavedDevice } from './saved';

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
interface Device extends EventTarget { id: string; name?: string; gatt: Server; forget?(): Promise<void> }
interface Bluetooth {
  requestDevice(o: { acceptAllDevices: true; optionalServices: string[] }): Promise<Device>;
  getDevices?(): Promise<Device[]>;
}

const CONNECT_MS = 12_000;
/** Bleibt bis zum Neuladen der Seite nutzbar, auch wenn der Browser getDevices nicht kennt. */
let lastDevice: Device | null = null;
/** Schlug die direkte Verbindung fehl, kommt beim nächsten Versuch die Auswahl. */
let useChooser = false;

const webBluetooth = () => (navigator as unknown as { bluetooth?: Bluetooth }).bluetooth;

/** Ob eine Verbindung ohne Auswahl möglich ist, soweit sich das vorher sagen lässt. */
export const canReconnect = () => !useChooser && (lastDevice !== null || typeof webBluetooth()?.getDevices === 'function');

export async function forgetWebDevice(): Promise<void> {
  const device = lastDevice;
  lastDevice = null;
  useChooser = false;
  await device?.forget?.().catch(() => undefined);
}

/** Geräte, die der Browser schon freigegeben hat. Antwortet er nicht, geht es nach einer Sekunde weiter. */
async function knownDevices(bluetooth: Bluetooth, log: (line: string) => void): Promise<Device[]> {
  if (typeof bluetooth.getDevices !== 'function') {
    log('Browser kennt getDevices nicht');
    return [];
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('keine Antwort')), 1000);
    });
    const list = [...((await Promise.race([bluetooth.getDevices(), late])) ?? [])];
    log(`getDevices: ${list.length} Geräte (${list.map((d) => d.name ?? 'ohne Namen').join(', ')})`);
    return list;
  } catch (e) {
    log(`getDevices: ${(e as Error).message}`);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ohne Auswahl, wenn der Browser das Gerät noch kennt. Die Auswahl zeigt immer alle Geräte, weil
 * Namensfilter nicht in jedem Browser funktionieren.
 */
async function findDevice(
  bluetooth: Bluetooth, services: string[], saved: SavedDevice | null, log: (line: string) => void,
): Promise<{ device: Device; chosen: boolean }> {
  log(saved ? `Gespeichert: ${saved.name}` : 'Kein Dongle gespeichert');
  if (saved && !useChooser) {
    if (lastDevice?.id === saved.id) return { device: lastDevice, chosen: false };
    const known = await knownDevices(bluetooth, log);
    // Manche Browser vergeben nach dem Neustart neue Kennungen, dann zählt der Name, wenn er eindeutig ist.
    const named = known.filter((d) => d.name === saved.name);
    const match = known.find((d) => d.id === saved.id) ?? (named.length === 1 ? named[0] : undefined);
    if (match) {
      log(match.id === saved.id ? 'Gerät an der Kennung erkannt' : 'Gerät am Namen erkannt');
      return { device: match, chosen: false };
    }
  }
  log('Auswahl öffnen');
  return { device: await bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: services }), chosen: true };
}

/** Der Browser wartet sonst unbegrenzt auf ein Gerät, das nicht in Reichweite ist. */
async function connect(device: Device): Promise<Server> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      device.gatt.disconnect();
      reject(new Error('Der Dongle ist nicht erreichbar. Steckt er im Auto, und ist keine andere OBD-App offen?'));
    }, CONNECT_MS);
  });
  try {
    return await Promise.race([device.gatt.connect(), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Spricht direkt mit dem Browser statt über das Capacitor-Plugin. Das Plugin verwirft Daten still,
 * wenn der Browser Geräte-ID oder UUID anders schreibt als beim Abonnieren.
 */
export async function openWebLink(
  services: string[], saved: SavedDevice | null, onLost: () => void, log: (line: string) => void = () => {},
): Promise<BleLink> {
  const bluetooth = webBluetooth();
  if (!bluetooth) throw new Error('Dieser Browser kann kein Bluetooth.');
  const { device, chosen } = await findDevice(bluetooth, services, saved, log);
  let server: Server;
  try {
    server = await connect(device);
  } catch (e) {
    log(`Verbinden: ${(e as Error).message}`);
    if (chosen) throw e;
    lastDevice = null;
    useChooser = true;
    throw new Error('Der gespeicherte Dongle ist nicht erreichbar. Tippe noch einmal auf Verbinden, dann kannst du ihn neu auswählen.');
  }
  lastDevice = device;
  useChooser = false;
  // Das Gerät wird wiederverwendet, darum müssen alte Zuhörer beim Trennen weg.
  const cleanup: (() => void)[] = [];
  const on = (target: EventTarget, type: string, fn: (e: Event) => void) => {
    target.addEventListener(type, fn);
    cleanup.push(() => target.removeEventListener(type, fn));
  };
  const release = () => cleanup.splice(0).forEach((f) => f());
  on(device, 'gattserverdisconnected', () => {
    release();
    onLost();
  });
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
      id: device.id,
      name: device.name ?? saved?.name ?? 'Dongle',
      services: found,
      async subscribe(ch, onValue) {
        const c = get(ch, ch.notify);
        // Manche Browser melden Daten nur am Objekt, das startNotifications zurückgibt.
        // Das erste Objekt, das liefert, zählt, sonst käme alles doppelt an.
        let source: Characteristic | null = null;
        const listen = (target: Characteristic) =>
          on(target, 'characteristicvaluechanged', (e) => {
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
        release();
        device.gatt.disconnect();
      },
    };
  } catch (e) {
    release();
    device.gatt.disconnect();
    throw e;
  }
}
