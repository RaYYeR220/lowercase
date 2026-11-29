import { Link } from 'react-router';
import { useStartDemo } from './Pages';

/** Placeholder landing; the chosen hero replaces the object block. */
export function Landing() {
  const demo = useStartDemo();
  return (
    <div className="landing">
      <nav className="landing-nav">
        <span className="wordmark">lowercase</span>
        <span className="spacer" />
        <Link to="/privacy">Privacy</Link>
        <a href="https://github.com/RaYYeR220/lowercase">GitHub</a>
        <button className="btn" onClick={() => void demo.start()} disabled={demo.busy}>
          Open app
        </button>
      </nav>
      <header className="landing-hero">
        <h1>keeps the facts, drops the volume.</h1>
        <p>
          A co-parenting messenger that checks your tone on every pause while you type and suggests a calmer version. Every date, time, amount and child’s name
          survives the rewrite. Threats are never rewritten.
        </p>
        <div className="row">
          <button className="btn btn-primary btn-lg" onClick={() => void demo.start()} disabled={demo.busy}>
            {demo.busy ? 'Setting up the demo family…' : 'Try it as Maya'}
          </button>
          <Link className="btn btn-lg" to="/start">
            Start your family
          </Link>
        </div>
        {demo.error && <p className="bad">{demo.error}</p>}
        <p className="proof">Gemini Nano on your device · Firebase AI Logic · the cloud only when it’s needed</p>
      </header>
    </div>
  );
}
