import { extractFacts } from './facts.js';
import { escapeRegExp, foldQuotes } from './text.js';
import type { Fact } from './types.js';

const isDayOnly = (fact: Fact) => fact.kind === 'date' && !fact.norm.includes('-');

const containsPhrase = (text: string, phrase: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(phrase).replaceAll(' ', '\\s+')}(?![\\p{L}\\p{N}_])`, 'iu').test(foldQuotes(text));

function isKept(fact: Fact, offered: Fact[], suggestion: string): boolean {
  if (fact.kind === 'place') return containsPhrase(suggestion, fact.norm);
  return offered.some(
    (o) => o.kind === fact.kind && (o.norm === fact.norm || (isDayOnly(fact) && o.norm.endsWith(`-${fact.norm}`))),
  );
}

/**
 * Facts lock: a suggestion is acceptable only if it keeps every fact of the draft (normalised, so "Fri 6pm" is kept
 * by "Friday at 6 pm"). A blank suggestion is never acceptable.
 */
export function gateSuggestion(
  draft: string,
  suggestion: string,
  ctx?: { kidNames?: string[] },
): { ok: boolean; missing: Fact[] } {
  const required = extractFacts(draft, ctx);
  if (suggestion.trim() === '') return { ok: false, missing: required };
  const offered = extractFacts(suggestion, ctx);
  const missing = required.filter((fact) => !isKept(fact, offered, suggestion));
  return { ok: missing.length === 0, missing };
}
