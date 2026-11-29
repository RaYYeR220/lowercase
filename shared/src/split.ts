import type { Seat } from './types.js';

type SplitPct = { a: number; b: number };

const otherSeat = (seat: Seat): Seat => (seat === 'a' ? 'b' : 'a');

function assertSplit(split: SplitPct): void {
  const valid = [split.a, split.b].every((pct) => Number.isInteger(pct) && pct >= 0 && pct <= 100);
  if (!valid || split.a + split.b !== 100) throw new RangeError(`split must be whole percents summing to 100: ${split.a}/${split.b}`);
}

/** The non-payer owes their share, rounded to the nearest cent (half a cent rounds up). */
export function splitExpense(amountCents: number, paidBy: Seat, split: SplitPct): { owedBy: Seat; owedCents: number } {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) throw new RangeError(`amount must be whole, non-negative cents: ${amountCents}`);
  assertSplit(split);
  const owedBy = otherSeat(paidBy);
  return { owedBy, owedCents: Math.round((amountCents * split[owedBy]) / 100) };
}

/** Nets the open (`requested`) reimbursements; each is rounded on its own, as its request card shows it. */
export function balance(
  expenses: { paidBy: Seat; amountCents: number; status: 'requested' | 'paid' }[],
  split: SplitPct,
): { owedBy: Seat | null; cents: number } {
  assertSplit(split);
  let bOwesA = 0;
  for (const expense of expenses) {
    if (expense.status !== 'requested') continue;
    const { owedBy, owedCents } = splitExpense(expense.amountCents, expense.paidBy, split);
    bOwesA += owedBy === 'b' ? owedCents : -owedCents;
  }
  if (bOwesA === 0) return { owedBy: null, cents: 0 };
  return bOwesA > 0 ? { owedBy: 'b', cents: bOwesA } : { owedBy: 'a', cents: -bOwesA };
}
