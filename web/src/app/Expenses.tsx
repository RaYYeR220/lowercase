import { useState } from 'react';
import { balance, type ExpenseCategory, type Seat } from '@lowercase/shared';
import { prepareImage, readReceipt } from '../ai/features/receipt';
import type { Source } from '../ai/types';
import type { Expense, Family } from '../data/types';
import { AIChip } from './Chips';

const CATS: ExpenseCategory[] = ['medical', 'school', 'activities', 'clothing', 'food', 'childcare', 'other'];

export function Expenses(props: {
  family: Family;
  mySeat: Seat;
  expenses: Expense[];
  onAdd: (e: Pick<Expense, 'paidBy' | 'amountCents' | 'merchant' | 'date' | 'category' | 'extractedBy'>) => Promise<void>;
  onPaid: (e: Expense) => void;
}) {
  const { family, mySeat } = props;
  const names: Record<Seat, string> = { a: family.names.a, b: family.names.b ?? 'Co-parent' };
  const bal = balance(props.expenses, family.split);
  const [form, setForm] = useState({ amount: '', merchant: '', date: new Date().toISOString().slice(0, 10), category: 'other' as ExpenseCategory });
  const [read, setRead] = useState<{ source: Source; ms: number; model: string; note?: string } | null>(null);
  const [reading, setReading] = useState(false);
  const [extractedBy, setExtractedBy] = useState<Expense['extractedBy']>('MANUAL');

  async function onFile(file: File) {
    setReading(true);
    const img = await prepareImage(file);
    const r = await readReceipt(img);
    setRead({ source: r.source, ms: r.latencyMs, model: r.model, note: r.note });
    if (r.data) {
      setForm((f) => ({
        amount: r.data!.amount != null ? r.data!.amount.toFixed(2) : f.amount,
        merchant: r.data!.merchant ?? f.merchant,
        date: r.data!.date ?? f.date,
        category: r.data!.category,
      }));
      setExtractedBy(r.source === 'ON_DEVICE' ? 'ON_DEVICE' : r.source === 'IN_CLOUD' ? 'IN_CLOUD' : 'MANUAL');
    }
    setReading(false);
  }

  return (
    <div className="expenses">
      <div className="balance">
        {bal.owedBy ? (
          <>
            <b>{names[bal.owedBy]}</b> owes <b>{names[bal.owedBy === 'a' ? 'b' : 'a']}</b> <span className="amount">${(bal.cents / 100).toFixed(2)}</span>
          </>
        ) : (
          <span>All settled.</span>
        )}
        <span className="muted">
          split {family.split.a}/{family.split.b}
        </span>
      </div>

      <form
        className="expense-form"
        onSubmit={(e) => {
          e.preventDefault();
          const cents = Math.round(Number(form.amount) * 100);
          if (!(cents > 0) || !form.merchant.trim()) return;
          void props
            .onAdd({ paidBy: mySeat, amountCents: cents, merchant: form.merchant.trim(), date: form.date, category: form.category, extractedBy })
            .then(() => {
              setForm({ amount: '', merchant: '', date: new Date().toISOString().slice(0, 10), category: 'other' });
              setRead(null);
              setExtractedBy('MANUAL');
            });
        }}
      >
        <label className="receipt-drop">
          <input type="file" accept="image/*" capture="environment" onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])} />
          {reading ? 'Reading the receipt…' : 'Add a receipt photo'}
          <span className="hint">read on this device when it can; location data is removed and the photo is never uploaded</span>
        </label>
        {read && (
          <p className="hint">
            Receipt read <AIChip source={read.source} latencyMs={read.ms} model={read.model} /> {read.note ?? ''}
          </p>
        )}
        <div className="grid-2">
          <label>
            Amount ($)
            <input inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required />
          </label>
          <label>
            For
            <input value={form.merchant} maxLength={200} onChange={(e) => setForm({ ...form, merchant: e.target.value })} required />
          </label>
          <label>
            Date
            <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
          </label>
          <label>
            Category
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as ExpenseCategory })}>
              {CATS.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        </div>
        <button className="btn btn-primary">Request {names[mySeat === 'a' ? 'b' : 'a']}’s share</button>
      </form>

      <ul className="expense-list">
        {[...props.expenses].reverse().map((e) => {
          const other: Seat = e.paidBy === 'a' ? 'b' : 'a';
          return (
            <li key={e.id} className={`card card-${e.status}`}>
              <span>
                <b>${(e.amountCents / 100).toFixed(2)}</b> {e.merchant} <span className="muted">· {e.category} · {e.date} · paid by {names[e.paidBy]}</span>
              </span>
              {e.status === 'requested' && mySeat === other ? (
                <button className="btn" onClick={() => props.onPaid(e)}>
                  Mark paid
                </button>
              ) : (
                <span className={`status status-${e.status === 'paid' ? 'accepted' : 'proposed'}`}>{e.status}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
