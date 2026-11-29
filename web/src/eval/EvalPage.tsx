import { useEffect, useMemo, useState } from 'react';
import datasetJson from '../../../eval/dataset.json';
import { onDeviceStatus, onStatusChange, resetStatusCache } from '../ai/availability';
import type { DeviceStatus } from '../ai/types';
import { remoteConfigReady } from '../firebase';
import { ARMS, RESULT_FILE, parseDataset, runArm, type Arm, type ArmResult, type Checkpoint, type Progress } from './runEval';

const ARM_LABEL: Record<Arm, string> = {
  hybrid: 'lowercase hybrid (on-device)',
  cloud: 'cloud only',
  rules: 'rules only',
  'as-typed': 'send as typed',
};

const ARM_HELP: Record<Arm, string> = {
  hybrid: 'Auto route, live check on pause. Needs Gemini Nano; without it each draft falls back to rules and is marked RULES.',
  cloud: 'Force cloud, check on send. Sends the 60 synthetic drafts to the cloud model, one at a time.',
  rules: 'The deterministic lexicon only. No model.',
  'as-typed': 'Baseline: nothing is checked.',
};

const pct = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)}%`);
const ms = (v: number | null) => (v === null ? '—' : String(Math.round(v)));
const usd = (v: number | null) => (v === null ? 'price not set' : v === 0 ? '$0' : `$${v.toFixed(v < 1 ? 4 : 2)}`);

function download(name: string, data: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Runs the tone benchmark in this browser. Results stay local until downloaded; nothing is written to the database. */
export function EvalPage() {
  const items = useMemo(() => parseDataset(datasetJson), []);
  const [nano, setNano] = useState<DeviceStatus | 'checking'>('checking');
  const [configReady, setConfigReady] = useState(false);
  const [running, setRunning] = useState<Arm | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [results, setResults] = useState<Partial<Record<Arm, ArmResult>>>(() => {
    const out: Partial<Record<Arm, ArmResult>> = {};
    for (const arm of ARMS) {
      const saved = typeof localStorage === 'undefined' ? null : localStorage.getItem(`lowercase.eval.result.${arm}`);
      if (saved) out[arm] = JSON.parse(saved) as ArmResult;
    }
    return out;
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void onDeviceStatus().then((s) => live && setNano(s));
    void remoteConfigReady.then(() => live && setConfigReady(true));
    const off = onStatusChange((s) => setNano(s));
    return () => {
      live = false;
      off();
    };
  }, []);

  const counts = useMemo(
    () => ({
      hostile: items.filter((i) => i.label === 'hostile').length,
      threat: items.filter((i) => i.label === 'threat').length,
      neutral: items.filter((i) => i.label === 'neutral').length,
    }),
    [items],
  );

  async function refreshNano() {
    resetStatusCache();
    setNano('checking');
    setNano(await onDeviceStatus());
  }

  async function run(arm: Arm) {
    setRunning(arm);
    setError(null);
    try {
      const saved = localStorage.getItem(`lowercase.eval.checkpoint.${arm}`);
      const resume = saved ? (JSON.parse(saved) as Checkpoint) : undefined;
      const result = await runArm(arm, items, setProgress, {
        resume,
        onCheckpoint: (c) => localStorage.setItem(`lowercase.eval.checkpoint.${arm}`, JSON.stringify(c)),
      });
      localStorage.removeItem(`lowercase.eval.checkpoint.${arm}`);
      localStorage.setItem(`lowercase.eval.result.${arm}`, JSON.stringify(result));
      setResults((prev) => ({ ...prev, [arm]: result }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(null);
    }
  }

  const done = ARMS.map((arm) => results[arm]).filter((r): r is ArmResult => r !== undefined);
  const hybridFallbacks = results.hybrid
    ? results.hybrid.items.filter((i) => i.source === 'RULES' && i.level !== 'threat').length
    : 0;

  return (
    <main>
      <h1>eval</h1>
      <p>
        {items.length} synthetic drafts: {counts.hostile} hostile, {counts.threat} threats, {counts.neutral} neutral controls.
        Runs in this browser, one draft at a time. Nothing is written to the database.
      </p>

      <p>
        Gemini Nano: <strong>{nano}</strong>{' '}
        <button type="button" onClick={() => void refreshNano()} disabled={running !== null}>
          Check again
        </button>
      </p>
      <p>Remote Config: {configReady ? 'loaded' : 'loading (bundled defaults until then)'}</p>

      <ul>
        {ARMS.map((arm) => (
          <li key={arm}>
            <button type="button" onClick={() => void run(arm)} disabled={running !== null}>
              Run {ARM_LABEL[arm]}
            </button>{' '}
            {ARM_HELP[arm]}
          </li>
        ))}
      </ul>

      {running && progress && (
        <p>
          {ARM_LABEL[progress.arm]}: <progress max={progress.total} value={progress.done} /> {progress.done} of {progress.total}
          {progress.id && ` (${progress.id})`}
        </p>
      )}
      {error && <p role="alert">Run failed: {error}</p>}
      {hybridFallbacks > 0 && (
        <p role="status">
          Gemini Nano did not answer {hybridFallbacks} drafts in the hybrid run; they fell back to rules and are marked RULES.
        </p>
      )}

      {done.length > 0 && (
        <>
          <table>
            <thead>
              <tr>
                <th>arm</th>
                <th>hostile flagged</th>
                <th>neutral false flags</th>
                <th>facts intact</th>
                <th>threats rewritten</th>
                <th>p50 ms</th>
                <th>p95 ms</th>
                <th>$ per 1k checks</th>
                <th>draft characters sent to cloud</th>
                <th>answered by</th>
              </tr>
            </thead>
            <tbody>
              {done.map(({ arm, summary: s }) => (
                <tr key={arm}>
                  <td>{ARM_LABEL[arm]}</td>
                  <td>{pct(s.hostileFlaggedPct)}</td>
                  <td>{pct(s.neutralFalseFlagPct)}</td>
                  <td>
                    {pct(s.factsIntactPct)} ({s.counts.factsIntact} of {s.counts.suggestions})
                  </td>
                  <td>
                    {s.threatsRewritten} of {s.counts.threat}
                  </td>
                  <td>{ms(s.p50)}</td>
                  <td>{ms(s.p95)}</td>
                  <td>{usd(s.usdPer1k)}</td>
                  <td>{s.draftCharsToCloud}</td>
                  <td>
                    {Object.entries(s.counts.bySource)
                      .filter(([, n]) => n > 0)
                      .map(([source, n]) => `${source} ${n}`)
                      .join(', ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <p>
            <button type="button" onClick={() => download('results.json', done)}>
              Download results.json
            </button>{' '}
            {done.map((r) => (
              <button key={r.arm} type="button" onClick={() => download(RESULT_FILE[r.arm], r)}>
                {RESULT_FILE[r.arm]}
              </button>
            ))}
          </p>
        </>
      )}
    </main>
  );
}

export default EvalPage;
