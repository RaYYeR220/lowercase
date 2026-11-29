import type { Timestamp } from 'firebase/firestore';
import type { Custody, ExpenseCategory, Seat } from '@lowercase/shared';

export interface Family {
  id: string;
  seats: { a: string; b?: string };
  memberUids: string[];
  names: { a: string; b?: string };
  children: { name: string; birthYear: number }[];
  split: { a: number; b: number };
  custody: Custody;
  demo: boolean;
  expiresAt?: Timestamp;
  chainHead?: { seq: number; hash: string };
  seatClaim?: { code: string; expiresAt: Timestamp };
}

/** Who gave the final reading before Send; DEVICE_THEN_CLOUD = Gemini Nano flagged it and the cloud model had the last word. */
export type CheckedBy = 'ON_DEVICE' | 'IN_CLOUD' | 'DEVICE_THEN_CLOUD' | 'RULES' | 'NONE';

export interface Message {
  id: string;
  authorSeat: Seat;
  authorUid: string;
  kind: 'text' | 'swap' | 'expense' | 'system';
  text: string;
  refId?: string | null;
  createdAt: Timestamp | null;
  assist: 'none' | 'accepted' | 'edited';
  checkedBy: CheckedBy;
  integrity?: { seq: number; hash: string; prevHash: string };
}

export interface Proposal {
  id: string;
  type: 'swap' | 'event';
  proposedBy: Seat;
  payload: { give?: string; take?: string; title?: string; date?: string; time?: string; child?: string; note?: string };
  status: 'proposed' | 'accepted' | 'declined';
  decidedBy?: Seat;
  createdAt: Timestamp | null;
  decidedAt?: Timestamp | null;
}

export interface Expense {
  id: string;
  paidBy: Seat;
  amountCents: number;
  currency: 'USD';
  merchant: string;
  date: string;
  category: ExpenseCategory;
  status: 'requested' | 'paid';
  extractedBy: 'ON_DEVICE' | 'IN_CLOUD' | 'MANUAL';
  createdAt: Timestamp | null;
}
