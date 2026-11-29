export interface Range {
  start: number;
  end: number;
}

export interface Match extends Range {
  text: string;
}

/** Curly quotes to straight ones. Length-preserving, so offsets in the result are offsets in the input. */
export const foldQuotes = (text: string): string => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const overlaps = (x: Range, y: Range): boolean => x.start < y.end && y.start < x.end;

export const byStart = (x: Range, y: Range): number => x.start - y.start;

/** Keeps non-overlapping ranges, preferring the earliest start and then the longest; ordered by start. */
export function pickEarliestLongest<T extends Range>(ranges: readonly T[]): T[] {
  const sorted = [...ranges].sort((x, y) => x.start - y.start || y.end - x.end);
  const kept: T[] = [];
  for (const range of sorted) {
    const last = kept.at(-1);
    if (!last || !overlaps(last, range)) kept.push(range);
  }
  return kept;
}

/**
 * Compiles a lowercase phrase or pattern source into a case-insensitive global regex that only matches whole
 * words: a space in the source matches any run of whitespace.
 */
export const phraseRegExp = (source: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}_])(?:${source.replaceAll(' ', '\\s+')})(?![\\p{L}\\p{N}_])`, 'giu');

/** All matches of a global regex in `searchIn`, reported with the text of `original` at the same offsets. */
export function findAll(re: RegExp, searchIn: string, original: string = searchIn): Match[] {
  const found: Match[] = [];
  for (const m of searchIn.matchAll(re)) {
    if (m[0] === '') continue;
    const start = m.index;
    const end = start + m[0].length;
    found.push({ text: original.slice(start, end), start, end });
  }
  return found;
}
