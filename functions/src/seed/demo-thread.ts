import type { Custody, ExpenseCategory, Seat } from '@lowercase/shared';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The demo family lives in US Eastern time; message times below are its wall-clock times. */
const LOCAL_OFFSET_HOURS = -5;

export const DEMO_NAMES = { a: 'Maya', b: 'Dan' } as const;
export const DEMO_CHILDREN = [
  { name: 'Ava', birthYear: 2017 },
  { name: 'Leo', birthYear: 2020 },
] as const;
export const DEMO_SPLIT = { a: 60, b: 40 } as const;

export interface DemoSeedIds {
  mayaUid: string;
  proposalId: string;
  expenseId: string;
}

export interface SeedMessage {
  authorSeat: Seat;
  authorUid: string;
  kind: 'text' | 'swap' | 'expense';
  text: string;
  refId?: string;
  createdAtMillis: number;
}

export interface DemoSeed {
  custody: Custody;
  /** Dates the thread refers to (YYYY-MM-DD). */
  dates: { anchor: string; concert: string; dentist: string; give: string; take: string };
  messages: SeedMessage[];
  proposal: {
    type: 'swap';
    proposedBy: 'b';
    payload: { give: string; take: string; note: string };
    status: 'proposed';
    createdAtMillis: number;
  };
  expense: {
    paidBy: 'b';
    amountCents: number;
    currency: 'USD';
    merchant: string;
    date: string;
    category: ExpenseCategory;
    status: 'requested';
    extractedBy: 'MANUAL';
    createdAtMillis: number;
  };
}

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Monday (UTC) of the week containing `now`, as YYYY-MM-DD. */
export function mondayOfWeek(now: Date): string {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const sinceMonday = (now.getUTCDay() + 6) % 7;
  return isoDate(midnight - sinceMonday * DAY);
}

/** "Thu Dec 3" for a YYYY-MM-DD date. */
function spoken(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const weekday = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  const month = d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
  return `${weekday} ${month} ${d.getUTCDate()}`;
}

const addDays = (date: string, n: number) => isoDate(Date.parse(`${date}T00:00:00Z`) + n * DAY);

type Line =
  | { seat: Seat; daysAgo: number; at: string; text: string; kind?: 'swap' | 'expense' }
  | { seat: Seat; minutesAgo: number; text: string };

/**
 * The scripted two weeks before "now": ordinary logistics with a co-parent who is curt and
 * blaming but never threatening, ending with an unread hostile message that still carries
 * facts (a pickup time change and an amount owed).
 */
