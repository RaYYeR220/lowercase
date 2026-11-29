import { extractFacts } from './facts.js';
import { escapeRegExp, foldQuotes } from './text.js';
import type { Fact } from './types.js';

const isDayOnly = (fact: Fact) => fact.kind === 'date' && !fact.norm.includes('-');

const containsPhrase = (text: string, phrase: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(phrase).replaceAll(' ', '\\s+')}(?![\\p{L}\\p{N}_])`, 'iu').test(foldQuotes(text));

/**
 * A clock time written without am/pm ("3:30", "at 9") is ambiguous; a suggestion that makes it explicit
 * ("3:30 pm") keeps it. The reverse (dropping a written am/pm) does not.
 */
function timeVariants(fact: Fact): string[] {
  if (fact.kind !== 'time') return [fact.norm];
  const hour = Number(fact.norm.slice(0, 2));
  const explicit = /[ap]\.?m\b|noon|midnight/i.test(fact.raw) || /^0\d/.test(fact.raw.trim());
  if (explicit || hour < 1 || hour > 11) return [fact.norm];
  return [fact.norm, `${String(hour + 12).padStart(2, '0')}${fact.norm.slice(2)}`];
}

function isKept(fact: Fact, offered: Fact[], suggestion: string): boolean {
  if (fact.kind === 'place') return containsPhrase(suggestion, fact.norm);
  const accepted = timeVariants(fact);
  return offered.some(
    (o) => o.kind === fact.kind && (accepted.includes(o.norm) || (isDayOnly(fact) && o.norm.endsWith(`-${fact.norm}`))),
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
