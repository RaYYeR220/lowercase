import { describe, expect, test } from 'vitest';
import { locateSpans, type LocatedSpan, type ToneSpan } from '../src/index.js';
import fixture from '../fixtures/spans.json' with { type: 'json' };
import { cases } from './cases.js';

const spans = cases<{ text: string; spans: ToneSpan[] }, LocatedSpan[]>(fixture);

describe('locateSpans', () => {
  test.each(spans)('$name', ({ input, expected }) => {
    expect(locateSpans(input.text, input.spans)).toEqual(expected);
  });

  test('locateSpans drops spans absent from text', () => {
    const located = locateSpans('Can you pick up Leo at 6pm?', [
      { text: 'you always', kind: 'absolute', why: 'absolute' },
      { text: 'pick up Leo', kind: 'blame', why: 'present' },
      { text: 'Leo at 7pm', kind: 'blame', why: 'altered by the model' },
    ]);
    expect(located).toEqual([{ text: 'pick up Leo', kind: 'blame', why: 'present', start: 8, end: 19 }]);
  });
});
