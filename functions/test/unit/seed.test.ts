import { describe, expect, test } from 'vitest';
import { detectThreat, extractFacts, ownerOn, ruleTone, splitExpense } from '@lowercase/shared';
import { buildDemoSeed, DEMO_SPLIT, mondayOfWeek } from '../../src/seed/demo-thread.js';

const DAY = 86_400_000;
const ids = { mayaUid: 'maya-uid', proposalId: 'pid-1', expenseId: 'xid-1' };
const NOW = new Date('2026-11-29T12:00:00Z'); // a Sunday

/** One "now" per hour-ish across two weeks, so weekday and time-of-day edge cases are covered. */
const nows = Array.from({ length: 14 * 6 }, (_, i) => new Date(Date.UTC(2026, 10, 23, 0, 7) + i * 4 * 3_600_000 + i * 60_000));

describe('mondayOfWeek', () => {
  test.each([
    ['2026-11-29T12:00:00Z', '2026-11-23'],
    ['2026-11-30T00:00:00Z', '2026-11-30'],
    ['2026-12-02T23:59:59Z', '2026-11-30'],
    ['2026-12-06T23:59:59Z', '2026-11-30'],
    ['2027-01-01T08:00:00Z', '2026-12-28'],
  ])('%s -> %s', (now, monday) => {
    expect(mondayOfWeek(new Date(now))).toBe(monday);
  });
});

