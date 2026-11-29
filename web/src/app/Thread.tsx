import { useEffect, useRef, useState } from 'react';
import { detectThreat, ruleTone, type FactsView as FactsViewData, type Seat } from '@lowercase/shared';
import { readFactsView } from '../ai/features/factsView';
import { threatLexicon } from '../ai/features/lexicon';
import type { Source } from '../ai/types';
import type { Expense, Family, Message, Proposal } from '../data/types';
import { AIChip } from './Chips';
import { Lock } from './Composer';

const factsCache = new Map<string, { data: FactsViewData; source: Source; latencyMs: number; model: string }>();

function needsShield(m: Message): boolean {
  if (m.kind !== 'text') return false;
  const level = ruleTone(m.text).level;
  return level === 'hostile' || level === 'tense' || detectThreat(m.text, threatLexicon()).threat;
}

function time(m: Message): string {
  if (!m.createdAt) return 'sending…';
  const d = m.createdAt.toDate();
  return d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** An incoming hard message, read as facts first. Threats are never summarised: they show in full. */
function IncomingFacts({ m }: { m: Message }) {
  const cached = factsCache.get(m.id);
  const [r, setR] = useState(cached ?? null);
  const [showOriginal, setShowOriginal] = useState(false);
  const isThreat = detectThreat(m.text, threatLexicon()).threat || r?.data.threat;

  useEffect(() => {
    if (cached) return;
    let alive = true;
    void readFactsView(m.text).then((res) => {
      if (!alive || !res.data) return;
      const v = { data: res.data, source: res.source, latencyMs: res.latencyMs, model: res.model };
      factsCache.set(m.id, v);
      setR(v);
    });
    return () => {
      alive = false;
    };
  }, [m.id, m.text, cached]);

  if (isThreat) {
    return (
      <div className="bubble-threat">
        <span className="threat-flag">threat · shown as written</span>
        <p>{m.text}</p>
        <span className="hint">Saved in the record. Export it for your lawyer from the Record tab.</span>
      </div>
    );
  }
  return (
    <div className="facts-view">
      <div className="facts-view-head">
        <span>Facts first</span>
        {r ? <AIChip source={r.source} latencyMs={r.latencyMs} model={r.model} /> : <span className="chip chip-pending">reading…</span>}
      </div>
      {r && (
        <dl>
          {r.data.asks.length > 0 && (
            <>
              <dt>Asks</dt>
              <dd>{r.data.asks.join(' · ')}</dd>
            </>
          )}
          {r.data.deadlines.length > 0 && (
            <>
              <dt>By</dt>
              <dd>{r.data.deadlines.join(' · ')}</dd>
            </>
          )}
          {r.data.amounts.length > 0 && (
            <>
              <dt>Amount</dt>
              <dd>{r.data.amounts.join(' · ')}</dd>
            </>
          )}
          {r.data.asks.length + r.data.deadlines.length + r.data.amounts.length === 0 && <dd className="muted">No practical ask in this one.</dd>}
        </dl>
      )}
      <button className="btn btn-link" aria-expanded={showOriginal} onClick={() => setShowOriginal((v) => !v)}>
        {showOriginal ? 'Hide original' : 'Show original'}
      </button>
      {showOriginal && <p className="original">{m.text}</p>}
    </div>
  );
}

function ProposalCard({ p, mySeat, names, onDecide }: { p: Proposal; mySeat: Seat; names: Record<Seat, string>; onDecide: (p: Proposal, accept: boolean) => void }) {
  const mine = p.proposedBy === mySeat;
  const what =
    p.type === 'swap'
      ? `${names[p.proposedBy]} gives ${p.payload.give} and takes ${p.payload.take}`
      : `${p.payload.title} on ${p.payload.date}${p.payload.time ? ` at ${p.payload.time}` : ''}${p.payload.child ? ` (${p.payload.child})` : ''}`;
  return (
    <div className={`card card-${p.status}`}>
      <span className="card-kind">{p.type === 'swap' ? 'Swap request' : 'Event'}</span>
      <p>{what}</p>
      {p.payload.note && <p className="muted">“{p.payload.note}”</p>}
      {p.status === 'proposed' && !mine && (
        <div className="row">
          <button className="btn btn-primary" onClick={() => onDecide(p, true)}>
            Accept
          </button>
          <button className="btn btn-ghost" onClick={() => onDecide(p, false)}>
            Decline
          </button>
        </div>
      )}
      {p.status === 'proposed' && mine && <span className="muted">waiting for {names[mySeat === 'a' ? 'b' : 'a']}</span>}
      {p.status !== 'proposed' && <span className={`status status-${p.status}`}>{p.status}</span>}
    </div>
  );
}

function ExpenseCard({ e, mySeat, names, split, onPaid }: { e: Expense; mySeat: Seat; names: Record<Seat, string>; split: { a: number; b: number }; onPaid: (e: Expense) => void }) {
  const other: Seat = e.paidBy === 'a' ? 'b' : 'a';
  const owed = Math.round((e.amountCents * split[other]) / 100);
  return (
    <div className={`card card-${e.status}`}>
      <span className="card-kind">Expense</span>
      <p>
        {e.merchant} · <b>${(e.amountCents / 100).toFixed(2)}</b> paid by {names[e.paidBy]} on {e.date}
      </p>
      <p className="muted">
        {names[other]}’s share ({split[other]}%): ${(owed / 100).toFixed(2)}
      </p>
      {e.status === 'requested' && mySeat === other && (
        <button className="btn btn-primary" onClick={() => onPaid(e)}>
          Mark paid
        </button>
      )}
      {e.status === 'paid' && <span className="status status-accepted">paid</span>}
    </div>
  );
}

export function Thread(props: {
  family: Family;
  messages: Message[];
  proposals: Proposal[];
  expenses: Expense[];
  mySeat: Seat;
  onDecide: (p: Proposal, accept: boolean) => void;
  onPaid: (e: Expense) => void;
}) {
  const { family, messages, mySeat } = props;
  const names: Record<Seat, string> = { a: family.names.a, b: family.names.b ?? 'Co-parent' };
  const root = useRef<HTMLDivElement>(null);
  // Stay at the newest message while the reader is at the bottom of the page; the composer sits below the
  // thread, so the page bottom is the only place where nothing is hidden behind it.
  const pinned = useRef(true);
  useEffect(() => {
    const onScroll = () => {
      const d = document.documentElement;
      pinned.current = d.scrollHeight - (d.scrollTop + window.innerHeight) < 120;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    // Facts cards fill in after the model answers; keep the bottom in view as they grow.
    const ro = new ResizeObserver(() => {
      if (pinned.current) window.scrollTo({ top: document.documentElement.scrollHeight });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    pinned.current = true;
    window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [messages.length]);

  return (
    <div className="thread" ref={root}>
      {messages.map((m) => {
        const mine = m.authorSeat === mySeat;
        const proposal = m.kind === 'swap' ? props.proposals.find((p) => p.id === m.refId) : undefined;
        const expense = m.kind === 'expense' ? props.expenses.find((x) => x.id === m.refId) : undefined;
        return (
          <div key={m.id} className={`msg ${mine ? 'msg-mine' : 'msg-theirs'}`}>
            <div className="msg-meta">
              <span>{names[m.authorSeat]}</span>
              <span>{time(m)}</span>
              {m.assist !== 'none' && <span className="tag">{m.assist === 'accepted' ? 'suggested wording' : 'suggested, edited'}</span>}
              {m.checkedBy !== 'NONE' && mine && <span className="tag">checked · {m.checkedBy === 'ON_DEVICE' ? 'on device' : m.checkedBy === 'IN_CLOUD' ? 'cloud' : m.checkedBy === 'DEVICE_THEN_CLOUD' ? 'on device → cloud' : 'rules'}</span>}
              {m.integrity && (
                <span className="tag mono" title={m.integrity.hash}>
                  <Lock /> #{m.integrity.seq}
                </span>
              )}
            </div>
            {!mine && needsShield(m) ? <IncomingFacts m={m} /> : <p className="bubble">{m.text}</p>}
            {proposal && <ProposalCard p={proposal} mySeat={mySeat} names={names} onDecide={props.onDecide} />}
            {expense && <ExpenseCard e={expense} mySeat={mySeat} names={names} split={family.split} onPaid={props.onPaid} />}
          </div>
        );
      })}
    </div>
  );
}
