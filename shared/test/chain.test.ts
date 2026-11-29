import { describe, expect, test } from 'vitest';
import { GENESIS_HASH, canonicalMessage, chainHash, type Seat } from '../src/index.js';
import fixture from '../fixtures/chain.json' with { type: 'json' };
import { cases } from './cases.js';

type Message = { authorSeat: Seat; kind: string; text: string; refId?: string | null; createdAtMillis: number };
const chain = cases<{ prevHash: string; message: Message }, { canonical: string; hash: string }>(fixture);

describe('chain', () => {
  test('fixture has 3 linked vectors starting at genesis', () => {
    expect(chain).toHaveLength(3);
    expect(chain[0]?.input.prevHash).toBe(GENESIS_HASH);
    expect(chain[1]?.input.prevHash).toBe(chain[0]?.expected.hash);
    expect(chain[2]?.input.prevHash).toBe(chain[1]?.expected.hash);
  });

  test.each(chain)('$name', async ({ input, expected }) => {
    const canonical = canonicalMessage(input.message);
    expect(canonical).toBe(expected.canonical);
    expect(await chainHash(input.prevHash, canonical)).toBe(expected.hash);
  });

  test('chainHash(GENESIS_HASH, x) equals the frozen vector', async () => {
    const first = chain[0]!;
    expect(await chainHash(GENESIS_HASH, first.expected.canonical)).toBe(first.expected.hash);
  });

  test('GENESIS_HASH is 64 zeros', () => {
    expect(GENESIS_HASH).toBe('0'.repeat(64));
  });

  test('canonical key order does not depend on input order', () => {
    const a = canonicalMessage({ authorSeat: 'a', kind: 'text', text: 'hi', refId: 'r1', createdAtMillis: 1 });
    const b = canonicalMessage({ createdAtMillis: 1, refId: 'r1', text: 'hi', kind: 'text', authorSeat: 'a' });
    expect(a).toBe(b);
    expect(a).toBe('{"authorSeat":"a","kind":"text","text":"hi","refId":"r1","createdAtMillis":1}');
  });

  test('extra fields are not part of the canonical form', () => {
    const withExtra = { authorSeat: 'b' as const, kind: 'text', text: 'x', createdAtMillis: 2, assist: 'none' };
    expect(canonicalMessage(withExtra)).toBe('{"authorSeat":"b","kind":"text","text":"x","refId":null,"createdAtMillis":2}');
  });

  test('createdAtMillis must be a safe integer', () => {
    expect(() => canonicalMessage({ authorSeat: 'a', kind: 'text', text: 'x', createdAtMillis: 1.5 })).toThrow(RangeError);
  });
});
