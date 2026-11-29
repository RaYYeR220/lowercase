import { describe, expect, test } from 'vitest';
import { gateSuggestion, type Fact } from '../src/index.js';
import fixture from '../fixtures/gate.json' with { type: 'json' };
import { cases } from './cases.js';

const gate = cases<
  { draft: string; suggestion: string; kidNames?: string[] },
  { ok: boolean; missing: Pick<Fact, 'kind' | 'norm'>[] }
>(fixture);

describe('gateSuggestion', () => {
  test('fixture has the minimum number of cases', () => {
    expect(gate.length).toBeGreaterThanOrEqual(15);
  });

  test.each(gate)('$name', ({ input, expected }) => {
    const result = gateSuggestion(input.draft, input.suggestion, { kidNames: input.kidNames });
    expect({
      ok: result.ok,
      missing: result.missing.map(({ kind, norm }) => ({ kind, norm })),
    }).toEqual(expected);
  });

  test('gate rejects when suggestion empty', () => {
    expect(gateSuggestion('Pick up at 6pm', '').ok).toBe(false);
    expect(gateSuggestion('ok', '').ok).toBe(false);
  });

  test('missing facts carry the raw draft text', () => {
    const { missing } = gateSuggestion('$43.20 for the inhaler', 'Please send your share.');
    expect(missing).toEqual([{ kind: 'money', raw: '$43.20', norm: '4320' }]);
  });
});
