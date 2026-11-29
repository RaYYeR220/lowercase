import { describe, expect, test } from 'vitest';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { GENESIS_HASH, canonicalMessage, chainHash, type Seat } from '@lowercase/shared';
import { adminDb, call, expectOk, signUp, signUpWithEmail, waitFor, type TestUser } from './helpers.js';

const db = adminDb();
const CODE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
const DAY = 86_400_000;

function familyInput(over: Record<string, unknown> = {}) {
  return {
    names: { a: 'Maya' },
    children: [
      { name: 'Ava', birthYear: 2017 },
      { name: 'Leo', birthYear: 2020 },
    ],
    split: { a: 60, b: 40 },
    custody: { pattern: '2-2-3', anchor: '2026-11-30', first: 'a', handoffTime: '18:00' },
    ...over,
  };
}

async function fids(uid: string): Promise<string[]> {
  return ((await db.doc(`users/${uid}`).get()).get('fids') as string[] | undefined) ?? [];
}

interface StoredMessage {
  authorSeat: Seat;
  authorUid: string;
  kind: string;
  text: string;
  refId?: string;
  createdAt: Timestamp;
  assist: string;
  checkedBy: string;
  integrity?: { seq: number; hash: string; prevHash: string };
}

async function demo(user: TestUser) {
  return expectOk(call<{ fid: string; seatCode: string }>('createDemoFamily', {}, user));
}

describe('auth', () => {
  // Runs first and in parallel: it also warms up one emulator worker per callable.
  test('every callable rejects unauthenticated calls', { timeout: 120_000 }, async () => {
    const names = ['createFamily', 'joinFamily', 'createDemoFamily', 'claimSeat', 'releaseSeat', 'deleteFamily'];
    const outcomes = await Promise.all(names.map((name) => call(name, {})));
    outcomes.forEach((o, i) => {
      expect(o.ok ? 'ok' : o.code, names[i]).toBe('unauthenticated');
    });
  });
});

