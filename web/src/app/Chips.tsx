import type { DeviceStatus, Source } from '../ai/types';
import type { WarmState } from '../ai/warmup';

const LABEL: Record<Source, string> = { ON_DEVICE: 'on this device', IN_CLOUD: 'cloud', RULES: 'rules only' };

function fmt(ms: number | null | undefined): string {
  if (ms == null || ms <= 0) return '';
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** Where an AI answer came from, shown on every AI output. */
export function AIChip({ source, latencyMs, model, title }: { source: Source | null; latencyMs?: number | null; model?: string; title?: string }) {
  if (!source) return null;
  const t = fmt(latencyMs);
  return (
    <span className={`chip chip-${source.toLowerCase()}`} title={title ?? (model ? `model: ${model}` : undefined)}>
      <i className="dot" aria-hidden="true" />
      {LABEL[source]}
      {source === 'IN_CLOUD' && model && model !== 'none' ? ` · ${model}` : ''}
      {t ? ` · ${t}` : ''}
    </span>
  );
}

/** The header status: what the tone check on this device can do right now. */
export function DeviceChip({ status, warm, online, cloudPaused }: { status: DeviceStatus | null; warm: WarmState; online: boolean; cloudPaused: boolean }) {
  let text = 'checking device…';
  let cls = 'chip';
  if (status === 'available') {
    if (warm === 'warming') {
      text = 'warming up Gemini Nano';
      cls = 'chip chip-pending';
    } else {
      text = 'Gemini Nano on this device';
      cls = 'chip chip-on_device';
    }
  } else if (status === 'downloadable' || status === 'downloading') {
    text = status === 'downloading' ? 'downloading Gemini Nano' : 'Gemini Nano can be downloaded';
    cls = 'chip chip-pending';
  } else if (status) {
    text = 'no on-device model: checks run in the cloud on send';
    cls = 'chip chip-in_cloud';
  }
  return (
    <span className="status-row">
      <span className={cls}>
        <i className="dot" aria-hidden="true" />
        {text}
      </span>
      {!online && <span className="chip chip-rules">offline</span>}
      {online && cloudPaused && <span className="chip chip-rules">cloud features paused</span>}
    </span>
  );
}
