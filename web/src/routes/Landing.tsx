import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import hybrid from '../../../eval/results/lowercase-hybrid.json';
import rules from '../../../eval/results/rules-only.json';
import { mountCoolingBand } from '../landing/coolingBand';
import '../landing/landing.css';
import { useStartDemo } from './Pages';

const Lock = () => (
  <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
    <rect x="2.25" y="5.25" width="7.5" height="5.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.25" />
    <path d="M4 5.25V3.9a2 2 0 0 1 4 0v1.35" fill="none" stroke="currentColor" strokeWidth="1.25" />
  </svg>
);

const ROUTES: { what: string; mode: string; dev: boolean; why: string; without: string }[] = [
  { what: 'Tone check while you type', mode: 'ONLY_ON_DEVICE', dev: true, why: 'A check on every pause is only free and fast on your device, and drafts you don’t send never leave it.', without: 'Rules while typing, one check when you press Send.' },
  { what: 'Second opinion when you send anyway', mode: 'ONLY_IN_CLOUD', dev: false, why: 'Gemini Nano flagged a message you are sending as typed; the larger model confirms or clears it.', without: 'Nano’s reading stands.' },
  { what: 'Facts first for a hard message', mode: 'PREFER_ON_DEVICE', dev: true, why: 'Instant, free, works offline.', without: 'Cloud.' },
  { what: 'Receipt photo → expense', mode: 'PREFER_ON_DEVICE', dev: true, why: 'The photo stays on your device.', without: 'Cloud, resized, location removed.' },
  { what: 'Help me reply', mode: 'PREFER_IN_CLOUD', dev: false, why: 'A conversation needs the larger model.', without: 'Offline: one on-device answer.' },
  { what: 'Calendar swaps', mode: 'ONLY_IN_CLOUD', dev: false, why: 'Function calling reads the schedule and proposes the swap.', without: 'A plain swap form.' },
  { what: 'Talk it through first', mode: 'Live API', dev: false, why: 'A real-time voice call before you reply.', without: 'Off, and it says why.' },
];

