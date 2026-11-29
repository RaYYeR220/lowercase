import { describe, expect, test } from 'vitest';
import { FieldValue } from 'firebase-admin/firestore';
import { GENESIS_HASH } from '@lowercase/shared';
import { notifyCoParentHandler, pushToUser, type Push, type PushSender } from '../../src/notify.js';
import { deleteFamilyHandler } from '../../src/family.js';
import { adminDb } from './helpers.js';

const db = adminDb();

function fakeSender(invalid: string[] = []) {
  const calls: { tokens: string[]; push: Push }[] = [];
  const sender: PushSender = {
    async send(tokens, push) {
      calls.push({ tokens: [...tokens], push });
      return { invalidTokens: tokens.filter((t) => invalid.includes(t)) };
    },
  };
  return { sender, calls };
}

const uid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 10)}`;

async function family(seats: { a: string; b: string }, extra: Record<string, unknown> = {}) {
  const ref = db.collection('families').doc();
  await ref.set({
    seats,
    memberUids: Object.values(seats).filter((s) => s !== 'bot'),
    names: { a: 'Maya', b: 'Dan' },
    demo: seats.b === 'bot',
    createdAt: FieldValue.serverTimestamp(),
    chainHead: { seq: 0, hash: GENESIS_HASH },
    ...extra,
  });
  for (const u of Object.values(seats)) if (u !== 'bot') await db.doc(`users/${u}`).set({ fids: FieldValue.arrayUnion(ref.id) }, { merge: true });
  return ref;
}

describe('pushToUser', () => {
  test('sends to every token and prunes the ones FCM rejects', async () => {
    const u = uid('dan');
    await db.doc(`users/${u}`).set({ fids: [], fcmTokens: ['t1', 't2', 't3'] });
    const { sender, calls } = fakeSender(['t2']);
    const push = { title: 'Maya', body: 'New message', data: { type: 'message' } };
    await expect(pushToUser(db, sender, u, push)).resolves.toEqual({ sent: 3, pruned: 1 });
    expect(calls).toEqual([{ tokens: ['t1', 't2', 't3'], push }]);
    expect((await db.doc(`users/${u}`).get()).get('fcmTokens')).toEqual(['t1', 't3']);
  });

  test('does nothing for a user without tokens or without a profile', async () => {
    const u = uid('quiet');
    await db.doc(`users/${u}`).set({ fids: [] });
    const { sender, calls } = fakeSender();
    await expect(pushToUser(db, sender, u, { title: 't', body: 'b', data: {} })).resolves.toEqual({ sent: 0, pruned: 0 });
    await expect(pushToUser(db, sender, uid('ghost'), { title: 't', body: 'b', data: {} })).resolves.toEqual({ sent: 0, pruned: 0 });
    expect(calls).toHaveLength(0);
  });
});

describe('notifyCoParentHandler', () => {
  test('a message from Maya reaches Dan\'s devices with her name and no text', async () => {
    const maya = uid('maya');
    const dan = uid('dan');
    const fam = await family({ a: maya, b: dan });
    await db.doc(`users/${dan}`).set({ fcmTokens: ['dan-phone'] }, { merge: true });
    const { sender, calls } = fakeSender();
    await notifyCoParentHandler(db, sender, fam.id, 'mid-1', {
      authorSeat: 'a',
      authorUid: maya,
      kind: 'text',
      text: 'You owe me $51.60',
    });
    expect(calls).toEqual([
      { tokens: ['dan-phone'], push: { title: 'Maya', body: 'New message', data: { type: 'message', fid: fam.id, mid: 'mid-1' } } },
    ]);
  });

  test('a demo family with the bot in seat b sends nothing', async () => {
    const maya = uid('maya');
    const fam = await family({ a: maya, b: 'bot' });
    await db.doc(`users/${maya}`).set({ fcmTokens: ['maya-laptop'] }, { merge: true });
    const { sender, calls } = fakeSender();
    await notifyCoParentHandler(db, sender, fam.id, 'm1', { authorSeat: 'a', authorUid: maya, kind: 'text', text: 'hi' });
    await notifyCoParentHandler(db, sender, fam.id, 'm2', { authorSeat: 'b', authorUid: 'bot', kind: 'text', text: 'hi' });
    expect(calls).toHaveLength(0);
  });

  test('a missing family sends nothing', async () => {
    const { sender, calls } = fakeSender();
    await notifyCoParentHandler(db, sender, 'gone', 'm1', { authorSeat: 'a', authorUid: 'x', kind: 'text', text: 'hi' });
    expect(calls).toHaveLength(0);
  });
});

describe('deleteFamilyHandler push', () => {
  test('tells the other real parent the record was deleted', async () => {
    const maya = uid('maya');
    const dan = uid('dan');
    const fam = await family({ a: maya, b: dan });
    await db.doc(`users/${dan}`).set({ fcmTokens: ['dan-phone', 'dan-old'] }, { merge: true });
    await db.doc(`users/${maya}`).set({ fcmTokens: ['maya-laptop'] }, { merge: true });
    const { sender, calls } = fakeSender(['dan-old']);
    await expect(deleteFamilyHandler(db, sender, maya, { fid: fam.id })).resolves.toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.tokens).toEqual(['dan-phone', 'dan-old']);
    expect(calls[0]!.push.title).toBe('Family record deleted');
    expect(calls[0]!.push.data).toEqual({ type: 'family-deleted', fid: fam.id });
    expect((await db.doc(`users/${dan}`).get()).get('fcmTokens')).toEqual(['dan-phone']);
    expect((await fam.get()).exists).toBe(false);
  });

  test('sends nothing when the other seat is the bot', async () => {
    const maya = uid('maya');
    const fam = await family({ a: maya, b: 'bot' });
    await db.doc(`users/${maya}`).set({ fcmTokens: ['maya-laptop'] }, { merge: true });
    const { sender, calls } = fakeSender();
    await deleteFamilyHandler(db, sender, maya, { fid: fam.id });
    expect(calls).toHaveLength(0);
    expect((await fam.get()).exists).toBe(false);
  });
});
