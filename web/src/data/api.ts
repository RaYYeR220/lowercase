import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import type { Custody, Seat } from '@lowercase/shared';
import { db, functions } from '../firebase';
import type { ProposalDraft } from '../ai/types';
import type { CheckedBy, Expense, Family, Message, Proposal } from './types';

// ---------- callables (server-side writes) ----------

function call<I, O>(name: string) {
  const fn = httpsCallable<I, O>(functions, name, { limitedUseAppCheckTokens: true });
  return async (input: I): Promise<O> => (await fn(input)).data;
}

export const createFamily = call<
  { names: { a: string }; children: { name: string; birthYear: number }[]; split: { a: number; b: number }; custody: Custody },
  { fid: string; inviteCode: string }
>('createFamily');
export const joinFamily = call<{ code: string; name: string }, { fid: string }>('joinFamily');
export const createDemoFamily = call<Record<string, never>, { fid: string; seatCode: string }>('createDemoFamily');
export const claimSeat = call<{ code: string }, { fid: string; seat: Seat }>('claimSeat');
export const releaseSeat = call<{ fid: string }, { ok: boolean }>('releaseSeat');
export const deleteFamily = call<{ fid: string }, { ok: boolean }>('deleteFamily');

// ---------- live reads ----------

/** `null` means the family no longer exists; listener failures go to `onError` instead. */
export function watchFamily(fid: string, cb: (f: Family | null) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    doc(db, 'families', fid),
    (snap) => cb(snap.exists() ? ({ id: snap.id, ...snap.data() } as Family) : null),
    onError,
  );
}

function watchList<T>(fid: string, sub: string, cb: (items: T[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'families', fid, sub), orderBy('createdAt', 'asc')),
    { includeMetadataChanges: false },
    (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }) as T)),
    onError,
  );
}

export const watchMessages = (fid: string, cb: (m: Message[]) => void, onError: (e: Error) => void) => watchList<Message>(fid, 'messages', cb, onError);
export const watchProposals = (fid: string, cb: (p: Proposal[]) => void, onError: (e: Error) => void) => watchList<Proposal>(fid, 'proposals', cb, onError);
export const watchExpenses = (fid: string, cb: (e: Expense[]) => void, onError: (e: Error) => void) => watchList<Expense>(fid, 'expenses', cb, onError);

// ---------- client writes (shape enforced by security rules) ----------

export async function sendMessage(
  fid: string,
  m: { text: string; assist: Message['assist']; checkedBy: CheckedBy; asSeat: Seat; asBot?: boolean; kind?: 'text' | 'swap' | 'expense'; refId?: string },
  myUid: string,
): Promise<void> {
  await addDoc(collection(db, 'families', fid, 'messages'), {
    authorSeat: m.asSeat,
    authorUid: m.asBot ? 'bot' : myUid,
    kind: m.kind ?? 'text',
    text: m.text,
    ...(m.refId ? { refId: m.refId } : {}),
    createdAt: serverTimestamp(),
    assist: m.assist,
    checkedBy: m.checkedBy,
  });
}

export async function proposeChange(fid: string, d: ProposalDraft, asSeat: Seat): Promise<string> {
  const ref = await addDoc(collection(db, 'families', fid, 'proposals'), {
    type: d.type,
    proposedBy: asSeat,
    payload: d.payload,
    status: 'proposed',
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

export async function decideProposal(fid: string, pid: string, accept: boolean, asSeat: Seat): Promise<void> {
  await updateDoc(doc(db, 'families', fid, 'proposals', pid), {
    status: accept ? 'accepted' : 'declined',
    decidedBy: asSeat,
    decidedAt: serverTimestamp(),
  });
}

export async function addExpense(
  fid: string,
  e: Pick<Expense, 'paidBy' | 'amountCents' | 'merchant' | 'date' | 'category' | 'extractedBy'>,
): Promise<string> {
  const ref = await addDoc(collection(db, 'families', fid, 'expenses'), {
    ...e,
    currency: 'USD',
    status: 'requested',
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

export async function markPaid(fid: string, xid: string): Promise<void> {
  await updateDoc(doc(db, 'families', fid, 'expenses', xid), { status: 'paid' });
}
