import { useEffect, useMemo, useState } from 'react';
import type { Override, Seat } from '@lowercase/shared';
import { watchExpenses, watchFamily, watchMessages, watchProposals } from '../data/api';
import type { Expense, Family, Message, Proposal } from '../data/types';

export interface FamilyData {
  family: Family | null;
  loading: boolean;
  messages: Message[];
  proposals: Proposal[];
  expenses: Expense[];
  mySeat: Seat | null;
  otherSeat: Seat | null;
  /** True in a demo family whose seat b is still played by the bot (driven from this client). */
  drivesBot: boolean;
  kidNames: string[];
  /** Accepted swaps as schedule overrides: the giver's day goes to the other parent and vice versa. */
  overrides: Override[];
  /** A listener failed (e.g. permission denied after giving a seat back). */
  error: string | null;
}

export function useFamilyData(fid: string | null, uid: string | null): FamilyData {
  const [family, setFamily] = useState<Family | null>(null);
  const [loading, setLoading] = useState(true);
  const [messages, setMessages] = useState<Message[]>([]);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!fid || !uid) return;
    setLoading(true);
    setError(null);
    const fail = (e: Error) => {
      setError(e.message);
      setLoading(false);
    };
    const offs = [
      watchFamily(
        fid,
        (f) => {
          setFamily(f);
          setLoading(false);
        },
        fail,
      ),
      watchMessages(fid, setMessages, fail),
      watchProposals(fid, setProposals, fail),
      watchExpenses(fid, setExpenses, fail),
    ];
    return () => offs.forEach((off) => off());
  }, [fid, uid]);

  return useMemo(() => {
    const mySeat: Seat | null = !family || !uid ? null : family.seats.a === uid ? 'a' : family.seats.b === uid ? 'b' : null;
    const otherSeat: Seat | null = mySeat ? (mySeat === 'a' ? 'b' : 'a') : null;
    const overrides: Override[] = proposals
      .filter((p) => p.type === 'swap' && p.status === 'accepted' && p.payload.give && p.payload.take)
      .flatMap((p) => [
        { date: p.payload.give!, owner: p.proposedBy === 'a' ? 'b' : 'a' },
        { date: p.payload.take!, owner: p.proposedBy },
      ]);
    return {
      family,
      loading: Boolean(fid) && loading,
      messages,
      proposals,
      expenses,
      mySeat,
      otherSeat,
      drivesBot: Boolean(family?.demo && family.seats.b === 'bot' && mySeat === 'a'),
      kidNames: family?.children.map((c) => c.name) ?? [],
      overrides,
      error,
    };
  }, [family, loading, fid, uid, messages, proposals, expenses, error]);
}
