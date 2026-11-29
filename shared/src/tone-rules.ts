import { findThreats } from './threats.js';
import { byStart, findAll, foldQuotes, overlaps, phraseRegExp, pickEarliestLongest, type Match } from './text.js';
import type { LocatedSpan, SpanKind, ToneLevel } from './types.js';

interface Rule {
  kind: Exclude<SpanKind, 'threat' | 'shouting'>;
  patterns: RegExp[];
}

const rule = (kind: Rule['kind'], sources: string[]): Rule => ({ kind, patterns: sources.map(phraseRegExp) });

const RULES: Rule[] = [
  rule('absolute', ["you(?:'re| are)? (?:always|never)", 'every single time']),
  rule('blame', ["(?:it's |it is )?(?:all )?your fault", 'because of you', 'you ruined', 'you made me']),
  rule('insult', [
    '(?:idiot|stupid|pathetic|useless|moron|loser|incompetent|selfish|lazy|liar|deadbeat|jerk|worthless|clueless)s?',
  ]),
  rule('sarcasm', ['nice job', 'nice going', 'thanks a lot', 'thanks for nothing', 'great parenting', 'way to go', 'real mature']),
  rule('old_grievance', [
    '(?:just )?like last (?:year|time|month|summer|weekend|christmas)',
    'remember when you',
    'you did the same thing',
    'same as last (?:year|time)',
  ]),
];

const WEIGHT: Record<SpanKind, number> = {
  insult: 4,
  absolute: 2,
  blame: 2,
  sarcasm: 2,
  old_grievance: 2,
  shouting: 1,
  threat: 0,
};

const WHY: Record<SpanKind, string> = {
  absolute: "'always' and 'never' invite a defence, not an answer",
  blame: 'blame moves the topic from the plan to the person',
  insult: 'name-calling ends the conversation',
  sarcasm: 'sarcasm reads as contempt in text',
  old_grievance: "old grievances pull in fights you can't settle now",
  shouting: 'all caps and !! read as shouting',
  threat: "this reads as a threat, so it won't be rewritten",
};

/** Runs of ALL-CAPS words (ASCII); a run shouts when it holds a word of 4+ letters that is not a common acronym. */
const CAPS_RUN_RE = /(?<![\p{L}\p{N}_'])[A-Z][A-Z']*(?:\s+[A-Z][A-Z']*)*(?![\p{L}\p{N}_'])/gu;
const ACRONYMS = new Set(['ASAP', 'COVID', 'ADHD', 'IKEA', 'NASA', 'USPS']);
const PUNCT_RUN_RE = /[!?]{2,}/g;

const isShoutedWord = (word: string) => {
  const letters = word.replaceAll("'", '');
  return letters.length >= 4 && !ACRONYMS.has(letters);
};

function findShouting(folded: string, text: string): Match[] {
  const caps = findAll(CAPS_RUN_RE, folded, text).filter((m) => folded.slice(m.start, m.end).split(/\s+/).some(isShoutedWord));
  const punct = findAll(PUNCT_RUN_RE, text).filter((m) => m.text.includes('!'));
  return [...caps, ...punct];
}

const toSpan = (m: Match, kind: SpanKind): LocatedSpan => ({ text: m.text, kind, why: WHY[kind], start: m.start, end: m.end });

function levelOf(spans: LocatedSpan[]): ToneLevel {
  if (spans.some((s) => s.kind === 'threat')) return 'threat';
  const score = spans.reduce((sum, s) => sum + WEIGHT[s.kind], 0);
  return score === 0 ? 'calm' : score < 4 ? 'tense' : 'hostile';
}

/**
 * Rules-only tone check: the baseline the model is measured against and the fallback when no model is available.
 * Threat matches always win; other spans keep the earliest, then the longest. Weights: `fixtures/README.md`.
 */
export function ruleTone(text: string): { level: ToneLevel; spans: LocatedSpan[] } {
  const folded = foldQuotes(text);
  const threats = findThreats(text).map((m) => toSpan(m, 'threat'));
  const candidates = [
    ...RULES.flatMap(({ kind, patterns }) => patterns.flatMap((re) => findAll(re, folded, text).map((m) => toSpan(m, kind)))),
    ...findShouting(folded, text).map((m) => toSpan(m, 'shouting')),
  ].filter((span) => !threats.some((t) => overlaps(t, span)));
  const spans = [...threats, ...pickEarliestLongest(candidates)].sort(byStart);
  return { level: levelOf(spans), spans };
}
