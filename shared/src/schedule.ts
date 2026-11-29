import type { Custody, Override, Seat } from './types.js';

const DAY_MS = 86_400_000;

/** Owner per day of a 14-day cycle starting on the anchor Monday: F = `first`, O = the other seat. */
const CYCLE: Record<Custody['pattern'], string> = {
  '2-2-3': 'FFOOFFFOOFFOOO',
  'alt-week': 'FFFFFFFOOOOOOO',
  eow: 'FFFFFFFFFFFFOO',
};

const otherSeat = (seat: Seat): Seat => (seat === 'a' ? 'b' : 'a');

/** Days since 1970-01-01 (UTC), or NaN when the parts are not a real calendar date. */
function utcDay(year: number, month: number, day: number): number {
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  const real = d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
  return real ? d.getTime() / DAY_MS : Number.NaN;
}

function parseDate(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const day = m ? utcDay(Number(m[1]), Number(m[2]), Number(m[3])) : Number.NaN;
  if (Number.isNaN(day)) throw new RangeError(`not a YYYY-MM-DD date: ${date}`);
  return day;
}

const formatDate = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** Returns the owner of a day number under the pattern, ignoring overrides. */
function patternOwner(c: Custody): (day: number) => Seat {
  const cycle = CYCLE[c.pattern];
  if (cycle === undefined) throw new RangeError(`unknown custody pattern: ${String(c.pattern)}`);
  const anchor = parseDate(c.anchor);
  if (new Date(anchor * DAY_MS).getUTCDay() !== 1) throw new RangeError(`custody anchor must be a Monday: ${c.anchor}`);
  return (day) => {
    const i = (((day - anchor) % 14) + 14) % 14;
    return cycle[i] === 'F' ? c.first : otherSeat(c.first);
  };
}

/** Later overrides for the same date win. */
const overrideMap = (overrides: readonly Override[]) => new Map(overrides.map((o) => [o.date, o.owner] as const));

/** Whose day it is. Overrides (accepted swaps) win over the pattern. */
export function ownerOn(date: string, c: Custody, overrides: Override[] = []): Seat {
  const day = parseDate(date);
  const owner = patternOwner(c);
  return overrideMap(overrides).get(date) ?? owner(day);
}

/** One row per day of the month; `handoff` marks a change of owner from the previous day. */
export function monthGrid(
  year: number,
  month1to12: number,
  c: Custody,
  overrides: Override[] = [],
): { date: string; owner: Seat; handoff: boolean }[] {
  if (!Number.isInteger(month1to12) || month1to12 < 1 || month1to12 > 12) throw new RangeError(`month must be 1..12: ${month1to12}`);
  const first = Number.isInteger(year) ? utcDay(year, month1to12, 1) : Number.NaN;
  if (Number.isNaN(first)) throw new RangeError(`not a valid year: ${year}`);
  const owner = patternOwner(c);
  const swapped = overrideMap(overrides);
  const ownerOf = (day: number) => swapped.get(formatDate(day)) ?? owner(day);

  const next = month1to12 === 12 ? utcDay(year + 1, 1, 1) : utcDay(year, month1to12 + 1, 1);
  const rows: { date: string; owner: Seat; handoff: boolean }[] = [];
  let previous = ownerOf(first - 1);
  for (let day = first; day < next; day++) {
    const current = ownerOf(day);
    rows.push({ date: formatDate(day), owner: current, handoff: current !== previous });
    previous = current;
  }
  return rows;
}
