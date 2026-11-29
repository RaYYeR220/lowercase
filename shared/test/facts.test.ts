import { describe, expect, test } from 'vitest';
import { extractFacts, type Fact } from '../src/index.js';
import fixture from '../fixtures/facts.json' with { type: 'json' };
import { cases } from './cases.js';

const facts = cases<{ text: string; kidNames?: string[] }, Fact[]>(fixture);

describe('extractFacts', () => {
  test('fixture has the minimum number of cases', () => {
    expect(facts.length).toBeGreaterThanOrEqual(25);
  });

  test.each(facts)('$name', ({ input, expected }) => {
    expect(extractFacts(input.text, { kidNames: input.kidNames })).toEqual(expected);
  });

  test('works without a context', () => {
    expect(extractFacts('Fri at 6pm')).toEqual([
      { kind: 'weekday', raw: 'Fri', norm: 'fri' },
      { kind: 'time', raw: '6pm', norm: '18:00' },
    ]);
  });

  test('empty text has no facts', () => {
    expect(extractFacts('')).toEqual([]);
  });
});
