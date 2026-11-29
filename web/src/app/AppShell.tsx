import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { Seat } from '@lowercase/shared';
import { startReplyChat } from '../ai/features/reply';
import { cloudBlocked } from '../ai/router';
import type { ProposalDraft, Source } from '../ai/types';
import { addExpense, decideProposal, deleteFamily, markPaid, proposeChange, releaseSeat, sendMessage } from '../data/api';
import type { Expense, Message, Proposal } from '../data/types';
import { botAnswer, botDecide, botSettle } from './botDriver';
import { Calendar } from './Calendar';
import { AIChip, DeviceChip } from './Chips';
import { Composer } from './Composer';
import { Expenses } from './Expenses';
import { useConfigVersion, useDeviceStatus, useOnline, useWarmUp } from './hooks';
import { CooldownCallModal, SafetySheet, SeatQr } from './Modals';
import { RecordTab } from './RecordTab';
import { currentFid, demoSeatCode, forgetFamily, useUser } from './session';
import { Thread } from './Thread';
import { UnderTheHood } from './UnderTheHood';
import { useFamilyData } from './useFamilyData';

type Tab = 'thread' | 'calendar' | 'expenses' | 'record';

function ReplyHelper({ messages, me, names }: { messages: Message[]; me: Seat; names: { a: string; b: string } }) {
  const chat = useMemo(
    () => startReplyChat(messages.filter((m) => m.kind === 'text').map((m) => ({ seat: m.authorSeat, text: m.text })), me, names),
    // A new chat per opening; the thread is captured when the helper opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [log, setLog] = useState<{ who: 'me' | 'ai'; text: string; source?: Source; ms?: number; model?: string }[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  async function ask() {
    if (!q.trim()) return;
    const text = q;
    setQ('');
    setLog((l) => [...l, { who: 'me', text }]);
    setBusy(true);
    const r = await chat.send(text);
    setLog((l) => [...l, { who: 'ai', text: r.data ?? r.note ?? 'No answer right now.', source: r.source, ms: r.latencyMs, model: r.model }]);
    setBusy(false);
  }
  return (
    <div className="helper">
      <p className="hint">Private to you. Multi-turn help runs in the cloud; offline you get one on-device answer.</p>
      <ol>
        {log.map((l, i) => (
          <li key={i} className={`helper-${l.who}`}>
            <p>{l.text}</p>
            {l.who === 'ai' && <AIChip source={l.source ?? null} latencyMs={l.ms} model={l.model} />}
          </li>
        ))}
      </ol>
      <div className="row">
        <input value={q} placeholder="What do I say about Friday?" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void ask()} />
        <button className="btn" disabled={busy || !q.trim()} onClick={() => void ask()}>
          {busy ? '…' : 'Ask'}
        </button>
      </div>
    </div>
  );
}