const pct = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}%`;

export function Landing() {
  const demo = useStartDemo();
  const band = useRef<HTMLElement>(null);

  useEffect(() => (band.current ? mountCoolingBand(band.current) : undefined), []);
  useEffect(() => {
    const t = setTimeout(() => document.documentElement.classList.add('failsafe'), 1800);
    return () => {
      clearTimeout(t);
      document.documentElement.classList.remove('failsafe');
    };
  }, []);

  // Nano's own reading, and the final one after the cloud's second opinion on Send.
  const s = hybrid.summary;
  const d = 'deviceOnly' in hybrid && hybrid.deviceOnly ? (hybrid.deviceOnly as { summary: typeof s }).summary : s;
  const start = () => void demo.start();

  return (
    <div className="lp">
      <div className="grain" aria-hidden="true" />
      <div className="first">
        <header className="nav rv" style={{ ['--dl' as string]: '0s' }}>
          <Link className="mark" to="/" aria-label="lowercase home">
            lowercase
          </Link>
          <nav className="links" aria-label="Main">
            <a href="#how">How it works</a>
            <a href="#where">What runs where</a>
            <a href="#eval">Eval</a>
            <Link to="/privacy">Privacy</Link>
          </nav>
          <button className="nav-cta" onClick={start} disabled={demo.busy}>
            Open app
          </button>
        </header>

        <main className="hero">
          <h1 className="rv" style={{ ['--dl' as string]: '.06s' }}>
            keeps the facts,
            <br />
            drops the volume.
          </h1>
          <p className="sub rv" style={{ ['--dl' as string]: '.14s' }}>
            lowercase checks your tone on every pause while you type and suggests a calmer version.
            <br className="dbr" /> Every{' '}
            <span className="chip-l">
              <Lock />
              date
            </span>
            ,{' '}
            <span className="chip-l">
              <Lock />
              time
            </span>
            ,{' '}
            <span className="chip-l">
              <Lock />
              amount
            </span>{' '}
            and{' '}
            <span className="chip-l">
              <Lock />
              child’s name
            </span>{' '}
            survives the rewrite. Threats are never rewritten.
          </p>
          <div className="ctas rv" style={{ ['--dl' as string]: '.2s' }}>
            <button className="cta" onClick={start} disabled={demo.busy}>
              {demo.busy ? 'Setting up the demo family…' : 'Try it as Maya'}
            </button>
            <a className="link" href="#how">
              How it works
            </a>
          </div>
          {demo.error && <p className="err">{demo.error}</p>}
          <p className="proof rv" style={{ ['--dl' as string]: '.24s' }}>
            Gemini Nano on your device · Firebase AI Logic · cloud only when needed
          </p>
        </main>

        <section ref={band} className="band rv" style={{ ['--dl' as string]: '.3s' }} aria-label="A hostile message cooling in place while its facts stay locked">
          <div className="pool" aria-hidden="true" />
          <div className="ghosts" aria-hidden="true" />
          <div className="stage">
            <p className="sr" />
            <div className="line" aria-hidden="true" />
            <div className="calmwrap" aria-hidden="true">
              <span className="calmlabel">Calmer version</span>
              <p className="calm" />
            </div>
          </div>
        </section>
      </div>

      <section className="sec" id="how">
        <span className="kicker">For separated parents</span>
        <h2>Every text to your co-parent may be read by a judge.</h2>
        <p className="lead">
          Courts often order separated parents to talk only through an app, and those messages become evidence. “One parent may send fifteen hostile
          messages. The other parent finally snaps and sends one angry response. In court, the angry response may become the focus.” lowercase is the pause
          before Send.
        </p>
        <div className="steps">
          <div className="step">
            <b>Write</b>
            <p>Hot phrases are underlined with a reason while you type, and a calmer version appears in your own voice. You stay the author.</p>
            <span className="where">
              <i /> on your device
            </span>
          </div>
          <div className="step">
            <b>Keep every fact</b>
            <p>Code extracts every day, time, amount, place and child’s name. A suggestion that drops one is never shown. Threats are never rewritten.</p>
            <span className="where">
              <i /> on your device
            </span>
          </div>
          <div className="step">
            <b>Coordinate</b>
            <p>Read hard messages facts first, swap custody days, split receipts, and export a hash-chained record for your lawyer.</p>
            <span className="where cloud">
              <i /> cloud only where it’s needed
            </span>
          </div>
        </div>
      </section>

      <section className="sec" id="where">
        <span className="kicker">Firebase AI Logic, hybrid</span>
        <h2>On your device when it can be. The cloud when it has to be.</h2>
        <p className="lead">
          Each feature has its own inference mode, set in Remote Config. Every answer in the app says where it ran, and on a device without an on-device
          model the same code falls back to the cloud.
        </p>
        <table className="routes-l">
          <thead>
            <tr>
              <th>Feature</th>
              <th>Mode</th>
              <th>Why</th>
              <th className="fb">Without an on-device model</th>
            </tr>
          </thead>
          <tbody>
            {ROUTES.map((r) => (
              <tr key={r.what}>
                <td>{r.what}</td>
                <td className={`mode ${r.dev ? 'dev' : 'cl'}`}>{r.mode}</td>
                <td className="why">{r.why}</td>
                <td className="fb">{r.without}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="sec" id="eval">
        <span className="kicker">Measured on Gemini Nano and Gemini in the cloud</span>
        <h2>Sixty hard drafts, checked on the device first.</h2>
        <div className="nums">
          <div className="num">
            <div className="v">{s.threatsRewritten}</div>
            <div className="k">threats rewritten (of {s.counts.threat})</div>
          </div>
          <div className="num">
            <div className="v">{pct(d.factsIntactPct)}</div>
            <div className="k">of on-device suggestions kept every fact ({d.counts.factsIntact} of {d.counts.suggestions})</div>
          </div>
          <div className="num">
            <div className="v pair">
              {pct(d.neutralFalseFlagPct)} → {pct(s.neutralFalseFlagPct)}
            </div>
            <div className="k">of friendly messages flagged: Nano alone → with the cloud’s second opinion</div>
          </div>
          <div className="num">
            <div className="v">{d.draftCharsToCloud}</div>
            <div className="k">characters of an unsent draft sent to the cloud</div>
          </div>
        </div>
        <p className="fine">
          40 hostile drafts, 8 threats, 12 neutral controls. Gemini Nano flagged {pct(d.hostileFlaggedPct)} of the hostile drafts (rules alone:{' '}
          {pct(rules.summary.hostileFlaggedPct)}). The second opinion reads only messages being sent, at about ${s.usdPer1k?.toFixed(2)} per 1,000 checks. Run in
          Chrome {hybrid.chrome} on {hybrid.runAt.slice(0, 10)}. The dataset, every result and the runs that failed are in the{' '}
          <a href="https://github.com/RaYYeR220/lowercase/tree/main/eval">repository</a>.
        </p>
      </section>

      <section className="sec">
        <span className="kicker">Two parents, two devices</span>
        <h2>One thread, wherever each of you is.</h2>
        <div className="duo">
          <div>
            <b>Chrome on a laptop</b>
            <p>Gemini Nano checks every pause while you type. Nothing you don’t send leaves the device.</p>
          </div>
          <div>
            <b>Android</b>
            <p>With Gemini Nano on the phone it works the same way. Without it, your message is checked once in the cloud when you press Send.</p>
          </div>
        </div>
      </section>

      <section className="end">
        <h2>Say it once. Say it calm.</h2>
        <div className="ctas">
          <button className="cta" onClick={start} disabled={demo.busy}>
            Try it as Maya
          </button>
          <Link className="link" to="/start">
            Start your family
          </Link>
        </div>
      </section>

      <footer className="foot">
        <span>lowercase · a preview; all data is deleted on January 31, 2027</span>
        <span>
          <Link to="/privacy">Privacy</Link> · <a href="https://github.com/RaYYeR220/lowercase">Source (Apache-2.0)</a> · If you feel unsafe, call
          1-800-799-7233
        </span>
      </footer>
    </div>
  );
}