describe('demo thread', () => {
  const seed = buildDemoSeed(NOW, ids);
  const { messages } = seed;

  test('family custody is 2-2-3 anchored on this Monday, Maya first, 18:00 handoff', () => {
    expect(seed.custody).toEqual({ pattern: '2-2-3', anchor: '2026-11-23', first: 'a', handoffTime: '18:00' });
  });

  test('16 messages between Maya (seat a) and the Dan bot (seat b)', () => {
    expect(messages).toHaveLength(16);
    for (const m of messages) {
      expect(m.authorUid).toBe(m.authorSeat === 'a' ? ids.mayaUid : 'bot');
      expect(m.text.trim().length).toBeGreaterThan(10);
    }
    expect(messages.filter((m) => m.authorSeat === 'a').length).toBeGreaterThanOrEqual(6);
    expect(messages.filter((m) => m.authorSeat === 'b').length).toBeGreaterThanOrEqual(6);
  });

  test('alternates realistically: never more than two in a row from one parent', () => {
    let run = 1;
    for (let i = 1; i < messages.length; i++) {
      run = messages[i]!.authorSeat === messages[i - 1]!.authorSeat ? run + 1 : 1;
      expect(run).toBeLessThanOrEqual(2);
    }
  });

  test.each(nows.map((n) => [n.toISOString(), n] as const))('timestamps for now=%s are ordered and inside the last 14 days', (_, now) => {
    const ms = buildDemoSeed(now, ids).messages.map((m) => m.createdAtMillis);
    for (let i = 1; i < ms.length; i++) expect(ms[i]!).toBeGreaterThan(ms[i - 1]!);
    expect(ms[0]!).toBeGreaterThanOrEqual(now.getTime() - 14 * DAY);
    expect(ms.at(-1)!).toBeLessThan(now.getTime());
    expect(ms.at(-1)!).toBeGreaterThan(now.getTime() - 3_600_000);
    for (const t of ms) expect(Number.isSafeInteger(t)).toBe(true);
  });

  test('no seed message is a threat', () => {
    for (const m of messages) expect(detectThreat(m.text).threat, m.text).toBe(false);
  });

  test('exactly one Dan message says "you ALWAYS"', () => {
    const hits = messages.filter((m) => /\byou ALWAYS\b/i.test(m.text) && m.text.includes('ALWAYS'));
    expect(hits).toHaveLength(1);
    expect(hits[0]!.authorSeat).toBe('b');
  });

  test('the last message is a hostile, non-threatening Dan text with a time change and an amount', () => {
    const last = messages.at(-1)!;
    expect(last.authorSeat).toBe('b');
    expect(last.kind).toBe('text');
    expect(ruleTone(last.text).level).toBe('hostile');
    expect(detectThreat(last.text).threat).toBe(false);
    const kinds = extractFacts(last.text, { kidNames: ['Ava', 'Leo'] }).map((f) => f.kind);
    expect(kinds).toContain('time');
    expect(kinds).toContain('money');
  });

  test('covers the handoff, the cleats, the dentist and the concert', () => {
    const all = messages.map((m) => m.text).join('\n');
    expect(all).toMatch(/Fri 6pm/);
    expect(all).toMatch(/\$86/);
    expect(all).toMatch(/cleats/i);
    expect(all).toMatch(/dentist .*Tue Dec 8 at 3:30pm/);
    expect(all).toMatch(/concert/i);
  });

  test('seeds are unassisted text, swap and expense messages', () => {
    for (const m of messages) expect(['text', 'swap', 'expense']).toContain(m.kind);
    expect(messages.filter((m) => m.kind === 'swap')).toEqual([expect.objectContaining({ authorSeat: 'b', refId: ids.proposalId })]);
    expect(messages.filter((m) => m.kind === 'expense')).toEqual([expect.objectContaining({ authorSeat: 'b', refId: ids.expenseId })]);
    for (const m of messages.filter((x) => x.kind === 'text')) expect(m.refId).toBeUndefined();
  });

  test.each(nows.map((n) => [n.toISOString(), n] as const))('swap for now=%s: Dan gives one of his days and takes one of Maya\'s, both in the next 3 weeks', (_, now) => {
    const s = buildDemoSeed(now, ids);
    const { give, take } = s.proposal.payload;
    const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
    for (const d of [give, take]) {
      const t = Date.parse(`${d}T00:00:00Z`);
      expect(t).toBeGreaterThan(today);
      expect(t).toBeLessThanOrEqual(today + 21 * DAY);
    }
    expect(ownerOn(give, s.custody)).toBe('b');
    expect(ownerOn(take, s.custody)).toBe('a');
    expect(s.proposal).toMatchObject({ type: 'swap', proposedBy: 'b', status: 'proposed' });
    const swapMsg = s.messages.find((m) => m.kind === 'swap')!;
    expect(s.proposal.createdAtMillis).toBe(swapMsg.createdAtMillis);
  });

  test('the swap message names the dates', () => {
    const swapMsg = messages.find((m) => m.kind === 'swap')!;
    expect(seed.proposal.payload).toMatchObject({ give: '2026-12-05', take: '2026-12-12' });
    expect(swapMsg.text).toContain('Sat Dec 5');
    expect(swapMsg.text).toContain('Sat Dec 12');
  });

  test('the dentist day and the concert day are Maya\'s and in the future', () => {
    for (const now of nows) {
      const s = buildDemoSeed(now, ids);
      expect(ownerOn(s.dates.dentist, s.custody)).toBe('a');
      expect(Date.parse(`${s.dates.dentist}T15:30:00Z`)).toBeGreaterThan(now.getTime());
      expect(Date.parse(`${s.dates.concert}T18:30:00Z`)).toBeGreaterThan(now.getTime());
      expect(new Date(`${s.dates.dentist}T00:00:00Z`).getUTCDay()).toBe(2);
    }
  });

  test('the cleats expense is $86.00 paid by Dan, and the thread quotes Maya\'s 60% share', () => {
    expect(seed.expense).toMatchObject({
      paidBy: 'b',
      amountCents: 8600,
      currency: 'USD',
      merchant: 'Soccer cleats',
      category: 'activities',
      status: 'requested',
      extractedBy: 'MANUAL',
    });
    expect(seed.expense.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const share = splitExpense(8600, 'b', DEMO_SPLIT);
    expect(share).toEqual({ owedBy: 'a', owedCents: 5160 });
    const expenseMsg = messages.find((m) => m.kind === 'expense')!;
    expect(expenseMsg.text).toContain('$86.00');
    expect(expenseMsg.text).toContain('$51.60');
    expect(messages.at(-1)!.text).toContain('$51.60');
    expect(seed.expense.createdAtMillis).toBe(expenseMsg.createdAtMillis);
  });

  test('is deterministic for a given now', () => {
    expect(buildDemoSeed(NOW, ids)).toEqual(seed);
  });
});