describe('createFamily + joinFamily', () => {
  test('round trip: create, invite, join', async () => {
    const maya = await signUpWithEmail();
    const dan = await signUp();
    const before = Date.now();
    const { fid, inviteCode } = await expectOk(call<{ fid: string; inviteCode: string }>('createFamily', familyInput(), maya));
    expect(inviteCode).toMatch(CODE);

    const fam = (await db.doc(`families/${fid}`).get()).data()!;
    expect(fam).toMatchObject({
      seats: { a: maya.uid },
      memberUids: [maya.uid],
      names: { a: 'Maya' },
      children: familyInput().children,
      split: { a: 60, b: 40 },
      custody: familyInput().custody,
      demo: false,
      chainHead: { seq: 0, hash: GENESIS_HASH },
      inviteCode,
    });
    expect(fam.seats.b).toBeUndefined();
    expect(fam.createdAt).toBeInstanceOf(Timestamp);

    const invite = (await db.doc(`invites/${inviteCode}`).get()).data()!;
    expect(invite).toMatchObject({ fid, createdBy: maya.uid });
    const expiresIn = (invite.expiresAt as Timestamp).toMillis() - before;
    expect(expiresIn).toBeGreaterThan(7 * DAY - 60_000);
    expect(expiresIn).toBeLessThan(7 * DAY + 60_000);
    expect(await fids(maya.uid)).toContain(fid);

    const joined = await expectOk(call<{ fid: string }>('joinFamily', { code: inviteCode.toLowerCase(), name: 'Dan' }, dan));
    expect(joined).toEqual({ fid });

    const after = (await db.doc(`families/${fid}`).get()).data()!;
    expect(after.seats).toEqual({ a: maya.uid, b: dan.uid });
    expect(after.names).toEqual({ a: 'Maya', b: 'Dan' });
    expect(after.memberUids).toEqual([maya.uid, dan.uid]);
    expect(after.inviteCode).toBeUndefined();
    expect((await db.doc(`invites/${inviteCode}`).get()).exists).toBe(false);
    expect(await fids(dan.uid)).toContain(fid);
  });

  test.each([
    ['split does not sum to 100', familyInput({ split: { a: 60, b: 30 } })],
    ['anchor is not a Monday', familyInput({ custody: { pattern: '2-2-3', anchor: '2026-12-01', first: 'a', handoffTime: '18:00' } })],
    ['anchor is not a date', familyInput({ custody: { pattern: '2-2-3', anchor: '2026-02-30', first: 'a', handoffTime: '18:00' } })],
    ['unknown pattern', familyInput({ custody: { pattern: 'weekly', anchor: '2026-11-30', first: 'a', handoffTime: '18:00' } })],
    ['bad handoff time', familyInput({ custody: { pattern: 'eow', anchor: '2026-11-30', first: 'b', handoffTime: '25:00' } })],
    ['seven children', familyInput({ children: Array.from({ length: 7 }, (_, i) => ({ name: `Kid${i}`, birthYear: 2015 })) })],
    ['no children', familyInput({ children: [] })],
    ['child without a name', familyInput({ children: [{ name: ' ', birthYear: 2018 }] })],
    ['missing parent name', familyInput({ names: { a: '' } })],
  ])('createFamily rejects %s with invalid-argument', async (_, input) => {
    const user = await signUpWithEmail();
    const o = await call('createFamily', input, user);
    expect(o.ok).toBe(false);
    if (!o.ok) expect(o.code).toBe('invalid-argument');
  });

  test('joinFamily with an unknown code is not-found', async () => {
    const dan = await signUp();
    const o = await call('joinFamily', { code: 'ZZZZZZ', name: 'Dan' }, dan);
    expect(o.ok ? 'ok' : o.code).toBe('not-found');
  });

  test('joinFamily with an expired code is not-found', async () => {
    const maya = await signUpWithEmail();
    const dan = await signUp();
    const { inviteCode } = await expectOk(call<{ fid: string; inviteCode: string }>('createFamily', familyInput(), maya));
    await db.doc(`invites/${inviteCode}`).update({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    const o = await call('joinFamily', { code: inviteCode, name: 'Dan' }, dan);
    expect(o.ok ? 'ok' : o.code).toBe('not-found');
  });

  test('joinFamily by someone already in the family is already-exists', async () => {
    const maya = await signUpWithEmail();
    const { inviteCode } = await expectOk(call<{ fid: string; inviteCode: string }>('createFamily', familyInput(), maya));
    const o = await call('joinFamily', { code: inviteCode, name: 'Maya again' }, maya);
    expect(o.ok ? 'ok' : o.code).toBe('already-exists');
  });

  test('joinFamily when seat b is taken is failed-precondition', async () => {
    const maya = await signUpWithEmail();
    const late = await signUp();
    const { fid, inviteCode } = await expectOk(call<{ fid: string; inviteCode: string }>('createFamily', familyInput(), maya));
    await db.doc(`families/${fid}`).update({ 'seats.b': 'someone-else', memberUids: FieldValue.arrayUnion('someone-else') });
    const o = await call('joinFamily', { code: inviteCode, name: 'Late' }, late);
    expect(o.ok ? 'ok' : o.code).toBe('failed-precondition');
  });
});

describe('createDemoFamily', () => {
  test('seeds the Maya/Dan family with a verifiable integrity chain', async () => {
    const maya = await signUp();
    const before = Date.now();
    const { fid, seatCode } = await demo(maya);
    expect(seatCode).toMatch(CODE);

    const fam = (await db.doc(`families/${fid}`).get()).data()!;
    expect(fam).toMatchObject({
      seats: { a: maya.uid, b: 'bot' },
      memberUids: [maya.uid],
      names: { a: 'Maya', b: 'Dan' },
      children: [
        { name: 'Ava', birthYear: 2017 },
        { name: 'Leo', birthYear: 2020 },
      ],
      split: { a: 60, b: 40 },
      custody: { pattern: '2-2-3', first: 'a', handoffTime: '18:00' },
      demo: true,
      seatClaim: { code: seatCode },
    });
    const anchor = new Date(`${fam.custody.anchor}T00:00:00Z`);
    expect(anchor.getUTCDay()).toBe(1);
    expect(before - anchor.getTime()).toBeGreaterThanOrEqual(0);
    expect(before - anchor.getTime()).toBeLessThan(7 * DAY);
    const expiresIn = (fam.expiresAt as Timestamp).toMillis() - before;
    expect(expiresIn).toBeGreaterThan(DAY - 60_000);
    expect(expiresIn).toBeLessThan(DAY + 60_000);
    expect((fam.seatClaim.expiresAt as Timestamp).toMillis()).toBeGreaterThan(before + DAY - 60_000);
    expect(await fids(maya.uid)).toContain(fid);

    const snap = await db.collection(`families/${fid}/messages`).orderBy('createdAt').get();
    const msgs = snap.docs.map((d) => d.data() as StoredMessage);
    expect(msgs.length).toBeGreaterThanOrEqual(14);
    let prev = GENESIS_HASH;
    msgs.forEach((m, i) => {
      expect(m.assist).toBe('none');
      expect(m.checkedBy).toBe('NONE');
      expect(m.integrity?.seq).toBe(i + 1);
      expect(m.integrity?.prevHash).toBe(prev);
      prev = m.integrity!.hash;
    });
    for (const m of msgs) {
      const canonical = canonicalMessage({
        authorSeat: m.authorSeat,
        kind: m.kind,
        text: m.text,
        refId: m.refId ?? null,
        createdAtMillis: m.createdAt.toMillis(),
      });
      expect(m.integrity!.hash).toBe(await chainHash(m.integrity!.prevHash, canonical));
    }
    expect(fam.chainHead).toEqual({ seq: msgs.length, hash: prev });
    expect(msgs.at(-1)).toMatchObject({ authorSeat: 'b', authorUid: 'bot', kind: 'text' });

    const proposals = (await db.collection(`families/${fid}/proposals`).get()).docs;
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.data()).toMatchObject({ type: 'swap', proposedBy: 'b', status: 'proposed' });
    expect(msgs.find((m) => m.kind === 'swap')?.refId).toBe(proposals[0]!.id);

    const expenses = (await db.collection(`families/${fid}/expenses`).get()).docs;
    expect(expenses).toHaveLength(1);
    expect(expenses[0]!.data()).toMatchObject({ paidBy: 'b', amountCents: 8600, merchant: 'Soccer cleats', category: 'activities', status: 'requested' });
    expect(msgs.find((m) => m.kind === 'expense')?.refId).toBe(expenses[0]!.id);
  });

  // The emulator delivers Firestore events one at a time, and each seed queues 32 of them
  // (chainMessage + notifyCoParent per message) ahead of the client message.
  test('chainMessage continues the seeded chain for a client message (seq 17)', { timeout: 150_000 }, async () => {
    const maya = await signUp();
    const { fid } = await demo(maya);
    const head = (await db.doc(`families/${fid}`).get()).get('chainHead') as { seq: number; hash: string };
    expect(head.seq).toBe(16);

    const ref = await db.collection(`families/${fid}/messages`).add({
      authorSeat: 'a',
      authorUid: maya.uid,
      kind: 'text',
      text: 'Fri 6pm works. I will have Leo\'s cleats in his bag.',
      createdAt: FieldValue.serverTimestamp(),
      assist: 'accepted',
      checkedBy: 'ON_DEVICE',
    });
    const m = await waitFor(async () => {
      const d = (await ref.get()).data() as StoredMessage | undefined;
      return d?.integrity ? d : undefined;
    }, 120_000);
    expect(m.integrity!.seq).toBe(17);
    expect(m.integrity!.prevHash).toBe(head.hash);
    const canonical = canonicalMessage({ authorSeat: 'a', kind: 'text', text: m.text, refId: null, createdAtMillis: m.createdAt.toMillis() });
    expect(m.integrity!.hash).toBe(await chainHash(head.hash, canonical));
    expect((await db.doc(`families/${fid}`).get()).get('chainHead')).toEqual({ seq: 17, hash: m.integrity!.hash });
  });

  test('caps live demo families per user', async () => {
    const maya = await signUp();
    for (let i = 0; i < 3; i++) await demo(maya);
    const o = await call('createDemoFamily', {}, maya);
    expect(o.ok ? 'ok' : o.code).toBe('resource-exhausted');
  });
});

describe('claimSeat + releaseSeat', () => {
  test('wrong code is permission-denied', async () => {
    const judge = await signUp();
    const o = await call('claimSeat', { code: 'QQQQQQ' }, judge);
    expect(o.ok ? 'ok' : o.code).toBe('permission-denied');
  });

  test('expired code is permission-denied', async () => {
    const maya = await signUp();
    const judge = await signUp();
    const { fid, seatCode } = await demo(maya);
    await db.doc(`families/${fid}`).update({ 'seatClaim.expiresAt': Timestamp.fromMillis(Date.now() - 1000) });
    const o = await call('claimSeat', { code: seatCode }, judge);
    expect(o.ok ? 'ok' : o.code).toBe('permission-denied');
  });

  test('claim, second claimant blocked, release by holder only', async () => {
    const maya = await signUp();
    const judge = await signUp();
    const other = await signUp();
    const { fid, seatCode } = await demo(maya);

    const claimed = await expectOk(call('claimSeat', { code: seatCode.toLowerCase() }, judge));
    expect(claimed).toEqual({ fid, seat: 'b' });
    let fam = (await db.doc(`families/${fid}`).get()).data()!;
    expect(fam.seats).toEqual({ a: maya.uid, b: judge.uid });
    expect(fam.memberUids).toEqual([maya.uid, judge.uid]);
    expect(fam.seatHeldAt).toBeInstanceOf(Timestamp);
    expect(await fids(judge.uid)).toContain(fid);

    const second = await call('claimSeat', { code: seatCode }, other);
    expect(second.ok ? 'ok' : second.code).toBe('failed-precondition');

    const mayaClaim = await call('claimSeat', { code: seatCode }, maya);
    expect(mayaClaim.ok ? 'ok' : mayaClaim.code).toBe('failed-precondition');

    const notHolder = await call('releaseSeat', { fid }, other);
    expect(notHolder.ok ? 'ok' : notHolder.code).toBe('permission-denied');
    const notHolderMaya = await call('releaseSeat', { fid }, maya);
    expect(notHolderMaya.ok ? 'ok' : notHolderMaya.code).toBe('permission-denied');

    expect(await expectOk(call('releaseSeat', { fid }, judge))).toEqual({ ok: true });
    fam = (await db.doc(`families/${fid}`).get()).data()!;
    expect(fam.seats).toEqual({ a: maya.uid, b: 'bot' });
    expect(fam.memberUids).toEqual([maya.uid]);
    expect(fam.seatHeldAt).toBeUndefined();
    expect(await fids(judge.uid)).not.toContain(fid);

    const again = await expectOk(call('claimSeat', { code: seatCode }, other));
    expect(again).toEqual({ fid, seat: 'b' });
  });

  test('a real family has no claimable seat', async () => {
    const maya = await signUpWithEmail();
    const judge = await signUp();
    const { fid } = await expectOk(call<{ fid: string; inviteCode: string }>('createFamily', familyInput(), maya));
    await db.doc(`families/${fid}`).update({ seatClaim: { code: 'REALFM', expiresAt: Timestamp.fromMillis(Date.now() + DAY) } });
    const o = await call('claimSeat', { code: 'REALFM' }, judge);
    expect(o.ok ? 'ok' : o.code).toBe('permission-denied');
  });
});

describe('deleteFamily', () => {
  test('non-member is permission-denied and nothing is deleted', async () => {
    const maya = await signUp();
    const stranger = await signUp();
    const { fid } = await demo(maya);
    const o = await call('deleteFamily', { fid }, stranger);
    expect(o.ok ? 'ok' : o.code).toBe('permission-denied');
    expect((await db.doc(`families/${fid}`).get()).exists).toBe(true);
    expect((await db.collection(`families/${fid}/messages`).count().get()).data().count).toBe(16);
  });

  test('unknown family is not-found', async () => {
    const maya = await signUp();
    const o = await call('deleteFamily', { fid: 'does-not-exist' }, maya);
    expect(o.ok ? 'ok' : o.code).toBe('not-found');
  });

  test('a member erases the whole family and both parents lose the link', async () => {
    const maya = await signUpWithEmail();
    const dan = await signUp();
    const { fid, inviteCode } = await expectOk(call<{ fid: string; inviteCode: string }>('createFamily', familyInput(), maya));
    await expectOk(call('joinFamily', { code: inviteCode, name: 'Dan' }, dan));
    await db.collection(`families/${fid}/messages`).add({
      authorSeat: 'b',
      authorUid: dan.uid,
      kind: 'text',
      text: 'See you Fri 6pm.',
      createdAt: FieldValue.serverTimestamp(),
      assist: 'none',
      checkedBy: 'NONE',
    });
    await db.collection(`families/${fid}/expenses`).add({ paidBy: 'a', amountCents: 4320, status: 'requested' });

    expect(await expectOk(call('deleteFamily', { fid }, dan))).toEqual({ ok: true });
    expect((await db.doc(`families/${fid}`).get()).exists).toBe(false);
    expect((await db.collection(`families/${fid}/messages`).count().get()).data().count).toBe(0);
    expect((await db.collection(`families/${fid}/expenses`).count().get()).data().count).toBe(0);
    expect(await fids(maya.uid)).not.toContain(fid);
    expect(await fids(dan.uid)).not.toContain(fid);
  });

  test('deleting a family with a pending invite removes the invite', async () => {
    const maya = await signUpWithEmail();
    const { fid, inviteCode } = await expectOk(call<{ fid: string; inviteCode: string }>('createFamily', familyInput(), maya));
    await expectOk(call('deleteFamily', { fid }, maya));
    expect((await db.doc(`invites/${inviteCode}`).get()).exists).toBe(false);
  });
});
