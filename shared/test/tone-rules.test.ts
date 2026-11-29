import { describe, expect, test } from 'vitest';
import { ruleTone, type LocatedSpan, type ToneLevel } from '../src/index.js';
import fixture from '../fixtures/tone-rules.json' with { type: 'json' };
import { cases } from './cases.js';

type Expected = { level: ToneLevel; spans: Omit<LocatedSpan, 'why'>[] };
const tone = cases<{ text: string }, Expected>(fixture);

const project = (spans: LocatedSpan[]) => spans.map(({ text, kind, start, end }) => ({ text, kind, start, end }));

describe('ruleTone', () => {
  test('fixture has the minimum number of cases', () => {
    expect(tone.length).toBeGreaterThanOrEqual(15);
  });

  test.each(tone)('$name', ({ input, expected }) => {
    const result = ruleTone(input.text);
    expect({ level: result.level, spans: project(result.spans) }).toEqual(expected);
  });

  test('ruleTone flags ALL CAPS words ≥4 letters as shouting', () => {
    expect(project(ruleTone('pick them up NOW please').spans)).toEqual([]);
    expect(project(ruleTone('pick them up TODAY please').spans)).toEqual([
      { text: 'TODAY', kind: 'shouting', start: 13, end: 18 },
    ]);
    expect(ruleTone('pick them up TODAY please').level).toBe('tense');
  });

  test('offsets point at the span text and every span has a reason', () => {
    for (const { input } of tone) {
      for (const span of ruleTone(input.text).spans) {
        expect(input.text.slice(span.start, span.end)).toBe(span.text);
        expect(span.why.length).toBeGreaterThan(0);
      }
    }
  });

  test('empty text is calm', () => {
    expect(ruleTone('')).toEqual({ level: 'calm', spans: [] });
  });
});
