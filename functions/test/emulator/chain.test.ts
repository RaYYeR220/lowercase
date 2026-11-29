import { describe, expect, test } from 'vitest';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { GENESIS_HASH, canonicalMessage, chainHash } from '@lowercase/shared';
import { chainMessageHandler } from '../../src/chain.js';
import { adminDb } from './helpers.js';

const db = adminDb();

async function family(extra: Record<string, unknown> = {}) {
  const ref = db.collection('families').doc();
  await ref.set({
    seats: { a: 'uid-a', b: 'uid-b' },
    memberUids: ['uid-a', 'uid-b'],
    names: { a: 'Maya', b: 'Dan' },
    demo: false,
    createdAt: FieldValue.serverTimestamp(),
    chainHead: { seq: 0, hash: GENESIS_HASH },
    ...extra,
  });
  return ref;
}

function message(text: string, extra: Record<string, unknown> = {}) {
  return {
    authorSeat: 'a',
    authorUid: 'uid-a',
    kind: 'text',
    text,
    createdAt: FieldValue.serverTimestamp(),
    assist: 'none',
    checkedBy: 'RULES',
    ...extra,
  };
}

describe('chainMessageHandler', () => {
  test('is a no-op when the message already has integrity', async () => {
    const fam = await family({ chainHead: { seq: 4, hash: 'f'.repeat(64) } });
    const preset = { seq: 99, hash: 'a'.repeat(64), prevHash: 'b'.repeat(64) };
    const ref = await fam.collection('messages').add(message('Seeded line', { integrity: preset }));

    await expect(chainMessageHandler(db, fam.id, ref.id)).resolves.toBe('skipped');
    expect((await ref.get()).get('integrity')).toEqual(preset);
    expect((await fam.get()).get('chainHead')).toEqual({ seq: 4, hash: 'f'.repeat(64) });
  });

  test('links consecutive messages from genesis', async () => {
    const fam = await family();
    let prev = GENESIS_HASH;
    for (let i = 1; i <= 3; i++) {
      const ref = await fam.collection('messages').add(message(`Line ${i}: pick up Leo Fri 6pm`, i === 2 ? { kind: 'swap', refId: 'pid-x' } : {}));
      await chainMessageHandler(db, fam.id, ref.id);
      const m = (await ref.get()).data()!;
      expect(m.integrity.seq).toBe(i);
      expect(m.integrity.prevHash).toBe(prev);
      const canonical = canonicalMessage({
        authorSeat: m.authorSeat,
        kind: m.kind,
        text: m.text,
        refId: m.refId ?? null,
        createdAtMillis: (m.createdAt as Timestamp).toMillis(),
      });
      expect(m.integrity.hash).toBe(await chainHash(prev, canonical));
      prev = m.integrity.hash;
    }
    expect((await fam.get()).get('chainHead')).toEqual({ seq: 3, hash: prev });
  });

  test('is idempotent when the trigger is delivered more than once', async () => {
    const fam = await family();
    const ref = await fam.collection('messages').add(message('Retry me'));
    const results = [await chainMessageHandler(db, fam.id, ref.id), await chainMessageHandler(db, fam.id, ref.id)];
    expect(results.filter((r) => r === 'chained').length).toBeLessThanOrEqual(1);
    expect(results[1]).toBe('skipped');
    expect((await ref.get()).get('integrity.seq')).toBe(1);
    expect((await fam.get()).get('chainHead.seq')).toBe(1);
  });

  test('skips a message whose family is gone', async () => {
    const fam = await family();
    const ref = await fam.collection('messages').add(message('Orphan'));
    await fam.delete();
    await expect(chainMessageHandler(db, fam.id, ref.id)).resolves.toBe('skipped');
  });

  test('skips a message that no longer exists', async () => {
    const fam = await family();
    await expect(chainMessageHandler(db, fam.id, 'missing-message')).resolves.toBe('skipped');
  });

  test('a message from the human holding the demo seat counts as seat activity', async () => {
    const old = Timestamp.fromMillis(Date.now() - 25 * 60_000);
    const fam = await family({ demo: true, seats: { a: 'uid-a', b: 'uid-judge' }, memberUids: ['uid-a', 'uid-judge'], seatHeldAt: old });
    const ref = await fam.collection('messages').add(message('Fine, Fri 6pm.', { authorSeat: 'b', authorUid: 'uid-judge' }));
    await chainMessageHandler(db, fam.id, ref.id);
    const heldAt = (await fam.get()).get('seatHeldAt') as Timestamp;
    expect(heldAt.toMillis()).toBeGreaterThan(Date.now() - 60_000);
  });

  test('a message from seat a does not refresh the demo seat', async () => {
    const old = Timestamp.fromMillis(Date.now() - 25 * 60_000);
    const fam = await family({ demo: true, seats: { a: 'uid-a', b: 'uid-judge' }, memberUids: ['uid-a', 'uid-judge'], seatHeldAt: old });
    const ref = await fam.collection('messages').add(message('Ok.'));
    await chainMessageHandler(db, fam.id, ref.id);
    expect(((await fam.get()).get('seatHeldAt') as Timestamp).toMillis()).toBe(old.toMillis());
  });
});
