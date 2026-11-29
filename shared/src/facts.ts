import type { Fact } from './types.js';
import { byStart, escapeRegExp, foldQuotes, overlaps, type Range } from './text.js';

interface Found extends Range {
  fact: Fact;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');
const hhmm = (hour: number, minute = 0): string => `${pad2(hour)}:${pad2(minute)}`;

const FULL_WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const SHORT_WEEKDAYS = ['mon', 'tue', 'tues', 'wed', 'weds', 'thu', 'thur', 'thurs', 'fri', 'sat', 'sun'];
/** Abbreviations that are also ordinary words ("c'mon", "we sat", "the sun"): only facts when capitalised. */
const CAPITALISED_ONLY = new Set(['mon', 'wed', 'weds', 'sat', 'sun']);
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const SHORT_MONTHS = ['jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec'];

const MONTH = `(${[...MONTHS, ...SHORT_MONTHS].sort((x, y) => y.length - x.length).join('|')})`;
const ORDINAL = '(?:st|nd|rd|th)';
const UNITS = '(?:min|mins|minutes?|hrs?|hours?|days?|weeks?|months?|years?|dollars?|bucks?|cents?|kids?|times?|percent|people)';
/** What may not follow a bare hour: more digits, a percent sign or a unit word. */
const NOT_AN_HOUR = `(?![:.,/]\\d|\\s*%|\\s+${UNITS}\\b)`;

const WEEKDAY_RE = new RegExp(`\\b(?:(${FULL_WEEKDAYS.join('|')})s?|(${SHORT_WEEKDAYS.join('|')}))\\b`, 'gi');
const MONTH_FIRST_RE = new RegExp(`\\b${MONTH}\\.?\\s+(?:the\\s+)?(\\d{1,2})${ORDINAL}?\\b(?:,?\\s+(\\d{4})\\b)?`, 'gi');
const DAY_FIRST_RE = new RegExp(`\\b(?:the\\s+)?(\\d{1,2})${ORDINAL}?\\s+(?:of\\s+)?${MONTH}\\b`, 'gi');
const NUMERIC_DATE_RE = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/g;
const DAY_ONLY_RE = new RegExp(`\\bthe\\s+(\\d{1,2})${ORDINAL}\\b`, 'gi');
const MERIDIEM_RE = /\b(\d{1,2})(?::([0-5]\d))?\s*([ap])(?:m\b|\.m\b\.?)/gi;
const CLOCK_RE = /\b([01]?\d|2[0-3]):([0-5]\d)\b/g;
const NOON_RE = /\b(?:12\s*)?(noon|midday|midnight)\b/gi;
const OCLOCK_RE = /\b(\d{1,2})\s*o'?clock\b/gi;
const BARE_HOUR_RE = new RegExp(`\\b(?:at|by|until|before|after)\\s+(\\d{1,2})\\b${NOT_AN_HOUR}`, 'gid');
const PAIRED_HOUR_RE = new RegExp(`\\s*,?\\s*not\\s+(\\d{1,2})\\b${NOT_AN_HOUR}`, 'iy');
const DOLLAR_SIGN_RE = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d)/g;
const DOLLAR_WORD_RE = /\b(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*(?:dollars?|bucks?|usd)\b/gi;
const CENTS_RE = /\b(\d+)\s*cents?\b/gi;
const PLACE_WORD = "(?:(?:Dr|St|Mt|Mr|Mrs|Ms)\\.|\\p{Lu}[\\p{L}\\p{N}'-]*)";
const PLACE_RE = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?:[Aa]t|[Tt]o)\\s+(${PLACE_WORD}(?:(?:\\s+of\\s+|\\s+&\\s+|\\s+)${PLACE_WORD})*)`,
  'gu',
);
const PLACE_WORD_RE = new RegExp(PLACE_WORD, 'gu');

function monthNumber(name: string): number {
  return MONTHS.findIndex((m) => m.startsWith(name.toLowerCase().slice(0, 3))) + 1;
}

function isRealDate(month: number, day: number, year?: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const lastDay = new Date(Date.UTC(year ?? 2000, month, 0)).getUTCDate();
  return day <= lastDay;
}

const fullYear = (digits: string | undefined): number | undefined =>
  digits === undefined ? undefined : digits.length === 2 ? 2000 + Number(digits) : Number(digits);

const cents = (whole: string, fraction = ''): number => Number(whole.replaceAll(',', '')) * 100 + Number(fraction.padEnd(2, '0'));

class Collector {
  readonly found: Found[] = [];
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  /** Adds a fact unless it overlaps one found earlier (earlier calls have priority). */
  add(start: number, end: number, kind: Fact['kind'], norm: string): void {
    const range = { start, end };
    if (this.found.some((f) => overlaps(f, range))) return;
    this.found.push({ start, end, fact: { kind, raw: this.text.slice(start, end), norm } });
  }

  /**
   * Runs a global regex over the folded text; `norm` returns null to skip a match. With `group`, only that capture
   * group becomes the fact (the regex then needs the `d` flag).
   */
  scan(re: RegExp, folded: string, kind: Fact['kind'], norm: (m: RegExpExecArray) => string | null, group = 0): void {
    for (const m of folded.matchAll(re)) {
      const value = norm(m);
      if (value === null) continue;
      const [start, end] = group === 0 ? [m.index, m.index + m[0].length] : m.indices![group]!;
      this.add(start, end, kind, value);
    }
  }
}

function scanMoney(c: Collector, folded: string): void {
  c.scan(DOLLAR_SIGN_RE, folded, 'money', (m) => String(cents(m[1]!, m[2])));
  c.scan(DOLLAR_WORD_RE, folded, 'money', (m) => String(cents(m[1]!, m[2])));
  c.scan(CENTS_RE, folded, 'money', (m) => String(Number(m[1])));
}

function scanDates(c: Collector, folded: string): void {
  const date = (month: number, day: number, year?: number) => (isRealDate(month, day, year) ? `${pad2(month)}-${pad2(day)}` : null);
  c.scan(MONTH_FIRST_RE, folded, 'date', (m) => date(monthNumber(m[1]!), Number(m[2]), fullYear(m[3])));
  c.scan(DAY_FIRST_RE, folded, 'date', (m) => date(monthNumber(m[2]!), Number(m[1])));
  c.scan(NUMERIC_DATE_RE, folded, 'date', (m) => date(Number(m[1]), Number(m[2]), fullYear(m[3])));
  c.scan(DAY_ONLY_RE, folded, 'date', (m) => (isRealDate(1, Number(m[1])) ? pad2(Number(m[1])) : null));
}

function scanTimes(c: Collector, folded: string): void {
  const inHour = (h: number, from: number, to: number) => Number.isInteger(h) && h >= from && h <= to;
  c.scan(MERIDIEM_RE, folded, 'time', (m) => {
    const hour = Number(m[1]);
    if (!inHour(hour, 1, 12)) return null;
    const pm = m[3]!.toLowerCase() === 'p';
    return hhmm((hour % 12) + (pm ? 12 : 0), Number(m[2] ?? 0));
  });
  c.scan(CLOCK_RE, folded, 'time', (m) => hhmm(Number(m[1]), Number(m[2])));
  c.scan(NOON_RE, folded, 'time', (m) => (m[1]!.toLowerCase() === 'midnight' ? '00:00' : '12:00'));
  c.scan(OCLOCK_RE, folded, 'time', (m) => (inHour(Number(m[1]), 1, 12) ? hhmm(Number(m[1])) : null));
  c.scan(BARE_HOUR_RE, folded, 'time', (m) => (inHour(Number(m[1]), 1, 12) ? hhmm(Number(m[1])) : null), 1);

  // "6pm not 5": the bare hour after "not" takes the preceding time's half of the day.
  const times = c.found.filter((f) => f.fact.kind === 'time').sort(byStart);
  for (const time of times) {
    PAIRED_HOUR_RE.lastIndex = time.end;
    const m = PAIRED_HOUR_RE.exec(folded);
    if (!m) continue;
    const hour = Number(m[1]);
    if (!inHour(hour, 1, 12)) continue;
    const afternoon = Number(time.fact.norm.slice(0, 2)) >= 12;
    const end = m.index + m[0].length;
    c.add(end - m[1]!.length, end, 'time', hhmm(hour === 12 ? 12 : afternoon ? hour + 12 : hour));
  }
}

function scanWeekdays(c: Collector, folded: string): void {
  c.scan(WEEKDAY_RE, folded, 'weekday', (m) => {
    const word = m[1] ?? m[2]!;
    const lower = word.toLowerCase();
    if (m[2] !== undefined && CAPITALISED_ONLY.has(lower) && word[0] === lower[0]) return null;
    return lower.slice(0, 3);
  });
}

function scanNames(c: Collector, folded: string, kidNames: readonly string[]): void {
  const seen = new Set<string>();
  for (const name of kidNames) {
    const norm = foldQuotes(name.trim()).toLowerCase();
    if (norm === '' || seen.has(norm)) continue;
    seen.add(norm);
    const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(norm)}(?![\\p{L}\\p{N}_])`, 'giu');
    c.scan(re, folded, 'name', () => norm);
  }
}

