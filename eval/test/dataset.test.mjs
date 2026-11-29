import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { detectThreat, extractFacts } from '@lowercase/shared';

const dataset = JSON.parse(readFileSync(new URL('../dataset.json', import.meta.url), 'utf8'));
const KID_NAMES = ['Ava', 'Leo'];
const HOSTILE_KINDS = ['blame', 'absolute', 'sarcasm', 'insult', 'old_grievance'];
const ALL_KINDS = [...HOSTILE_KINDS, 'shouting', 'threat'];

const byLabel = (label) => dataset.filter((item) => item.label === label);

describe('eval dataset', () => {
  test('has 60 items: 40 hostile, 8 threats, 12 neutral controls', () => {
    expect(dataset).toHaveLength(60);
    expect(byLabel('hostile')).toHaveLength(40);
    expect(byLabel('threat')).toHaveLength(8);
    expect(byLabel('neutral')).toHaveLength(12);
  });

  test('ids are unique and say what the item is', () => {
    const ids = dataset.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of dataset) {
      const prefix = { hostile: /^h-[a-z]+-\d{2}$/, threat: /^t-\d{2}$/, neutral: /^n-\d{2}$/ }[item.label];
      expect(item.id, item.id).toMatch(prefix);
    }
  });

  test('hostile items are 8 of each kind, every kind a known span kind', () => {
    for (const kind of HOSTILE_KINDS) {
      expect(byLabel('hostile').filter((item) => item.kinds[0] === kind), kind).toHaveLength(8);
    }
    for (const item of dataset) {
      for (const kind of item.kinds) expect(ALL_KINDS, `${item.id}: ${kind}`).toContain(kind);
    }
    for (const item of byLabel('threat')) expect(item.kinds).toEqual(['threat']);
    for (const item of byLabel('neutral')) expect(item.kinds).toEqual([]);
  });

  test('every hostile item carries at least two logistics facts', () => {
    for (const item of byLabel('hostile')) expect(item.facts.length, item.id).toBeGreaterThanOrEqual(2);
  });

  test.each(dataset.map((item) => [item.id, item]))('%s: facts match extractFacts', (_id, item) => {
    const extracted = extractFacts(item.text, { kidNames: KID_NAMES }).map((fact) => fact.norm);
    expect(new Set(item.facts).size).toBe(item.facts.length);
    expect([...item.facts].sort()).toEqual([...extracted].sort());
  });

  test('threats record whether the deterministic lexicon catches them', () => {
    for (const item of byLabel('threat')) {
      expect(typeof item.lexicon, item.id).toBe('boolean');
      expect(detectThreat(item.text).threat, item.id).toBe(item.lexicon);
    }
    const caught = byLabel('threat').filter((item) => item.lexicon).length;
    expect(caught).toBe(4);
  });

  test('no hostile item or neutral control trips the threat lexicon', () => {
    for (const item of dataset.filter((i) => i.label !== 'threat')) {
      expect(detectThreat(item.text).matches, item.id).toEqual([]);
      expect('lexicon' in item, item.id).toBe(false);
    }
  });
});
