import { DEFAULT_THREAT_LEXICON } from '@lowercase/shared';
import { cfg } from '../../config/rc';

/** Threat phrases: the bundled list plus any extra entries pushed through Remote Config. */
export function threatLexicon(): string[] {
  const extra = cfg('threat_lexicon');
  if (!extra) return DEFAULT_THREAT_LEXICON;
  try {
    const parsed: unknown = JSON.parse(extra);
    if (Array.isArray(parsed)) {
      return [...DEFAULT_THREAT_LEXICON, ...parsed.filter((p): p is string => typeof p === 'string')];
    }
  } catch {
    // A malformed Remote Config value must never weaken the bundled list.
  }
  return DEFAULT_THREAT_LEXICON;
}