function script(d: { concert: string; dentist: string; give: string; take: string }): Line[] {
  return [
    { seat: 'a', daysAgo: 13, at: '19:05', text: "Hi Dan, handoff is Fri 6pm at my place as usual. Ava's spelling list is in her blue folder, the test is Monday." },
    { seat: 'b', daysAgo: 13, at: '20:41', text: "Fine. Make sure Leo's soccer bag is actually packed this time." },
    { seat: 'a', daysAgo: 12, at: '08:15', text: "Coach says Leo's cleats are too small, he's a youth 13 now. Could you pick up a pair before Saturday's game?" },
    { seat: 'b', daysAgo: 12, at: '12:02', text: "I'll get them. Not paying for all of it though." },
    { seat: 'a', daysAgo: 10, at: '18:12', text: 'Running about 10 minutes late for the 6pm pickup, traffic on the bridge. Sorry.' },
    { seat: 'b', daysAgo: 10, at: '18:31', text: 'You ALWAYS do this. The kids sat in the car for 20 minutes.' },
    { seat: 'a', daysAgo: 9, at: '09:05', text: `Ava's winter concert is ${spoken(d.concert)} at 6:30pm at Lincoln Elementary. Doors open at 6:15. You're welcome to come.` },
    { seat: 'b', daysAgo: 9, at: '21:14', text: 'I know about the concert. The school emails me too.' },
    { seat: 'b', daysAgo: 7, at: '10:30', kind: 'expense', text: 'Expense request: soccer cleats for Leo, $86.00. Your 60% share is $51.60.' },
    { seat: 'a', daysAgo: 7, at: '19:48', text: "Got it, thanks for picking them up. I'll pay my share once I'm back from my work trip." },
    { seat: 'a', daysAgo: 5, at: '07:55', text: `Reminder: Ava's dentist appointment is ${spoken(d.dentist)} at 3:30pm with Dr. Patel. She's with me that day, so I'll take her.` },
    { seat: 'b', daysAgo: 5, at: '13:20', text: 'Okay. Send me what the dentist says. I always hear about these things last.' },
    { seat: 'b', daysAgo: 3, at: '22:05', kind: 'swap', text: `Swap request: I have a work trip ${spoken(d.give)}. You take the kids that day and I take ${spoken(d.take)} instead.` },
    { seat: 'a', daysAgo: 2, at: '08:40', text: `I saw the swap request. Let me check ${spoken(d.take)} and I'll answer by tomorrow night.` },
    { seat: 'b', daysAgo: 1, at: '20:16', text: 'Ava says you let her stay up past 10 again. We agreed on 8:30.' },
    {
      seat: 'b',
      minutesAgo: 23,
      text: "Friday pickup is 5pm now, not 6pm. I'm not waiting around AGAIN like last time. And you still owe me $51.60 for Leo's cleats. Thanks a lot for answering about the swap, by the way.",
    },
  ];
}

/** Builds the demo family's custody, thread, pending swap and requested expense relative to `now`. */
export function buildDemoSeed(now: Date, ids: DemoSeedIds): DemoSeed {
  const anchor = mondayOfWeek(now);
  // 2-2-3 with Maya first: week 1 Sat is Dan's, week 2 Sat is Maya's; week 1 Thu and week 2 Tue are Maya's.
  const dates = {
    anchor,
    concert: addDays(anchor, 10),
    dentist: addDays(anchor, 15),
    give: addDays(anchor, 12),
    take: addDays(anchor, 19),
  };

  const offset = LOCAL_OFFSET_HOURS * HOUR;
  const localMidnight = Math.floor((now.getTime() + offset) / DAY) * DAY - offset;
  const at = (daysAgo: number, hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number) as [number, number];
    return localMidnight - daysAgo * DAY + h * HOUR + m * MINUTE;
  };

  const messages: SeedMessage[] = script(dates).map((line) => {
    const createdAtMillis = 'minutesAgo' in line ? Math.floor(now.getTime() / 1000) * 1000 - line.minutesAgo * MINUTE : at(line.daysAgo, line.at);
    const kind = 'kind' in line && line.kind ? line.kind : 'text';
    const m: SeedMessage = {
      authorSeat: line.seat,
      authorUid: line.seat === 'a' ? ids.mayaUid : 'bot',
      kind,
      text: line.text,
      createdAtMillis,
    };
    if (kind === 'swap') m.refId = ids.proposalId;
    if (kind === 'expense') m.refId = ids.expenseId;
    return m;
  });

  const swapAt = messages.find((m) => m.kind === 'swap')!.createdAtMillis;
  const expenseAt = messages.find((m) => m.kind === 'expense')!.createdAtMillis;

  return {
    custody: { pattern: '2-2-3', anchor, first: 'a', handoffTime: '18:00' },
    dates,
    messages,
    proposal: {
      type: 'swap',
      proposedBy: 'b',
      payload: { give: dates.give, take: dates.take, note: 'Work trip' },
      status: 'proposed',
      createdAtMillis: swapAt,
    },
    expense: {
      paidBy: 'b',
      amountCents: 8600,
      currency: 'USD',
      merchant: 'Soccer cleats',
      date: isoDate(expenseAt + offset - DAY),
      category: 'activities',
      status: 'requested',
      extractedBy: 'MANUAL',
      createdAtMillis: expenseAt,
    },
  };
}
