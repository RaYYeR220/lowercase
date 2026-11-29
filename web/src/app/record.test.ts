import { describe, expect, test } from 'vitest';
import { canonicalMessage, chainHash, GENESIS_HASH } from '@lowercase/shared';
import { verifyChain } from './record';
import type { Message } from '../data/types';

const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) }) as unknown as Message['createdAt'];

async function chained(texts: string[]): Promise<Message[]> {
  let prev = GENESIS_HASH;
  const out: Message[] = [];
  for (let i = 0; i < texts.length; i++) {
    const base = { authorSeat: (i % 2 ? 'b' : 'a') as 'a' | 'b', kind: 'text' as const, text: texts[i], refId: null, createdAtMillis: 1_764_000_000_000 + i * 60_000 };
    const hash = await chainHash(prev, canonicalMessage(base));
    out.push({
      id: `m${i}`,
      authorSeat: base.authorSeat,
      authorUid: 'u',
      kind: 'text',
      text: base.text,
      refId: null,
      createdAt: ts(base.createdAtMillis),
      assist: 'none',
      checkedBy: 'NONE',
      integrity: { seq: i + 1, hash, prevHash: prev },
    });
    prev = hash;
  }
  return out;
}

describe('verifyChain', () => {
  test('an untouched thread verifies', async () => {
    const msgs = await chained(['Fri 6pm works.', 'Ok.', 'Cleats were $86.']);
    expect(await verifyChain(msgs)).toMatchObject({ ok: true, checked: 3, brokenAt: null, pending: 0 });
  });

  test('an edited message breaks the chain at that message', async () => {
    const msgs = await chained(['Fri 6pm works.', 'Ok.', 'Cleats were $86.']);
    msgs[1] = { ...msgs[1], text: 'Ok!' };
    expect(await verifyChain(msgs)).toMatchObject({ ok: false, brokenAt: 2 });
  });

  test('a removed message is detected', async () => {
    const msgs = await chained(['one', 'two', 'three']);
    expect(await verifyChain([msgs[0], msgs[2]])).toMatchObject({ ok: false, brokenAt: 3 });
  });

  test('messages not yet stamped are counted as pending', async () => {
    const msgs = await chained(['one']);
    const fresh: Message = { ...msgs[0], id: 'x', integrity: undefined };
    expect(await verifyChain([...msgs, fresh])).toMatchObject({ ok: true, pending: 1 });
  });
});