/** Words that follow "at"/"to" capitalised (sentence case or shouting) without naming a place. */
const COMMON_WORDS = new Set([
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'every', 'each', 'all', 'any', 'some', 'no', 'none',
  'my', 'your', 'his', 'her', 'its', 'our', 'their', 'me', 'you', 'him', 'us', 'them', 'it', 'least', 'most',
  'everyone', 'everybody', 'anyone', 'anybody', 'nobody', 'everything', 'anything', 'nothing', 'something',
  'always', 'never', 'again', 'last', 'next', 'first', 'once', 'home', 'work', 'school', 'bed', 'night',
]);

function scanPlaces(c: Collector, folded: string, kidNames: readonly string[]): void {
  const stopWords = new Set([
    ...FULL_WEEKDAYS,
    ...SHORT_WEEKDAYS,
    ...MONTHS,
    ...SHORT_MONTHS,
    ...kidNames.map((name) => foldQuotes(name.trim()).toLowerCase()),
  ]);
  // A place never starts with (and stops before) a weekday, month, kid name, "I", a pronoun or determiner,
  // or a shouted common word; plurals and possessives count.
  const isStopWord = (word: string) => {
    const lower = word.toLowerCase().replace(/'s$/, '');
    return (
      word === 'I' ||
      word.startsWith("I'") ||
      COMMON_WORDS.has(lower) ||
      stopWords.has(lower) ||
      stopWords.has(lower.replace(/s$/, ''))
    );
  };
  for (const m of folded.matchAll(PLACE_RE)) {
    const phrase = m[1]!;
    const phraseStart = m.index + m[0].length - phrase.length;
    let keptEnd = 0;
    for (const word of phrase.matchAll(PLACE_WORD_RE)) {
      if (isStopWord(word[0])) break;
      keptEnd = word.index + word[0].length;
    }
    if (keptEnd === 0) continue;
    const raw = phrase.slice(0, keptEnd);
    c.add(phraseStart, phraseStart + keptEnd, 'place', raw.toLowerCase().replace(/\s+/g, ' '));
  }
}

/**
 * Deterministic facts in a message: weekdays, dates, times, money, the family's kid names and capitalised places
 * after "at"/"to". Ordered by position, one fact per kind + norm. Rules: `fixtures/README.md`.
 */
export function extractFacts(text: string, ctx?: { kidNames?: string[] }): Fact[] {
  const folded = foldQuotes(text);
  const kidNames = ctx?.kidNames ?? [];
  const c = new Collector(text);
  scanMoney(c, folded);
  scanDates(c, folded);
  scanTimes(c, folded);
  scanWeekdays(c, folded);
  scanNames(c, folded, kidNames);
  scanPlaces(c, folded, kidNames);

  const seen = new Set<string>();
  return c.found
    .sort(byStart)
    .map((f) => f.fact)
    .filter((fact) => {
      const key = `${fact.kind}:${fact.norm}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
