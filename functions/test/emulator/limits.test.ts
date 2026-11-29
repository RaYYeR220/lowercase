import { describe, expect, test } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { adminDb, call, expectOk, signUp, signUpWithEmail, type CallOutcome, type TestUser } from './helpers.js';

const db = adminDb();
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const today = () => new Date().toISOString().slice(0, 10);
const thisHour = () => new Date().toISOString().slice(0, 13);

function familyInput() {
  return {
    names: { a: 'Maya' },
    children: [{ name: 'Ava', birthYear: 2017 }],
    split: { a: 50, b: 50 },
    custody: { pattern: 'alt-week', anchor: '2026-11-30', first: 'a', handoffTime: '18:00' },
  };
}

const codeOf = (o: CallOutcome<unknown>) => (o.ok ? 'ok' : o.code);
const userDoc = async (uid: string) => (await db.doc(`users/${uid}`).get()).data() ?? {};

async function liveDemos(uid: string): Promise<number> {
  const mine = await db.collection('families').where('seats.a', '==', uid).where('demo', '==', true).get();
  return mine.size;
}

describe('createDemoFamily limits', () => {
  test('6 parallel calls from one uid: at most 3 succeed, the rest are resource-exhausted', { timeout: 120_000 }, async () => {
    const maya = await signUp();
    const outcomes = await Promise.all(Array.from({ length: 6 }, () => call('createDemoFamily', {}, maya)));
    const codes = outcomes.map(codeOf);
    const ok = codes.filter((c) => c === 'ok').length;
    expect(ok).toBeGreaterThanOrEqual(1);
    expect(ok).toBeLessThanOrEqual(3);
    expect(codes.filter((c) => c !== 'ok').every((c) => c === 'resource-exhausted'), codes.join(',')).toBe(true);
    expect(await liveDemos(maya.uid)).toBe(ok);
    expect((await userDoc(maya.uid)).demoCreates).toEqual({ day: today(), count: ok });
  });

  test('5 demo families per uid per UTC day, even after earlier ones expired', async () => {
    const maya = await signUp();
    await db.doc(`users/${maya.uid}`).set({ demoCreates: { day: today(), count: 5 } });
    const o = await call('createDemoFamily', {}, maya);
    expect(codeOf(o)).toBe('resource-exhausted');
    expect(await liveDemos(maya.uid)).toBe(0);
  });

  test("yesterday's count does not carry over", async () => {
    const maya = await signUp();
    await db.doc(`users/${maya.uid}`).set({ demoCreates: { day: '2026-01-01', count: 5 } });
    await expectOk(call('createDemoFamily', {}, maya));
    expect((await userDoc(maya.uid)).demoCreates).toEqual({ day: today(), count: 1 });
  });
});

describe('createFamily limits', () => {
  test('a guest (anonymous) session is permission-denied', async () => {
    const guest = await signUp();
    const o = await call('createFamily', familyInput(), guest);
    expect(o.ok).toBe(false);
    if (!o.ok) {
      expect(o.code).toBe('permission-denied');
      expect(o.message).toMatch(/sign in/i);
    }
    expect((await db.collection('families').where('seats.a', '==', guest.uid).get()).size).toBe(0);
  });

  test('3 families per uid, counted in a transaction (5 parallel calls)', { timeout: 60_000 }, async () => {
    const maya = await signUpWithEmail();
    const outcomes = await Promise.all(Array.from({ length: 5 }, () => call('createFamily', familyInput(), maya)));
    const codes = outcomes.map(codeOf);
    const ok = codes.filter((c) => c === 'ok').length;
    expect(ok).toBeGreaterThanOrEqual(1);
    expect(ok).toBeLessThanOrEqual(3);
    expect(codes.filter((c) => c !== 'ok').every((c) => c === 'resource-exhausted'), codes.join(',')).toBe(true);
    expect((await userDoc(maya.uid)).familiesCreated).toBe(ok);
    expect((await db.collection('families').where('seats.a', '==', maya.uid).get()).size).toBe(ok);

    for (let i = ok; i < 3; i++) await expectOk(call('createFamily', familyInput(), maya));
    expect(codeOf(await call('createFamily', familyInput(), maya))).toBe('resource-exhausted');
    expect((await userDoc(maya.uid)).familiesCreated).toBe(3);
  });
});

async function inviteFrom(): Promise<{ fid: string; inviteCode: string }> {
  const maya = await signUpWithEmail();
  return expectOk(call<{ fid: string; inviteCode: string }>('createFamily', familyInput(), maya));
}

