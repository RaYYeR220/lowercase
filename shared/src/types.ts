export type Seat = 'a' | 'b';

export type ToneLevel = 'calm' | 'tense' | 'hostile' | 'threat';

export type SpanKind = 'blame' | 'absolute' | 'sarcasm' | 'insult' | 'old_grievance' | 'threat' | 'shouting';

export interface ToneSpan {
  text: string;
  kind: SpanKind;
  why: string;
}

export interface ToneResult {
  level: ToneLevel;
  spans: ToneSpan[];
  suggestion: string;
}

export interface LocatedSpan extends ToneSpan {
  start: number;
  end: number;
}

export interface FactsView {
  asks: string[];
  deadlines: string[];
  amounts: string[];
  hostility: 'none' | 'some' | 'high';
  threat: boolean;
}

export type ExpenseCategory = 'medical' | 'school' | 'activities' | 'clothing' | 'food' | 'childcare' | 'other';

export interface ReceiptResult {
  amount: number | null;
  currency: string;
  merchant: string | null;
  date: string | null;
  category: ExpenseCategory;
}

export interface Fact {
  kind: 'weekday' | 'date' | 'time' | 'money' | 'name' | 'place';
  raw: string;
  norm: string;
}

export interface Custody {
  pattern: '2-2-3' | 'alt-week' | 'eow';
  anchor: string;
  first: Seat;
  handoffTime: string;
}

/** A day whose owner was changed by an accepted swap. */
export interface Override {
  date: string;
  owner: Seat;
}
