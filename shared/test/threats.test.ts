import { describe, expect, test } from 'vitest';
import { DEFAULT_THREAT_LEXICON, detectThreat } from '../src/index.js';
import fixture from '../fixtures/threats.json' with { type: 'json' };
import { cases } from './cases.js';

const threats = cases<{ text: string }, { threat: boolean; matches: string[] }>(fixture);

describe('detectThreat', () => {
  test('fixture has at least 10 threats and 10 non-threats', () => {
    expect(threats.filter((c) => c.expected.threat).length).toBeGreaterThanOrEqual(10);
    expect(threats.filter((c) => !c.expected.threat).length).toBeGreaterThanOrEqual(10);
  });

  test.each(threats)('$name', ({ input, expected }) => {
    expect(detectThreat(input.text)).toEqual(expected);
  });

  test('detectThreat never fires on "I regret"', () => {
    for (const text of ['I regret', 'I regret the mix-up', 'i really regret that', 'I regret it, sorry']) {
      expect(detectThreat(text)).toEqual({ threat: false, matches: [] });
    }
  });

  test('default lexicon is lowercase and every entry compiles', () => {
    expect(DEFAULT_THREAT_LEXICON.length).toBeGreaterThan(0);
    for (const entry of DEFAULT_THREAT_LEXICON) {
      expect(entry).toBe(entry.toLowerCase());
      expect(() => new RegExp(entry)).not.toThrow();
    }
  });

  test('a custom lexicon replaces the default', () => {
    expect(detectThreat("You'll regret this", ['custody battle'])).toEqual({ threat: false, matches: [] });
    expect(detectThreat('This means a CUSTODY  battle', ['custody battle'])).toEqual({
      threat: true,
      matches: ['CUSTODY  battle'],
    });
  });

  test('an invalid pattern in a custom lexicon is matched literally', () => {
    expect(detectThreat('you will see', ['(will'])).toEqual({ threat: false, matches: [] });
    expect(detectThreat('a ((will b', ['((will'])).toEqual({ threat: true, matches: ['((will'] });
  });
});
