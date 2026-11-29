import type { Seat } from './types.js';

export const GENESIS_HASH: string = '0'.repeat(64);

/** Stable JSON of the fields the record chain covers, in a fixed key order. */
export function canonicalMessage(m: {
  authorSeat: Seat;
  kind: string;
  text: string;
  refId?: string | null;
  createdAtMillis: number;
}): string {
  if (!Number.isSafeInteger(m.createdAtMillis)) throw new RangeError(`createdAtMillis must be a safe integer: ${m.createdAtMillis}`);
  return JSON.stringify({
    authorSeat: m.authorSeat,
    kind: m.kind,
    text: m.text,
    refId: m.refId ?? null,
    createdAtMillis: m.createdAtMillis,
  });
}

/** Lowercase hex SHA-256 of `prevHash + "\n" + canonical` (UTF-8), via WebCrypto: Node 22+ and browsers. */
export async function chainHash(prevHash: string, canonical: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${prevHash}\n${canonical}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
