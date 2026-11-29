import { useState } from 'react';
import type { Family, Message } from '../data/types';
import { exportPdf, verifyChain, type ChainCheck } from './record';

export function RecordTab({ family, messages, onDelete }: { family: Family; messages: Message[]; onDelete: () => void }) {
  const [check, setCheck] = useState<ChainCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const head = family.chainHead;

  async function download() {
    setBusy(true);
    const blob = await exportPdf(family, messages);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `lowercase-record-${new Date().toISOString().slice(0, 10)}.pdf`;
    a.click();
    URL.revokeObjectURL(a.href);
    setBusy(false);
  }

  return (
    <div className="record">
      <p>
        Messages in lowercase can’t be edited or deleted by either parent. The server stamps every message with a sequence number and a SHA-256 hash that
        chains to the one before it, so any change to the record breaks every hash after it.
      </p>
      <div className="record-head">
        <div>
          <span className="muted">Record head</span>
          <code>{head ? `#${head.seq} · ${head.hash.slice(0, 16)}…` : '—'}</code>
        </div>
        <div className="row">
          <button
            className="btn"
            onClick={() => {
              setBusy(true);
              void verifyChain(messages).then((c) => (setCheck(c), setBusy(false)));
            }}
          >
            Verify this record
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={() => void download()}>
            Export PDF
          </button>
        </div>
      </div>
      {check && (
        <p className={check.ok ? 'ok' : 'bad'} role="status">
          {check.ok
            ? `Verified: ${check.checked} messages recomputed on this device match the server chain${check.pending ? ` (${check.pending} waiting for a stamp)` : ''}.`
            : `Broken at message #${check.brokenAt}: the record was changed after it was stamped.`}
        </p>
      )}
      <ol className="record-list">
        {messages
          .filter((m) => m.integrity)
          .map((m) => (
            <li key={m.id}>
              <span className="mono">#{m.integrity!.seq}</span>
              <span className="mono muted">{m.integrity!.hash.slice(0, 20)}…</span>
              <span>{(m.authorSeat === 'a' ? family.names.a : family.names.b) ?? ''}</span>
              <span className="muted">{m.assist !== 'none' ? 'suggested wording' : ''}</span>
            </li>
          ))}
      </ol>
      <details className="danger">
        <summary>Delete this family’s data</summary>
        <p>
          Erases the whole record for both parents. The other parent is notified. Export a PDF first if you may need it. This can’t be undone.
        </p>
        <button className="btn btn-danger" onClick={onDelete}>
          Delete everything
        </button>
      </details>
    </div>
  );
}