export function AppShell() {
  const nav = useNavigate();
  const { user, ready } = useUser();
  const fid = currentFid();
  const data = useFamilyData(fid, user?.uid ?? null);
  const status = useDeviceStatus();
  const warm = useWarmUp();
  const online = useOnline();
  useConfigVersion();
  const [tab, setTab] = useState<Tab>('thread');
  const [drawer, setDrawer] = useState(false);
  const [helper, setHelper] = useState(false);
  const [cooldown, setCooldown] = useState<string | null>(null);
  const [safety, setSafety] = useState(false);
  const [qr, setQr] = useState(false);
  const handled = useRef(new Set<string>());

  useEffect(() => {
    if (ready && (!user || !fid)) nav('/', { replace: true });
  }, [ready, user, fid, nav]);
  useEffect(() => {
    // Only a family that no longer exists sends the parent home; a listener error is shown instead.
    if (!data.loading && fid && user && data.family === null && !data.error) {
      forgetFamily();
      nav('/', { replace: true });
    }
  }, [data.loading, data.family, data.error, fid, user, nav]);

  // In the demo, Dan settles what Maya proposes or requests (from this client only).
  useEffect(() => {
    if (!data.drivesBot || !fid || !user) return;
    for (const p of data.proposals) {
      if (p.status === 'proposed' && p.proposedBy === 'a' && !handled.current.has(p.id)) {
        handled.current.add(p.id);
        void botDecide(fid, user.uid, p).catch(() => handled.current.delete(p.id));
      }
    }
    for (const e of data.expenses) {
      if (e.status === 'requested' && e.paidBy === 'a' && !handled.current.has(e.id)) {
        handled.current.add(e.id);
        void botSettle(fid, e).catch(() => handled.current.delete(e.id));
      }
    }
  }, [data.drivesBot, data.proposals, data.expenses, fid, user]);

  const onSend = useCallback(
    async (p: { text: string; assist: Message['assist']; checkedBy: Message['checkedBy'] }) => {
      if (!fid || !user || !data.mySeat) return;
      await sendMessage(fid, { ...p, asSeat: data.mySeat }, user.uid);
      if (data.drivesBot) {
        const thread = [...data.messages, { authorSeat: data.mySeat, text: p.text, kind: 'text' } as Message];
        void botAnswer(fid, user.uid, thread);
      }
    },
    [fid, user, data.mySeat, data.drivesBot, data.messages],
  );

  const onPropose = useCallback(
    async (d: ProposalDraft) => {
      if (!fid || !user || !data.mySeat) return;
      const pid = await proposeChange(fid, d, data.mySeat);
      const text =
        d.type === 'swap'
          ? `Swap request: I give ${d.payload.give}, I take ${d.payload.take}.${d.payload.note ? ` ${d.payload.note}` : ''}`
          : `Event: ${d.payload.title} on ${d.payload.date}${d.payload.time ? ` at ${d.payload.time}` : ''}.`;
      await sendMessage(fid, { text, assist: 'none', checkedBy: 'NONE', asSeat: data.mySeat, kind: 'swap', refId: pid }, user.uid);
    },
    [fid, user, data.mySeat],
  );

  const onDecide = useCallback(
    (p: Proposal, accept: boolean) => {
      if (fid && data.mySeat) void decideProposal(fid, p.id, accept, data.mySeat);
    },
    [fid, data.mySeat],
  );
  const onPaid = useCallback((e: Expense) => fid && void markPaid(fid, e.id), [fid]);

  const onAddExpense = useCallback(
    async (e: Parameters<typeof addExpense>[1]) => {
      if (!fid || !user || !data.mySeat) return;
      const xid = await addExpense(fid, e);
      await sendMessage(
        fid,
        { text: `Expense: ${e.merchant}, $${(e.amountCents / 100).toFixed(2)} on ${e.date}.`, assist: 'none', checkedBy: 'NONE', asSeat: data.mySeat, kind: 'expense', refId: xid },
        user.uid,
      );
    },
    [fid, user, data.mySeat],
  );

  if (data.error) {
    return (
      <main className="app-loading">
        Couldn’t open the family record: {data.error}. <a href="/app">Try again</a>
      </main>
    );
  }
  if (!data.family || !data.mySeat) {
    return <main className="app-loading">Opening your family…</main>;
  }
  const family = data.family;
  const names = { a: family.names.a, b: family.names.b ?? 'Co-parent' };
  const me = data.mySeat;
  const other = data.otherSeat!;
  const seatCode = family.demo ? demoSeatCode() : null;
  const lastTheirs = [...data.messages].reverse().find((m) => m.authorSeat === other && m.kind === 'text');

  return (
    <div className="app">
      <div className="app-top">
      <header className="app-head">
        <a className="wordmark" href="/">
          lowercase
        </a>
        <span className="family-names">
          {names[me]} <span className="muted">with</span> {names[other]}
          {family.demo && <span className="tag">demo{family.seats.b === 'bot' ? ' · Dan is played by the cloud model' : ' · Dan is a person now'}</span>}
        </span>
        <DeviceChip status={status} warm={warm.state} online={online} cloudPaused={cloudBlocked() === 'cloud features paused'} />
        <span className="spacer" />
        {seatCode && me === 'a' && (
          <button className="btn btn-ghost" onClick={() => setQr(true)}>
            Take Dan’s seat
          </button>
        )}
        {family.demo && me === 'b' && (
          <button className="btn btn-ghost" onClick={() => fid && void releaseSeat({ fid }).then(() => (forgetFamily(), nav('/')))}>
            Give the seat back
          </button>
        )}
        <button className="btn" onClick={() => setDrawer(true)}>
          Under the hood
        </button>
      </header>

      <nav className="tabs" role="tablist">
        {(['thread', 'calendar', 'expenses', 'record'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'thread' ? 'Messages' : t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </nav>
      </div>

      <main className="app-main">
        {tab === 'thread' && (
          <div className="thread-layout">
            <Thread family={family} messages={data.messages} proposals={data.proposals} expenses={data.expenses} mySeat={me} onDecide={onDecide} onPaid={onPaid} />
            <div className="thread-tools">
              <button className="btn btn-ghost" onClick={() => setHelper((v) => !v)}>
                {helper ? 'Close help' : 'Help me reply'}
              </button>
              {lastTheirs && (
                <button className="btn btn-ghost" onClick={() => setCooldown(lastTheirs.text)}>
                  Talk it through first
                </button>
              )}
              <button className="btn btn-ghost" onClick={() => setSafety(true)}>
                If you feel unsafe
              </button>
            </div>
            {helper && <ReplyHelper messages={data.messages} me={me} names={names} />}
            <Composer
              kidNames={data.kidNames}
              deviceReady={status === 'available' && warm.state !== 'unavailable'}
              placeholder={`Message ${names[other]}…`}
              onSend={onSend}
              onCooldown={(ctx) => setCooldown(ctx)}
              onSafety={() => setSafety(true)}
            />
          </div>
        )}
        {tab === 'calendar' && <Calendar family={family} mySeat={me} overrides={data.overrides} proposals={data.proposals} kidNames={data.kidNames} onPropose={onPropose} />}
        {tab === 'expenses' && <Expenses family={family} mySeat={me} expenses={data.expenses} onAdd={onAddExpense} onPaid={onPaid} />}
        {tab === 'record' && (
          <RecordTab
            family={family}
            messages={data.messages}
            onDelete={() => fid && void deleteFamily({ fid }).then(() => (forgetFamily(), nav('/')))}
          />
        )}
      </main>

      {drawer && <UnderTheHood status={status} onClose={() => setDrawer(false)} />}
      {cooldown !== null && <CooldownCallModal context={cooldown} onClose={() => setCooldown(null)} />}
      {safety && <SafetySheet onClose={() => setSafety(false)} />}
      {qr && seatCode && <SeatQr code={seatCode} onClose={() => setQr(false)} />}
    </div>
  );
}
