import { escapeRegExp, findAll, foldQuotes, phraseRegExp, pickEarliestLongest, type Match } from './text.js';

const KIDS = '(?:them|the kids|your kids|the children|your children|him|her)';

/**
 * Default threat lexicon. Every entry is a lowercase regular-expression source (a plain phrase is a valid source),
 * matched case-insensitively between word boundaries; a space matches any run of whitespace and curly apostrophes
 * in the text are folded to `'` first. Remote Config can replace this list with the same format.
 */
export const DEFAULT_THREAT_LEXICON: string[] = [
  "you(?:'ll| will) regret (?:this|it|that|ever)",
  "you(?:'re| are) (?:going to|gonna) regret (?:this|it|that|ever)",
  `you(?:'ll| will) never (?:get to )?see ${KIDS}`,
  `you(?:'re| are) never (?:going to|gonna) see ${KIDS}`,
  `make sure you never see ${KIDS}`,
  `you(?: won't| will not) (?:ever )?see ${KIDS} again`,
  "i(?:'ll| will) take (?:them|the kids|the children) (?:away|from you)",
  'watch your back',
  "you(?:'ll| will) be sorry",
  "you(?:'ll| will) pay for (?:this|that|it)",
  'i know where you (?:live|work|sleep)',
  "i(?:'ll| will|'m going to| am going to|'m gonna) (?:hurt|kill|destroy|ruin|end) you",
  'make your life (?:a )?(?:living )?(?:hell|miserable)',
  '(?:this is )?your (?:final|last) warning',
  "what i(?:'m| am) capable of",
  "don't test me",
  'or else(?!\\s+\\w)',
];

const compiled = new Map<string, RegExp>();

function compile(entry: string): RegExp {
  let re = compiled.get(entry);
  if (!re) {
    try {
      re = phraseRegExp(entry);
    } catch {
      re = phraseRegExp(escapeRegExp(entry));
    }
    compiled.set(entry, re);
  }
  return re;
}

/** Located threat matches, non-overlapping and in text order. */
export function findThreats(text: string, lexicon: readonly string[] = DEFAULT_THREAT_LEXICON): Match[] {
  const folded = foldQuotes(text);
  return pickEarliestLongest(lexicon.flatMap((entry) => findAll(compile(entry), folded, text)));
}

export function detectThreat(text: string, lexicon: string[] = DEFAULT_THREAT_LEXICON): { threat: boolean; matches: string[] } {
  const matches = findThreats(text, lexicon).map((m) => m.text);
  return { threat: matches.length > 0, matches };
}
