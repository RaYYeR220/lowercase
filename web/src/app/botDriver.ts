import { danReply } from '../ai/features/bot';
import { decideProposal, markPaid, sendMessage } from '../data/api';
import type { Expense, Message, Proposal } from '../data/types';

const busy = new Set<string>();
/** The latest thread that arrived while Dan was still answering; he answers it next. */
const pending = new Map<string, { uid: string; thread: Message[] }>();

function line(m: Message) {
  return { seat: m.authorSeat, text: m.text };
}

/**
 * Plays Dan in a demo family, from the client that just acted (so two open tabs never answer twice).
 * Dan answers Maya's texts through the cloud model; a message sent while he is typing is answered next.
 */
export async function botAnswer(fid: string, uid: string, thread: Message[]): Promise<void> {
  if (busy.has(fid)) {
    pending.set(fid, { uid, thread });
    return;
  }
  busy.add(fid);
  try {
    await new Promise((r) => setTimeout(r, 1200));
    const r = await danReply(thread.filter((m) => m.kind === 'text').map(line));
    if (r.data) await sendMessage(fid, { text: r.data, assist: 'none', checkedBy: 'NONE', asSeat: 'b', asBot: true }, uid);
  } catch {
    // The seat may have been claimed by a person meanwhile; the rules then reject the bot, as intended.
  } finally {
    busy.delete(fid);
    const next = pending.get(fid);
    pending.delete(fid);
    if (next) void botAnswer(fid, next.uid, next.thread);
  }
}

/** Dan agrees to a swap or event Maya proposes and says so in one short line. */
export async function botDecide(fid: string, uid: string, p: Proposal): Promise<void> {
  await new Promise((r) => setTimeout(r, 2500));
  await decideProposal(fid, p.id, true, 'b');
  const text =
    p.type === 'swap'
      ? `Fine. You take ${p.payload.take}, I take ${p.payload.give}.`
      : `Ok, ${p.payload.title ?? 'that'} on ${p.payload.date} works.`;
  await sendMessage(fid, { text, assist: 'none', checkedBy: 'NONE', asSeat: 'b', asBot: true }, uid);
}

export async function botSettle(fid: string, e: Expense): Promise<void> {
  await new Promise((r) => setTimeout(r, 3000));
  await markPaid(fid, e.id);
}
