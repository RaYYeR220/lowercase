import { afterEach, describe, expect, test } from 'vitest';
import { CODE_ALPHABET, callableOptions, normalizeCode, parseCustody, parseIsoDate, randomCode } from '../../src/common.js';

describe('callableOptions', () => {
  const saved = process.env.FUNCTIONS_EMULATOR;
  afterEach(() => {
    if (saved === undefined) delete process.env.FUNCTIONS_EMULATOR;
    else process.env.FUNCTIONS_EMULATOR = saved;
  });

  test('enforces App Check in production', () => {
    delete process.env.FUNCTIONS_EMULATOR;
    expect(callableOptions()).toEqual({ region: 'us-central1', enforceAppCheck: true });
  });

  test('does not enforce App Check in the emulator', () => {
    process.env.FUNCTIONS_EMULATOR = 'true';
    expect(callableOptions()).toEqual({ region: 'us-central1', enforceAppCheck: false });
  });
});

describe('codes', () => {
  test('random codes are 6 characters from the unambiguous alphabet', () => {
    expect(CODE_ALPHABET).toBe('ABCDEFGHJKLMNPQRSTUVWXYZ23456789');
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const c = randomCode();
      expect(c).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
      seen.add(c);
    }
    expect(seen.size).toBeGreaterThan(495);
  });

  test.each([
    [' abc234 ', 'ABC234'],
    ['ABC234', 'ABC234'],
    ['ABC23O', null],
    ['ABC2341', null],
    ['', null],
    [42, null],
  ])('normalizeCode(%j) -> %j', (input, expected) => {
    expect(normalizeCode(input)).toBe(expected);
  });
});

describe('dates and custody', () => {
  test('parseIsoDate accepts real dates only', () => {
    expect(parseIsoDate('2026-11-30')?.toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(parseIsoDate('2026-02-30')).toBeNull();
    expect(parseIsoDate('2026-1-3')).toBeNull();
    expect(parseIsoDate(20261130)).toBeNull();
  });

  test('parseCustody keeps a valid custody and rejects a non-Monday anchor', () => {
    const c = { pattern: 'alt-week', anchor: '2026-11-30', first: 'b', handoffTime: '07:30' };
    expect(parseCustody({ ...c, extra: 'dropped' })).toEqual(c);
    expect(() => parseCustody({ ...c, anchor: '2026-11-29' })).toThrow(/Monday/);
    expect(() => parseCustody({ ...c, handoffTime: '7:30' })).toThrow(/HH:MM/);
    expect(() => parseCustody({ ...c, first: 'c' })).toThrow(/first/);
  });
});
