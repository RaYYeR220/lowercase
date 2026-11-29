import { useMemo, useState } from 'react';
import { monthGrid, type Override, type Seat } from '@lowercase/shared';
import { askCalendar } from '../ai/features/calendar';
import { cloudBlocked } from '../ai/router';
import type { ProposalDraft } from '../ai/types';
import type { Family, Proposal } from '../data/types';
import { AIChip } from './Chips';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function Calendar(props: {
  family: Family;
  mySeat: Seat;
  overrides: Override[];
  proposals: Proposal[];
  kidNames: string[];
  onPropose: (d: ProposalDraft) => Promise<void>;
}) {
  const { family, mySeat } = props;
  const names: Record<Seat, string> = { a: family.names.a, b: family.names.b ?? 'Co-parent' };
  const [cursor, setCursor] = useState(() => {
    const t = today();
    return { y: Number(t.slice(0, 4)), m: Number(t.slice(5, 7)) };
  });
  const grid = useMemo(() => monthGrid(cursor.y, cursor.m, family.custody, props.overrides), [cursor, family.custody, props.overrides]);
  const lead = (new Date(`${grid[0].date}T00:00:00Z`).getUTCDay() + 6) % 7;
  const events = props.proposals.filter((p) => p.type === 'event' && p.status === 'accepted');
  const pendingSwaps = new Set(props.proposals.filter((p) => p.type === 'swap' && p.status === 'proposed').flatMap((p) => [p.payload.give, p.payload.take]));

  const [q, setQ] = useState('');
  const [answer, setAnswer] = useState<{ text: string; source: 'ON_DEVICE' | 'IN_CLOUD' | 'RULES'; ms: number; model: string; n: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const [give, setGive] = useState('');
  const [take, setTake] = useState('');
  const blocked = cloudBlocked();

  async function ask() {
    if (!q.trim()) return;
    setAsking(true);
    const r = await askCalendar(q, {
      custody: family.custody,
      overrides: props.overrides,
      today: today(),
      me: mySeat,
      names,
      kidNames: props.kidNames,
    });
    for (const d of r.data?.proposals ?? []) await props.onPropose(d);
    setAnswer({ text: r.data?.answer || r.note || 'No answer.', source: r.source, ms: r.latencyMs, model: r.model, n: r.data?.proposals.length ?? 0 });
    setAsking(false);
    setQ('');
  }

  const monthName = new Date(Date.UTC(cursor.y, cursor.m - 1, 1)).toLocaleString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return (
    <div className="calendar">
      <div className="cal-head">
        <button className="btn btn-ghost" aria-label="Previous month" onClick={() => setCursor((c) => (c.m === 1 ? { y: c.y - 1, m: 12 } : { y: c.y, m: c.m - 1 }))}>
          ‹
        </button>
        <h3>{monthName}</h3>
        <button className="btn btn-ghost" aria-label="Next month" onClick={() => setCursor((c) => (c.m === 12 ? { y: c.y + 1, m: 1 } : { y: c.y, m: c.m + 1 }))}>
          ›
        </button>
        <span className="legend">
          <i className="seat-a" /> {names.a} <i className="seat-b" /> {names.b} · handoffs at {family.custody.handoffTime}
        </span>
      </div>
      <div className="cal-grid">
        {WEEKDAYS.map((d) => (
          <span key={d} className="cal-wd">
            {d}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`pad-${i}`} />
        ))}
        {grid.map((d) => (
          <div key={d.date} className={`cal-day seat-${d.owner}${d.date === today() ? ' is-today' : ''}${pendingSwaps.has(d.date) ? ' is-pending' : ''}`}>
            <span className="n">{Number(d.date.slice(8))}</span>
            {d.handoff && <span className="handoff" title={`handoff ${family.custody.handoffTime}`} />}
            {events
              .filter((e) => e.payload.date === d.date)
              .map((e) => (
                <span key={e.id} className="ev">
                  {e.payload.title}
                </span>
              ))}
          </div>
        ))}
      </div>

      <div className="cal-ask">
        <label htmlFor="cal-q">Ask the calendar</label>
        <div className="row">
          <input
            id="cal-q"
            value={q}
            disabled={Boolean(blocked) || asking}
            placeholder={blocked ? `Unavailable: ${blocked}. Use the form below.` : 'e.g. Can I swap my Dec 5 weekend for Dec 12?'}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void ask()}
          />
          <button className="btn btn-primary" disabled={Boolean(blocked) || asking || !q.trim()} onClick={() => void ask()}>
            {asking ? 'Asking…' : 'Ask'}
          </button>
        </div>
        {answer && (
          <p className="cal-answer">
            {answer.text} {answer.n > 0 && <b>{answer.n === 1 ? 'Proposal sent for approval.' : `${answer.n} proposals sent for approval.`}</b>}{' '}
            <AIChip source={answer.source} latencyMs={answer.ms} model={answer.model} />
          </p>
        )}
        <p className="hint">Uses the cloud with function calling. The calendar only changes when the other parent accepts.</p>
      </div>

      <form
        className="cal-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (give && take) void props.onPropose({ type: 'swap', payload: { give, take } }).then(() => (setGive(''), setTake('')));
        }}
      >
        <span>Swap without AI:</span>
        <label>
          I give <input type="date" value={give} onChange={(e) => setGive(e.target.value)} required />
        </label>
        <label>
          I take <input type="date" value={take} onChange={(e) => setTake(e.target.value)} required />
        </label>
        <button className="btn">Propose</button>
      </form>
    </div>
  );
}
