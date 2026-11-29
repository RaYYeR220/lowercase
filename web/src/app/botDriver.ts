import { danReply } from '../ai/features/bot';
import { decideProposal, markPaid, sendMessage } from '../data/api';
import type { Expense, Message, Proposal } from '../data/types';

const busy = new Set<string>();

function line(m: Message) {
  return { seat: m.authorSeat, text: m.text };
}

/**
 * Plays Dan in a demo family, from the client that just acted (so two open tabs never answer twice).
 * Dan answers Maya's texts through the cloud model and settles her swap proposals and expenses.
 */
export async function botAnswer(fid: string, uid: string, thread: Message[]): Promise<void> {
  if (busy.has(fid)) return;
  busy.add(fid);
  try {
    await new Promise((r) => setTimeout(r, 1200));
    const r = await danReply(thread.filter((m) => m.kind === 'text').map(line));
    if (r.data) await sendMessage(fid, { text: r.data, assist: 'none', checkedBy: 'NONE', asSeat: 'b', asBot: true }, uid);
  } finally {
    busy.delete(fid);
  }
}

/** Dan agrees to a swap unless it asks for a day he already has; replies with a short line. */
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