/** A demo family with a claimable seat, written directly: no seeded thread, so no trigger backlog. */
async function seatCodeFrom(): Promise<{ fid: string; seatCode: string }> {
  const maya = `maya-${Math.random().toString(36).slice(2, 10)}`;
  const seatCode = Array.from({ length: 6 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');
  const expiresAt = Timestamp.fromMillis(Date.now() + 86_400_000);
  const ref = await db.collection('families').add({
    seats: { a: maya, b: 'bot' },
    memberUids: [maya],
    names: { a: 'Maya', b: 'Dan' },
    demo: true,
    expiresAt,
    seatClaim: { code: seatCode, expiresAt },
  });
  return { fid: ref.id, seatCode };
}

async function withFails(user: TestUser, hour: string, count: number) {
  await db.doc(`users/${user.uid}`).set({ codeFails: { hour, count } }, { merge: true });
}

describe('joinFamily wrong-code throttle', () => {
  test('after 10 wrong codes in an hour even the right code is resource-exhausted', async () => {
    const { inviteCode } = await inviteFrom();
    const dan = await signUp();
    await withFails(dan, thisHour(), 9);
    expect(codeOf(await call('joinFamily', { code: 'ZZZZZZ', name: 'Dan' }, dan))).toBe('not-found');
    expect((await userDoc(dan.uid)).codeFails).toEqual({ hour: thisHour(), count: 10 });
    expect(codeOf(await call('joinFamily', { code: inviteCode, name: 'Dan' }, dan))).toBe('resource-exhausted');
    expect((await userDoc(dan.uid)).codeFails).toEqual({ hour: thisHour(), count: 10 });
  });

  test('unknown and malformed codes both count; a bad name does not', async () => {
    const dan = await signUp();
    expect(codeOf(await call('joinFamily', { code: 'ZZZZZZ', name: 'Dan' }, dan))).toBe('not-found');
    expect(codeOf(await call('joinFamily', { code: 'nope', name: 'Dan' }, dan))).toBe('not-found');
    expect(codeOf(await call('joinFamily', { code: 'ZZZZZZ', name: '' }, dan))).toBe('invalid-argument');
    expect((await userDoc(dan.uid)).codeFails).toEqual({ hour: thisHour(), count: 2 });
  });

  test('a successful join does not count, and an older hour starts over', async () => {
    const { fid, inviteCode } = await inviteFrom();
    const dan = await signUp();
    await withFails(dan, thisHour(), 9);
    expect(await expectOk(call('joinFamily', { code: inviteCode, name: 'Dan' }, dan))).toEqual({ fid });
    expect((await userDoc(dan.uid)).codeFails).toEqual({ hour: thisHour(), count: 9 });

    const eve = await signUp();
    await withFails(eve, '2026-01-01T00', 10);
    expect(codeOf(await call('joinFamily', { code: 'ZZZZZZ', name: 'Eve' }, eve))).toBe('not-found');
    expect((await userDoc(eve.uid)).codeFails).toEqual({ hour: thisHour(), count: 1 });
  });

  test('a right code that fails for another reason does not count', async () => {
    const maya = await signUpWithEmail();
    const { inviteCode } = await expectOk(call<{ fid: string; inviteCode: string }>('createFamily', familyInput(), maya));
    expect(codeOf(await call('joinFamily', { code: inviteCode, name: 'Maya again' }, maya))).toBe('already-exists');
    expect(((await userDoc(maya.uid)).codeFails as { count?: number } | undefined)?.count ?? 0).toBe(0);
  });
});

describe('claimSeat wrong-code throttle', () => {
  test('after 10 wrong seat codes in an hour even the right code is resource-exhausted', async () => {
    const { seatCode } = await seatCodeFrom();
    const judge = await signUp();
    await withFails(judge, thisHour(), 9);
    expect(codeOf(await call('claimSeat', { code: 'QQQQQQ' }, judge))).toBe('permission-denied');
    expect(codeOf(await call('claimSeat', { code: seatCode }, judge))).toBe('resource-exhausted');
    expect((await userDoc(judge.uid)).codeFails).toEqual({ hour: thisHour(), count: 10 });
  });

  test('a successful claim does not count', async () => {
    const { fid, seatCode } = await seatCodeFrom();
    const judge = await signUp();
    await withFails(judge, thisHour(), 9);
    expect(await expectOk(call('claimSeat', { code: seatCode }, judge))).toEqual({ fid, seat: 'b' });
    expect((await userDoc(judge.uid)).codeFails).toEqual({ hour: thisHour(), count: 9 });
  });

  test('parallel guesses cannot get past the budget', { timeout: 60_000 }, async () => {
    const judge = await signUp();
    const outcomes = await Promise.all(Array.from({ length: 14 }, () => call('claimSeat', { code: 'QQQQQQ' }, judge)));
    const codes = outcomes.map(codeOf);
    expect(codes.filter((c) => c === 'permission-denied').length, codes.join(',')).toBeLessThanOrEqual(10);
    expect(codes.every((c) => c === 'permission-denied' || c === 'resource-exhausted'), codes.join(',')).toBe(true);
    const count = ((await userDoc(judge.uid)).codeFails as { count: number }).count;
    expect(count).toBeLessThanOrEqual(10);
    expect(count).toBe(codes.filter((c) => c === 'permission-denied').length);
  });
});
