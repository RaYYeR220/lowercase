import { onDeviceStatus } from './availability';
import { runModel } from './router';

export type WarmState = 'idle' | 'warming' | 'ready' | 'unavailable';

let state: WarmState = 'idle';
let warmMs: number | null = null;
const listeners = new Set<() => void>();

function set(s: WarmState) {
  state = s;
  listeners.forEach((l) => l());
}

export function warmState(): { state: WarmState; ms: number | null } {
  return { state, ms: warmMs };
}

export function onWarmChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/**
 * The first on-device prompt after Chrome starts loads Gemini Nano into memory, which can take
 * tens of seconds. One tiny prompt in the background on app open keeps that off the parent's
 * first keystroke.
 */
export async function warmUpDevice(): Promise<void> {
  if (state === 'warming' || state === 'ready') return;
  if ((await onDeviceStatus()) !== 'available') {
    set('unavailable');
    return;
  }
  set('warming');
  const r = await runModel<{ ok: boolean }>(
    {
      feature: 'tone',
      modeKey: 'mode_tone_live',
      modelKey: 'model_main',
      system: 'Reply with JSON only.',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
      maxOutputTokens: 10,
      uploadDescription: 'nothing (warm-up)',
      label: 'warm-up',
    },
    'Return {"ok": true}.',
  );
  warmMs = r.latencyMs;
  set(r.source === 'ON_DEVICE' && r.data ? 'ready' : 'unavailable');
}
