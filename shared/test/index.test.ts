import { describe, expect, test } from 'vitest';
import * as shared from '../src/index.js';
import { factsViewJsonSchema, receiptJsonSchema, toneJsonSchema } from '../src/index.js';

type Schema = {
  type: string;
  properties: Record<string, { type: string | string[]; enum?: string[]; items?: Schema }>;
  required: string[];
};

describe('public API', () => {
  test('exports exactly the planned runtime names', () => {
    expect(Object.keys(shared).sort()).toEqual(
      [
        'DEFAULT_THREAT_LEXICON',
        'GENESIS_HASH',
        'balance',
        'canonicalMessage',
        'chainHash',
        'detectThreat',
        'extractFacts',
        'factsViewJsonSchema',
        'gateSuggestion',
        'locateSpans',
        'monthGrid',
        'ownerOn',
        'receiptJsonSchema',
        'ruleTone',
        'splitExpense',
        'toneJsonSchema',
      ].sort(),
    );
  });
});

describe('JSON schemas', () => {
  test('tone schema matches ToneResult', () => {
    const schema = toneJsonSchema as Schema;
    expect(schema.type).toBe('object');
    expect(schema.required).toEqual(['level', 'spans', 'suggestion']);
    expect(schema.properties.level?.enum).toEqual(['calm', 'tense', 'hostile', 'threat']);
    const span = schema.properties.spans?.items;
    expect(span?.required).toEqual(['text', 'kind', 'why']);
    expect(span?.properties.kind?.enum).toEqual(['blame', 'absolute', 'sarcasm', 'insult', 'old_grievance', 'threat', 'shouting']);
  });

  test('facts view schema matches FactsView', () => {
    const schema = factsViewJsonSchema as Schema;
    expect(schema.required).toEqual(['asks', 'deadlines', 'amounts', 'hostility', 'threat']);
    expect(schema.properties.hostility?.enum).toEqual(['none', 'some', 'high']);
    expect(schema.properties.threat?.type).toBe('boolean');
  });

  test('receipt schema matches ReceiptResult', () => {
    const schema = receiptJsonSchema as Schema;
    expect(schema.required).toEqual(['amount', 'currency', 'merchant', 'date', 'category']);
    expect(schema.properties.amount?.type).toEqual(['number', 'null']);
    expect(schema.properties.category?.enum).toEqual(['medical', 'school', 'activities', 'clothing', 'food', 'childcare', 'other']);
  });

  test('schemas are plain JSON', () => {
    for (const schema of [toneJsonSchema, factsViewJsonSchema, receiptJsonSchema]) {
      expect(JSON.parse(JSON.stringify(schema))).toEqual(schema);
    }
  });
});
