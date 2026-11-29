import { describe, expect, test } from 'vitest';
import { MAX_CODE_FAILS_PER_HOUR, hourKey, storedCount, windowCount } from '../../src/limits.js';

describe('hourKey', () => {
  test('is the UTC hour as YYYY-MM-DDTHH', () => {
    expect(hourKey(new Date('2026-11-29T23:59:59.999Z'))).toBe('2026-11-29T23');
    expect(hourKey(new Date('2026-11-30T00:00:00Z'))).toBe('2026-11-30T00');
    expect(hourKey(new Date('2026-11-30T03:15:00+05:00'))).toBe('2026-11-29T22');
  });
});

describe('storedCount', () => {
  test.each([
    [3, 3],
    [0, 0],
    [-2, 0],
    [1.5, 0],
    ['4', 0],
    [undefined, 0],
    [Number.NaN, 0],
  ])('%s counts as %s', (v, expected) => {
    expect(storedCount(v)).toBe(expected);
  });
});

describe('windowCount', () => {
  test('the count of the current window', () => {
    expect(windowCount({ day: '2026-11-29', count: 4 }, 'day', '2026-11-29')).toBe(4);
    expect(windowCount({ hour: '2026-11-29T06', count: 7 }, 'hour', '2026-11-29T06')).toBe(7);
  });

  test('an earlier window starts over at zero', () => {
    expect(windowCount({ day: '2026-11-28', count: 5 }, 'day', '2026-11-29')).toBe(0);
    expect(windowCount({ hour: '2026-11-29T05', count: 10 }, 'hour', '2026-11-29T06')).toBe(0);
  });

  test('missing or malformed counters are zero', () => {
    expect(windowCount(undefined, 'day', '2026-11-29')).toBe(0);
    expect(windowCount('5', 'day', '2026-11-29')).toBe(0);
    expect(windowCount({ day: '2026-11-29' }, 'day', '2026-11-29')).toBe(0);
    expect(windowCount({ day: '2026-11-29', count: 'lots' }, 'day', '2026-11-29')).toBe(0);
    expect(windowCount({ hour: '2026-11-29', count: 3 }, 'day', '2026-11-29')).toBe(0);
  });
});

test('the wrong-code budget is 10 per hour', () => {
  expect(MAX_CODE_FAILS_PER_HOUR).toBe(10);
});
