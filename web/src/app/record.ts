import { canonicalMessage, chainHash, GENESIS_HASH } from '@lowercase/shared';
import type { Family, Message } from '../data/types';

export interface ChainCheck {
  ok: boolean;
  checked: number;
  /** Sequence number of the first message whose stored hash does not match its content. */
  brokenAt: number | null;
  /** Messages still waiting for their server-written integrity stamp. */
  pending: number;
  head: string;
}

function millis(m: Message): number {
  return m.createdAt ? m.createdAt.toMillis() : NaN;
}

/**
 * Recomputes the record's hash chain from the messages themselves. Any edited, removed or reordered
 * message breaks every hash after it, so a matching head proves the thread is the one the server stamped.
 */
export async function verifyChain(messages: Message[]): Promise<ChainCheck> {
  const stamped = messages.filter((m) => m.integrity).sort((x, y) => x.integrity!.seq - y.integrity!.seq);
  let prev = GENESIS_HASH;
  for (let i = 0; i < stamped.length; i++) {
    const m = stamped[i];
    const expectedSeq = i + 1;
    const hash = await chainHash(
      prev,
      canonicalMessage({ authorSeat: m.authorSeat, kind: m.kind, text: m.text, refId: m.refId ?? null, createdAtMillis: millis(m) }),
    );
    if (m.integrity!.seq !== expectedSeq || m.integrity!.prevHash !== prev || m.integrity!.hash !== hash) {
      return { ok: false, checked: i, brokenAt: m.integrity!.seq, pending: messages.length - stamped.length, head: prev };
    }
    prev = hash;
  }
  return { ok: true, checked: stamped.length, brokenAt: null, pending: messages.length - stamped.length, head: prev };
}

const ASSIST_LABEL = { none: '', accepted: ' · AI-suggested wording, accepted by the author', edited: ' · AI-suggested wording, edited by the author' };

/** A court-ready PDF of the thread: every message, its server time, author, AI-assist marker and hash. */
export async function exportPdf(family: Family, messages: Message[]): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const check = await verifyChain(messages);
  const pdf = new jsPDF({ unit: 'pt', format: 'letter' });
  const W = pdf.internal.pageSize.getWidth();
  const H = pdf.internal.pageSize.getHeight();
  const M = 48;
  let y = M;

  const ensure = (h: number) => {
    if (y + h > H - M) {
      pdf.addPage();
      y = M;
    }
  };
  const text = (s: string, size: number, opts: { bold?: boolean; color?: number } = {}) => {
    pdf.setFont('helvetica', opts.bold ? 'bold' : 'normal');
    pdf.setFontSize(size);
    pdf.setTextColor(opts.color ?? 20);
    const lines = pdf.splitTextToSize(s, W - 2 * M) as string[];
    ensure(lines.length * size * 1.3);
    pdf.text(lines, M, y + size);
    y += lines.length * size * 1.3;
  };

  const names = { a: family.names.a, b: family.names.b ?? 'Co-parent' };
  text('lowercase · co-parenting record', 16, { bold: true });
  text(`${names.a} and ${names.b} · exported ${new Date().toISOString()}`, 9, { color: 90 });
  text(
    check.ok
      ? `Integrity: ${check.checked} messages verified against the server hash chain. Record head: ${check.head}`
      : `Integrity: FAILED at message #${check.brokenAt}. Do not rely on this export.`,
    9,
    { color: check.ok ? 60 : 160 },
  );
  text('Each message shows the server time, the author and its hash. Messages cannot be edited or deleted in lowercase.', 9, { color: 90 });
  y += 10;

  for (const m of messages) {
    const when = m.createdAt ? m.createdAt.toDate().toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : 'pending';
    const kind = m.kind === 'text' ? '' : ` · ${m.kind}`;
    text(`#${m.integrity?.seq ?? '-'}  ${when}  ${names[m.authorSeat]}${kind}${ASSIST_LABEL[m.assist]}`, 8, { bold: true, color: 70 });
    text(m.text, 10);
    if (m.integrity) text(`sha256 ${m.integrity.hash}`, 6.5, { color: 140 });
    y += 6;
  }
  return pdf.output('blob');
}
