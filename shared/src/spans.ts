import { foldQuotes, pickEarliestLongest } from './text.js';
import type { LocatedSpan, ToneSpan } from './types.js';

/** Case- and quote-insensitive form of a string, one UTF-16 unit per input unit so offsets carry over. */
const fold = (text: string): string =>
  Array.from(foldQuotes(text).split(''), (unit) => {
    const lower = unit.toLowerCase();
    return lower.length === 1 ? lower : unit;
  }).join('');

/**
 * Maps model-reported spans back to offsets in the text. Matching is case-insensitive on the trimmed span text;
 * the k-th repeat of a span text maps to its k-th occurrence. Unmatched spans are dropped and overlaps keep the
 * earliest, then the longest.
 */
export function locateSpans(text: string, spans: ToneSpan[]): LocatedSpan[] {
  const haystack = fold(text);
  const nextFrom = new Map<string, number>();
  const located: LocatedSpan[] = [];
  for (const span of spans) {
    const needle = fold(span.text.trim());
    if (needle === '') continue;
    const start = haystack.indexOf(needle, nextFrom.get(needle) ?? 0);
    if (start < 0) continue;
    const end = start + needle.length;
    nextFrom.set(needle, end);
    located.push({ text: text.slice(start, end), kind: span.kind, why: span.why, start, end });
  }
  return pickEarliestLongest(located);
}
