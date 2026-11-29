import { describe, expect, test } from 'vitest';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { GENESIS_HASH } from '@lowercase/shared';
import { RETENTION_CUTOFF, cleanupExpiredHandler } from '../../src/cleanup.js';
import { adminDb } from './helpers.js';

const db = adminDb();
const MIN = 60_000;
const uid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 10)}`;

async function family(fields: Record<string, unknown>) {
  const ref = db.collection('families').doc();
  await ref.set({
    names: { a: 'Maya', b: 'Dan' },
    createdAt: FieldValue.serverTimestamp(),
    chainHead: { seq: 1, hash: 'c'.repeat(64) },
    ...fields,
  });
  await ref.collection('messages').add({
    authorSeat: 'a',
    authorUid: 'x',
    kind: 'text',
    text: 'seed',
    createdAt: Timestamp.now(),
    assist: 'none',
    checkedBy: 'NONE',
    integrity: { seq: 1, hash: 'c'.repeat(64), prevHash: GENESIS_HASH },
  });
  for (const u of (fields.memberUids as string[] | undefined) ?? []) {
    await db.doc(`users/${u}`).set({ fids: FieldValue.arrayUnion(ref.id) }, { merge: true });
  }
  return ref;
}

const fidsOf = async (u: string) => ((await db.doc(`users/${u}`).get()).get('fids') as string[] | undefined) ?? [];

describe('cleanupExpiredHandler', () => {
  test('expired demos go, idle demo seats return to the bot, everything else stays', async () => {
    const now = new Date();
    const at = (deltaMs: number) => Timestamp.fromMillis(now.getTime() + deltaMs);
    const [m1, m2, m3, m4, j1, j2, r1, r2] = ['m1', 'm2', 'm3', 'm4', 'j1', 'j2', 'r1', 'r2'].map(uid) as [string, string, string, string, string, string, string, string];

    const expired = await family({ demo: true, seats: { a: m1, b: 'bot' }, memberUids: [m1], expiresAt: at(-MIN) });
    const live = await family({ demo: true, seats: { a: m2, b: 'bot' }, memberUids: [m2], expiresAt: at(60 * MIN) });
    const idle = await family({
      demo: true,
      seats: { a: m3, b: j1 },
      memberUids: [m3, j1],
      expiresAt: at(60 * MIN),
      seatHeldAt: at(-31 * MIN),
    });
    const active = await family({
      demo: true,
      seats: { a: m4, b: j2 },
      memberUids: [m4, j2],
      expiresAt: at(60 * MIN),
      seatHeldAt: at(-5 * MIN),
    });
    const real = await family({ demo: false, seats: { a: r1, b: r2 }, memberUids: [r1, r2] });
    const staleInvite = db.doc(`invites/${uid('OLD').toUpperCase()}`);
    const freshInvite = db.doc(`invites/${uid('NEW').toUpperCase()}`);
    await staleInvite.set({ fid: real.id, createdBy: r1, expiresAt: at(-MIN) });
    await freshInvite.set({ fid: real.id, createdBy: r1, expiresAt: at(7 * 24 * 60 * MIN) });

    const summary = await cleanupExpiredHandler(db, now);
    expect(summary.purged).toBe(false);
    expect(summary.demosDeleted).toBeGreaterThanOrEqual(1);
    expect(summary.seatsReleased).toBeGreaterThanOrEqual(1);

    expect((await expired.get()).exists).toBe(false);
    expect((await expired.collection('messages').count().get()).data().count).toBe(0);
    expect(await fidsOf(m1)).not.toContain(expired.id);

    expect((await live.get()).exists).toBe(true);
    expect((await real.get()).exists).toBe(true);
    expect((await real.collection('messages').count().get()).data().count).toBe(1);

    const idleAfter = (await idle.get()).data()!;
    expect(idleAfter.seats).toEqual({ a: m3, b: 'bot' });
    expect(idleAfter.memberUids).toEqual([m3]);
    expect(idleAfter.seatHeldAt).toBeUndefined();
    expect(await fidsOf(j1)).not.toContain(idle.id);
    expect(await fidsOf(m3)).toContain(idle.id);

    const activeAfter = (await active.get()).data()!;
    expect(activeAfter.seats).toEqual({ a: m4, b: j2 });
    expect(activeAfter.memberUids).toEqual([m4, j2]);

    expect((await staleInvite.get()).exists).toBe(false);
    expect((await freshInvite.get()).exists).toBe(true);
  });

  test('retention cutoff is 2027-01-31T00:00:00Z', () => {
    expect(RETENTION_CUTOFF.toISOString()).toBe('2027-01-31T00:00:00.000Z');
  });

  test('one second before the cutoff, real families survive', async () => {
    const r = uid('r');
    const real = await family({ demo: false, seats: { a: r }, memberUids: [r] });
    const summary = await cleanupExpiredHandler(db, new Date(RETENTION_CUTOFF.getTime() - 1000));
    expect(summary.purged).toBe(false);
    expect((await real.get()).exists).toBe(true);
  });

  test('from the cutoff on, every family, invite and profile is erased', async () => {
    const r = uid('r');
    const real = await family({ demo: false, seats: { a: r }, memberUids: [r] });
    await db.doc(`invites/${uid('INV').toUpperCase()}`).set({ fid: real.id, createdBy: r, expiresAt: Timestamp.fromMillis(Date.now() + 1e9) });
    await db.doc(`users/${r}`).set({ fcmTokens: ['tok'] }, { merge: true });

    const summary = await cleanupExpiredHandler(db, RETENTION_CUTOFF);
    expect(summary.purged).toBe(true);
    expect((await real.get()).exists).toBe(false);
    expect((await db.collection('families').count().get()).data().count).toBe(0);
    expect((await db.collectionGroup('messages').count().get()).data().count).toBe(0);
    expect((await db.collection('invites').count().get()).data().count).toBe(0);
    expect((await db.collection('users').count().get()).data().count).toBe(0);
  });
});
