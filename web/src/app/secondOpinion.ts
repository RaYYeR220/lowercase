import type { AIResult, Source, ToneCheck } from '../ai/types';
import type { CheckedBy } from '../data/types';

export interface SecondOpinionInput {
  /** Remote Config `second_opinion`. */
  enabled: boolean;
  /** Gemini Nano is ready on this device (the live checks ran on it). */
  deviceReady: boolean;
  /** "Send as written": the parent already decided. */
  force: boolean;
  /** The parent saw a check for exactly this text and chose to keep it. */
  alreadyKept: boolean;
  assist: 'none' | 'accepted' | 'edited';
  live: ToneCheck | null;
  liveSource: Source | null;
}

/**
 * A message Gemini Nano flagged, which the parent is now sending without the calmer version, gets one
 * reading from the larger cloud model first. Only text that is being sent anyway leaves the device;
 * drafts that are never sent are still only ever read on the device.
 */
export function needsSecondOpinion(i: SecondOpinionInput): boolean {
  return (
    i.enabled &&
    i.deviceReady &&
    !i.force &&
    !i.alreadyKept &&
    i.assist === 'none' &&
    i.liveSource === 'ON_DEVICE' &&
    i.live !== null &&
    i.live.level !== 'calm'
  );
}

export type SecondOpinionOutcome =
  | { action: 'send'; checkedBy: CheckedBy; cleared: boolean }
  | { action: 'hold-threat'; check: ToneCheck; source: Source }
  | { action: 'hold-suggestion'; check: ToneCheck; source: Source; latencyMs: number };

/**
 * What Send does with the cloud's reading. The cloud has the last word when it answers: calm clears
 * Nano's flag and sends; a threat is held and never rewritten; hostility with a calmer version that
 * kept every fact is shown once. Without an answer (offline, paused, timed out) Nano's reading stands.
 */
export function decideAfterSecondOpinion(cloud: AIResult<ToneCheck> | null, nano: ToneCheck): SecondOpinionOutcome {
  const check = cloud?.data ?? null;
  if (cloud && check && (cloud.source === 'IN_CLOUD' || check.level === 'threat')) {
    if (check.level === 'threat') return { action: 'hold-threat', check, source: cloud.source };
    if (check.level === 'calm') return { action: 'send', checkedBy: 'DEVICE_THEN_CLOUD', cleared: true };
    if (check.suggestion) return { action: 'hold-suggestion', check, source: cloud.source, latencyMs: cloud.latencyMs };
    return { action: 'send', checkedBy: 'DEVICE_THEN_CLOUD', cleared: false };
  }
  if (nano.level === 'threat') return { action: 'hold-threat', check: nano, source: 'ON_DEVICE' };
  return { action: 'send', checkedBy: 'ON_DEVICE', cleared: false };
}
