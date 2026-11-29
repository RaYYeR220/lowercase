// Plain JSON Schema (type, properties, required, items, enum, nullable via a ["x", "null"] type pair),
// usable directly as a Prompt API responseConstraint and convertible to a Gemini responseSchema.

export const toneJsonSchema: object = {
  type: 'object',
  properties: {
    level: { type: 'string', enum: ['calm', 'tense', 'hostile', 'threat'] },
    spans: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'exact words from the message' },
          kind: {
            type: 'string',
            enum: ['blame', 'absolute', 'sarcasm', 'insult', 'old_grievance', 'threat', 'shouting'],
          },
          why: { type: 'string', description: 'one short reason' },
        },
        required: ['text', 'kind', 'why'],
      },
    },
    suggestion: {
      type: 'string',
      description: 'calmer rewrite keeping every date, time, amount, place and name; empty for threats',
    },
  },
  required: ['level', 'spans', 'suggestion'],
};

export const factsViewJsonSchema: object = {
  type: 'object',
  properties: {
    asks: { type: 'array', items: { type: 'string' } },
    deadlines: { type: 'array', items: { type: 'string' } },
    amounts: { type: 'array', items: { type: 'string' } },
    hostility: { type: 'string', enum: ['none', 'some', 'high'] },
    threat: { type: 'boolean' },
  },
  required: ['asks', 'deadlines', 'amounts', 'hostility', 'threat'],
};

export const receiptJsonSchema: object = {
  type: 'object',
  properties: {
    amount: { type: ['number', 'null'], description: 'total in currency units, e.g. 43.2' },
    currency: { type: 'string', description: 'ISO 4217 code, e.g. USD' },
    merchant: { type: ['string', 'null'] },
    date: { type: ['string', 'null'], description: 'YYYY-MM-DD' },
    category: {
      type: 'string',
      enum: ['medical', 'school', 'activities', 'clothing', 'food', 'childcare', 'other'],
    },
  },
  required: ['amount', 'currency', 'merchant', 'date', 'category'],
};
