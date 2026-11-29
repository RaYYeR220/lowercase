import { describe, expect, test } from 'vitest';
import { monthGrid, ownerOn, type Custody, type Override, type Seat } from '../src/index.js';
import fixture from '../fixtures/schedule.json' with { type: 'json' };
import { cases, throws, type Throws } from './cases.js';

type Input =
  | { fn: 'ownerOn'; date: string; custody: Custody; overrides?: Override[] }
  | { fn: 'monthGrid'; year: number; month: number; custody: Custody; overrides?: Override[] };
type Expected = { owner: Seat } | { owners: string; handoffs: string[] } | Throws;

const schedule = cases<Input, Expected>(fixture);

const run = (input: Input) => {
  if (input.fn === 'ownerOn') return { owner: ownerOn(input.date, input.custody, input.overrides) };
  const grid = monthGrid(input.year, input.month, input.custody, input.overrides);
  return {
    owners: grid.map((day) => day.owner).join(''),
    handoffs: grid.filter((day) => day.handoff).map((day) => day.date),
  };
};

const custody: Custody = { pattern: '2-2-3', anchor: '2026-11-30', first: 'a', handoffTime: '18:00' };

describe('schedule', () => {
  test('fixture has the minimum number of cases', () => {
    expect(schedule.length).toBeGreaterThanOrEqual(12);
  });

  test.each(schedule)('$name', ({ input, expected }) => {
    if (throws(expected)) expect(() => run(input)).toThrow(RangeError);
    else expect(run(input)).toEqual(expected);
  });

  test('2-2-3 first two weeks from the plan', () => {
    const days = monthGrid(2026, 12, custody).slice(0, 14);
    expect(days[0]).toEqual({ date: '2026-12-01', owner: 'a', handoff: false });
    expect(ownerOn('2026-11-30', custody)).toBe('a');
    expect(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'].map((d) => ownerOn(d, custody)).join('')).toBe('aabbaaab');
  });

  test('monthGrid has one row per day with ISO dates', () => {
    const feb = monthGrid(2027, 2, custody);
    expect(feb).toHaveLength(28);
    expect(feb[0]?.date).toBe('2027-02-01');
    expect(feb.at(-1)?.date).toBe('2027-02-28');
  });

  test('ownerOn agrees with monthGrid', () => {
    for (const day of monthGrid(2027, 3, custody)) expect(ownerOn(day.date, custody)).toBe(day.owner);
  });
});
