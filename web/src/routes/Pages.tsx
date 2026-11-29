import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { signInAnonymously } from 'firebase/auth';
import { auth } from '../firebase';
import { claimSeat, createFamily, joinFamily } from '../data/api';
import { rememberFamily, signInWithGoogle, startDemo } from '../app/session';

function errText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.replace(/^Firebase: /, '').replace(/\s*\(.*\)\.?$/, '');
}

/** "Try it as Maya": creates a fresh demo family and opens it. */
export function useStartDemo() {
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy,
    error,
    start: async () => {
      setBusy(true);
      setError(null);
      try {
        await startDemo();
        nav('/app');
      } catch (e) {
        setError(errText(e));
        setBusy(false);
      }
    },
  };
}

function mondayOfThisWeek(): string {
  const d = new Date();
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

/** Real families: Google sign-in, a short form, then an invite link for the co-parent. */
export function StartPage() {
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [kids, setKids] = useState([{ name: '', birthYear: 2018 }]);
  const [pattern, setPattern] = useState<'2-2-3' | 'alt-week' | 'eow'>('2-2-3');
  const [first, setFirst] = useState<'a' | 'b'>('a');
  const [split, setSplit] = useState(50);
  const [invite, setInvite] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!auth.currentUser || auth.currentUser.isAnonymous) await signInWithGoogle();
      const r = await createFamily({
        names: { a: name.trim() },
        children: kids.filter((k) => k.name.trim()).map((k) => ({ name: k.name.trim(), birthYear: k.birthYear })),
        split: { a: split, b: 100 - split },
        custody: { pattern, anchor: mondayOfThisWeek(), first, handoffTime: '18:00' },
      });
      rememberFamily(r.fid);
      setInvite(r.inviteCode);
    } catch (err) {
      setError(errText(err));
    }
    setBusy(false);
  }

  if (invite) {
    const url = `${location.origin}/join/${invite}`;
    return (
      <main className="page">
        <h1>Your family is ready</h1>
        <p>Send this link to your co-parent. It works for 7 days, on the web or in the Android app (code {invite}).</p>
        <p>
          <code className="seat-code">{url}</code>
        </p>
        <button className="btn btn-primary" onClick={() => nav('/app')}>
          Open lowercase
        </button>
      </main>
    );
  }
  return (
    <main className="page">
      <h1>Start your family</h1>
      <p className="muted">
        Sign in with Google to create a shared record for you and your co-parent. Read the <Link to="/privacy">privacy notice</Link> first.
      </p>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <label>
          Your first name
          <input value={name} maxLength={40} required onChange={(e) => setName(e.target.value)} />
        </label>
        <fieldset>
          <legend>Children</legend>
          {kids.map((k, i) => (
            <div className="row" key={i}>
              <input placeholder="First name" value={k.name} maxLength={40} onChange={(e) => setKids(kids.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <input type="number" min={2001} max={2026} value={k.birthYear} onChange={(e) => setKids(kids.map((x, j) => (j === i ? { ...x, birthYear: Number(e.target.value) } : x)))} />
            </div>
          ))}
          {kids.length < 6 && (
            <button type="button" className="btn btn-link" onClick={() => setKids([...kids, { name: '', birthYear: 2018 }])}>
              + another child
            </button>
          )}
        </fieldset>
        <label>
          Custody schedule
          <select value={pattern} onChange={(e) => setPattern(e.target.value as typeof pattern)}>
            <option value="2-2-3">2-2-3</option>
            <option value="alt-week">Alternating weeks</option>
            <option value="eow">Every other weekend</option>
          </select>
        </label>
        <label>
          This week starts with
          <select value={first} onChange={(e) => setFirst(e.target.value as 'a' | 'b')}>
            <option value="a">me</option>
            <option value="b">my co-parent</option>
          </select>
        </label>
        <label>
          My share of expenses: {split}%
          <input type="range" min={0} max={100} step={5} value={split} onChange={(e) => setSplit(Number(e.target.value))} />
        </label>
        <button className="btn btn-primary" disabled={busy || !name.trim() || !kids.some((k) => k.name.trim())}>
          {busy ? 'Creating…' : 'Sign in with Google and create'}
        </button>
        {error && <p className="bad">{error}</p>}
      </form>
    </main>
  );
}

export function JoinPage() {
  const { code = '' } = useParams();
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <main className="page">
      <h1>Join your co-parent on lowercase</h1>
      <p className="muted">
        Invite code <code>{code}</code>. Read the <Link to="/privacy">privacy notice</Link> first.
      </p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          void (async () => {
            try {
              if (!auth.currentUser || auth.currentUser.isAnonymous) await signInWithGoogle();
              const r = await joinFamily({ code: code.toUpperCase(), name: name.trim() });
              rememberFamily(r.fid);
              nav('/app');
            } catch (err) {
              setError(errText(err));
              setBusy(false);
            }
          })();
        }}
      >
        <label>
          Your first name
          <input value={name} maxLength={40} required onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="btn btn-primary" disabled={busy || !name.trim()}>
          {busy ? 'Joining…' : 'Sign in with Google and join'}
        </button>
        {error && <p className="bad">{error}</p>}
      </form>
    </main>
  );
}

/** A second device takes Dan's seat in someone's demo family. */
export function SeatPage() {
  const { code = '' } = useParams();
  const nav = useNavigate();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void (async () => {
      try {
        if (!auth.currentUser) await signInAnonymously(auth);
        const r = await claimSeat({ code: code.toUpperCase() });
        rememberFamily(r.fid);
        nav('/app', { replace: true });
      } catch (e) {
        setError(errText(e));
      }
    })();
  }, [code, nav]);
  return (
    <main className="page">
      <h1>Taking Dan’s seat…</h1>
      {error && (
        <p className="bad">
          {error} <Link to="/">Back</Link>
        </p>
      )}
    </main>
  );
}

export function PrivacyPage() {
  return (
    <main className="page prose">
      <h1>Privacy, in plain words</h1>
      <h2>What runs where</h2>
      <p>
        On a computer with Chrome’s built-in Gemini Nano, the tone check runs on your device while you type: drafts you don’t send never leave it. Without an
        on-device model, lowercase checks your message once when you press Send, in the cloud (Google’s Gemini API through Firebase), on text you are sending
        anyway. Help with replies, the calendar assistant and the voice call use the cloud. Every AI answer in the app is labelled with where it ran, and “Under
        the hood” lists what left your device.
      </p>
      <h2>What we store</h2>
      <p>
        Your family record in Firestore: names, children’s first names and birth years, the custody schedule, messages, swap requests and expenses. Messages
        can’t be edited or deleted by either parent; each one carries a server time and a hash so the record can be verified. Receipt photos are read on your
        device or sent once for reading; they are never stored. We never ask for your location.
      </p>
      <h2>How long</h2>
      <p>lowercase is a preview. Demo families are deleted after 24 hours. All data is deleted on January 31, 2027.</p>
      <h2>Deleting</h2>
      <p>
        Either parent can delete the whole family record from the Record tab. The other parent is notified. Export a PDF first if you might need it; deletion
        can’t be undone. To ask about your data, contact the maintainer through the project’s GitHub repository.
      </p>
      <h2>Safety</h2>
      <p>
        lowercase never rewrites or hides threats. If you feel unsafe, contact your local emergency number or the National Domestic Violence Hotline at
        1-800-799-7233.
      </p>
      <p>
        <Link to="/">Back</Link>
      </p>
    </main>
  );
}
