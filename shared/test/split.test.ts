import { describe, expect, test } from 'vitest';
import { balance, splitExpense, type Seat } from '../src/index.js';
import fixture from '../fixtures/split.json' with { type: 'json' };
import { cases, throws, type Throws } from './cases.js';

type SplitPct = { a: number; b: number };
type Input =
  | { fn: 'splitExpense'; amountCents: number; paidBy: Seat; split: SplitPct }
  | { fn: 'balance'; split: SplitPct; expenses: { paidBy: Seat; amountCents: number; status: 'requested' | 'paid' }[] };
type Expected = { owedBy: Seat; owedCents: number } | { owedBy: Seat | null; cents: number } | Throws;

const split = cases<Input, Expected>(fixture);

const run = (input: Input) =>
  input.fn === 'splitExpense'
    ? splitExpense(input.amountCents, input.paidBy, input.split)
    : balance(input.expenses, input.split);

describe('split and balance', () => {
  test('fixture has the minimum number of cases', () => {
    expect(split.length).toBeGreaterThanOrEqual(8);
  });

  test.each(split)('$name', ({ input, expected }) => {
    if (throws(expected)) expect(() => run(input)).toThrow(RangeError);
    else expect(run(input)).toEqual(expected);
  });

  test('payer and debtor shares add up to the amount', () => {
    for (const amountCents of [1, 99, 1001, 4320, 123457]) {
      for (const a of [0, 33, 50, 60, 67, 100]) {
        const { owedCents } = splitExpense(amountCents, 'a', { a, b: 100 - a });
        expect(Number.isInteger(owedCents)).toBe(true);
        expect(owedCents).toBeGreaterThanOrEqual(0);
        expect(owedCents).toBeLessThanOrEqual(amountCents);
      }
    }
  });
});
