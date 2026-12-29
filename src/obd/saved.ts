export interface SavedDevice { id: string; name: string }

const KEY = 'dongle';

export function loadDevice(): SavedDevice | null {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? 'null') as SavedDevice | null;
    return typeof d?.id === 'string' && typeof d.name === 'string' ? d : null;
  } catch {
    return null;
  }
}

export function saveDevice(d: SavedDevice): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    // Speicher gesperrt: Dann fragt die App beim nächsten Mal wieder.
  }
}

export function clearDevice(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Speicher gesperrt: Dann ist auch nichts gespeichert.
  }
}
