export type UdsResult =
  | { kind: 'data'; data: Uint8Array }
  | { kind: 'rejected'; code: number }
  | { kind: 'none' }
  | { kind: 'broken'; reason: string };

const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16));

/**
 * Setzt CAN-Zeilen (Header an, Leerzeichen aus) zu einer UDS-Antwort zusammen.
 * BMW nutzt erweiterte Adressierung: 607 F1 <PCI> <Daten…>, F1 ist die Testeradresse.
 */
export const parseReadResponse = (lines: string[], ecu: string, did: string) => parseResponse(lines, ecu, `62${did}`);

/** positive ist der Anfang einer gültigen Antwort, etwa 62E5CE. Zurück kommt, was danach steht. */
export function parseResponse(lines: string[], ecu: string, positive: string): UdsResult {
  const prefix = `6${ecu}F1`;
  const frames = lines
    .map((l) => l.replace(/\s/g, '').toUpperCase())
    .filter((l) => l.startsWith(prefix) && /^[0-9A-F]+$/.test(l) && l.length % 2 === 1)
    .map((l) => hex(l.slice(prefix.length)));

  const messages: Uint8Array[] = [];
  let open: { total: number; bytes: number[]; next: number } | null = null;
  let broken = '';

  for (const f of frames) {
    if (f.length === 0) continue;
    const type = f[0] >> 4;
    if (type === 0) {
      const len = f[0] & 15;
      if (len === 0 || f.length < len + 1) broken = 'Einzelrahmen zu kurz';
      else messages.push(f.slice(1, 1 + len));
    } else if (type === 1 && f.length >= 2) {
      open = { total: ((f[0] & 15) << 8) | f[1], bytes: [...f.slice(2)], next: 1 };
    } else if (type === 2 && open) {
      if ((f[0] & 15) !== open.next) {
        broken = 'Folgerahmen fehlt';
        open = null;
        continue;
      }
      open.next = (open.next + 1) & 15;
      open.bytes.push(...f.slice(1));
    }
    if (open && open.bytes.length >= open.total) {
      messages.push(Uint8Array.from(open.bytes.slice(0, open.total)));
      open = null;
    }
  }

  const want = hex(positive);
  const service = want[0] - 0x40;
  let rejected: number | null = null;
  let latest: Uint8Array | null = null;
  for (const m of messages) {
    if (want.every((b, i) => m[i] === b)) latest = m.slice(want.length);
    // 0x78 heißt „Antwort folgt“ und ist keine Absage.
    if (m[0] === 0x7f && m[1] === service && m[2] !== 0x78) rejected = m[2];
  }
  // Stehen mehrere Antworten im Puffer, zählt die neueste.
  if (latest) return { kind: 'data', data: latest };
  if (rejected !== null) return { kind: 'rejected', code: rejected };
  if (open) return { kind: 'broken', reason: 'Antwort unvollständig' };
  if (broken) return { kind: 'broken', reason: broken };
  return { kind: 'none' };
}
