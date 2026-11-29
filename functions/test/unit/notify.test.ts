import { describe, expect, test } from 'vitest';
import { invalidTokensFrom, planNotification, type FamilyForPush, type MessageForPush } from '../../src/notify.js';

const realFamily: FamilyForPush = { seats: { a: 'uid-maya', b: 'uid-dan' }, names: { a: 'Maya', b: 'Dan' }, demo: false };
const demoFamily: FamilyForPush = { seats: { a: 'uid-maya', b: 'bot' }, names: { a: 'Maya', b: 'Dan' }, demo: true };
const msg = (over: Partial<MessageForPush> = {}): MessageForPush => ({
  authorSeat: 'a',
  authorUid: 'uid-maya',
  kind: 'text',
  text: 'Pick up Leo Fri 6pm, not 5.',
  ...over,
});

describe('planNotification', () => {
  test('sends to the other seat, titled with the author name, never with the text', () => {
    const plan = planNotification('fid-1', 'mid-1', realFamily, msg());
    expect(plan).toEqual({
      recipientUid: 'uid-dan',
      push: { title: 'Maya', body: 'New message', data: { type: 'message', fid: 'fid-1', mid: 'mid-1' } },
    });
    expect(JSON.stringify(plan)).not.toContain('Leo');
  });

  test('works in the other direction', () => {
    const plan = planNotification('f', 'm', realFamily, msg({ authorSeat: 'b', authorUid: 'uid-dan' }));
    expect(plan?.recipientUid).toBe('uid-maya');
    expect(plan?.push.title).toBe('Dan');
  });

  test('skips when the other seat is the bot', () => {
    expect(planNotification('f', 'm', demoFamily, msg())).toBeNull();
  });

  test('skips messages written as the demo bot', () => {
    expect(planNotification('f', 'm', demoFamily, msg({ authorSeat: 'b', authorUid: 'bot' }))).toBeNull();
  });

  test('notifies the human who took the bot seat in a demo family', () => {
    const claimed: FamilyForPush = { ...demoFamily, seats: { a: 'uid-maya', b: 'uid-judge' } };
    expect(planNotification('f', 'm', claimed, msg())?.recipientUid).toBe('uid-judge');
  });

  test('skips server-seeded messages (created with integrity already set)', () => {
    const seeded = msg({ authorSeat: 'b', authorUid: 'bot', integrity: { seq: 3, hash: 'h', prevHash: 'p' } });
    expect(planNotification('f', 'm', realFamily, { ...seeded, authorUid: 'uid-dan' })).toBeNull();
  });

  test('skips when the co-parent has not joined yet', () => {
    expect(planNotification('f', 'm', { seats: { a: 'uid-maya' }, names: { a: 'Maya' } }, msg())).toBeNull();
  });

  test('skips when both seats are the same person', () => {
    expect(planNotification('f', 'm', { ...realFamily, seats: { a: 'uid-maya', b: 'uid-maya' } }, msg())).toBeNull();
  });

  test('falls back to a neutral title when the author has no name', () => {
    const plan = planNotification('f', 'm', { seats: realFamily.seats }, msg());
    expect(plan?.push.title).toBe('Your co-parent');
  });
});

describe('invalidTokensFrom', () => {
  test('keeps only tokens FCM reports as unregistered or invalid', () => {
    const tokens = ['t1', 't2', 't3', 't4'];
    const responses = [
      { success: true },
      { success: false, error: { code: 'messaging/registration-token-not-registered' } },
      { success: false, error: { code: 'messaging/internal-error' } },
      { success: false, error: { code: 'messaging/invalid-registration-token' } },
    ];
    expect(invalidTokensFrom(tokens, responses)).toEqual(['t2', 't4']);
  });
});
