import type { Command, Fmt } from './catalog';

export type Values = Record<string, number | null>;

function rawValue(data: Uint8Array, bix: number, len: number): number | null {
  if (bix + len > data.length * 8) return null;
  let v = 0;
  for (let i = bix; i < bix + len; i++) v = v * 2 + ((data[i >> 3] >> (7 - (i & 7))) & 1);
  return v;
}

/** Liefert null, wenn die Antwort zu kurz ist oder der Wert außerhalb des gültigen Bereichs liegt. */
export function decodeSignal(data: Uint8Array, fmt: Fmt): number | null {
  let v = rawValue(data, fmt.bix ?? 0, fmt.len);
  if (v === null) return null;
  if (fmt.sign && v >= 2 ** (fmt.len - 1)) v -= 2 ** fmt.len;
  const out = (v * (fmt.mul ?? 1)) / (fmt.div ?? 1) + (fmt.add ?? 0);
  if (fmt.nullmax !== undefined && out >= fmt.nullmax) return null;
  if (out < (fmt.min ?? 0) || (fmt.max !== undefined && out > fmt.max)) return null;
  return out;
}

export function decodeCommand(cmd: Command, data: Uint8Array): Values {
  return Object.fromEntries(cmd.signals.map((s) => [s.id, decodeSignal(data, s.fmt)]));
}
