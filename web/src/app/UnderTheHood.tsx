import { cfg } from '../config/rc';
import { setOverride } from '../ai/router';
import { deviceModelForDownload } from '../ai/router';
import { resetStatusCache } from '../ai/availability';
import type { DeviceStatus, RouteOverride } from '../ai/types';
import { AIChip } from './Chips';
import { useConfigVersion, useOverride, useReceipts } from './hooks';
import { useState } from 'react';

const ROUTES: { feature: string; key: Parameters<typeof cfg>[0]; why: string; without: string }[] = [
  { feature: 'Tone check while typing', key: 'mode_tone_live', why: 'A check on every pause is only free and fast on the device; unsent drafts never leave it.', without: 'Rules while typing, one check when you send.' },
  { feature: 'Tone check on send', key: 'mode_tone_send', why: 'One check on text you are already sending.', without: 'Cloud.' },
  {
    feature: 'Second opinion on send',
    key: 'mode_tone_confirm',
    why: 'Gemini Nano flagged a message you are sending as typed; the larger model confirms or clears it.',
    without: "Nano's reading stands.",
  },
  { feature: 'Facts view for incoming', key: 'mode_facts', why: 'Instant, free and works offline.', without: 'Cloud.' },
  { feature: 'Receipt photo → expense', key: 'mode_receipt', why: 'The photo stays on the device.', without: 'Cloud, resized, location data removed.' },
  { feature: 'Help me reply', key: 'mode_reply', why: 'Multi-turn chat needs the cloud.', without: 'Offline: one on-device answer.' },
  { feature: 'Calendar assistant', key: 'mode_calendar', why: 'Function calling only runs in the cloud.', without: 'Manual swap form.' },
  { feature: 'Demo co-parent (Dan)', key: 'mode_bot', why: 'Role-play on the cloud lite model.', without: 'Dan is away.' },
];

const OVERRIDES: { v: RouteOverride; label: string }[] = [
  { v: 'auto', label: 'Auto' },
  { v: 'force-device', label: 'On-device only' },
  { v: 'force-cloud', label: 'Cloud only' },
  { v: 'offline', label: 'Simulate offline' },
];

export function UnderTheHood({ status, onClose }: { status: DeviceStatus | null; onClose: () => void }) {
  useConfigVersion();
  const override = useOverride();
  const list = useReceipts();
  const [dl, setDl] = useState<number | null>(null);

  return (
    <aside className="drawer" aria-label="Under the hood">
      <div className="drawer-head">
        <h3>Under the hood</h3>
        <button className="btn btn-ghost" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>

      <section>
        <h4>Gemini Nano on this device</h4>
        <p>
          Status: <b>{status ?? '…'}</b>
          {status === 'downloadable' && (
            <button
              className="btn"
              onClick={() => {
                setDl(0);
                void deviceModelForDownload()
                  .initializeDeviceModel((p) => setDl(Math.round(p * 100)))
                  .then(() => {
                    resetStatusCache();
                    setDl(100);
                  });
              }}
            >
              Download the on-device model
            </button>
          )}
          {dl !== null && dl < 100 && <span> downloading {dl}%</span>}
        </p>
        <p className="hint">Needs desktop Chrome with Gemini Nano. Without it every feature still works through the cloud or rules.</p>
      </section>

      <section>
        <h4>Route</h4>
        <div className="seg" role="radiogroup" aria-label="Route override">
          {OVERRIDES.map((o) => (
            <button key={o.v} role="radio" aria-checked={override === o.v} className={override === o.v ? 'on' : ''} onClick={() => setOverride(o.v)}>
              {o.label}
            </button>
          ))}
        </div>
        <p className="hint">“On-device only” never falls back to the cloud: without Nano it says so instead.</p>
      </section>

      <section>
        <h4>What runs where</h4>
        <table className="routes">
          <thead>
            <tr>
              <th>Feature</th>
              <th>Mode</th>
              <th>Why</th>
              <th>Without Nano</th>
            </tr>
          </thead>
          <tbody>
            {ROUTES.map((r) => (
              <tr key={r.key}>
                <td>{r.feature}</td>
                <td className="mono">{cfg(r.key)}</td>
                <td>{r.why}</td>
                <td>{r.without}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint">
          Modes, models ({cfg('model_main')}, {cfg('model_lite')}) and prompts come from Remote Config. Cloud features: {cfg('cloud_enabled') === 'true' ? 'on' : 'paused'}.
        </p>
      </section>

      <section>
        <h4>AI receipts ({list.length})</h4>
        <ol className="receipts">
          {list.map((r) => (
            <li key={r.id}>
              <span className="mono muted">{new Date(r.at).toLocaleTimeString()}</span>
              <span>{r.feature}</span>
              <AIChip source={r.source} latencyMs={r.latencyMs} model={r.model} />
              <span className="muted">{r.leftDevice ? `sent: ${r.leftDevice}` : 'nothing left this device'}</span>
              {r.note && <span className="muted">· {r.note}</span>}
            </li>
          ))}
        </ol>
      </section>
    </aside>
  );
}
