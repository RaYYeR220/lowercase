import type { Fact, LocatedSpan, ToneResult } from '@lowercase/shared';

export type FeatureId = 'tone' | 'facts' | 'receipt' | 'reply' | 'calendar' | 'bot';

/** Where an answer actually came from. RULES = deterministic code, no model involved. */
export type Source = 'ON_DEVICE' | 'IN_CLOUD' | 'RULES';

export type RouteOverride = 'auto' | 'force-device' | 'force-cloud' | 'offline';

export type RequestedMode = 'only_on_device' | 'prefer_on_device' | 'prefer_in_cloud' | 'only_in_cloud';

export type DeviceStatus = 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported';

export interface AIResult<T> {
  data: T | null;
  source: Source;
  latencyMs: number;
  model: string;
  /** What left this device for the cloud, in plain words; null when nothing did. */
  leftDevice: string | null;
  note?: string;
}

/** Billed tokens reported by the model; output includes thinking tokens. */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface AIReceipt {
  id: string;
  feature: FeatureId;
  requestedMode: RequestedMode;
  source: Source;
  latencyMs: number;
  model: string;
  leftDevice: string | null;
  note?: string;
  usage?: TokenUsage;
  at: number;
}

export interface ToneCheck extends ToneResult {
  located: LocatedSpan[];
  gate: { ok: boolean; missing: Fact[] };
}

export interface ProposalDraft {
  type: 'swap' | 'event';
  payload: Record<string, string>;
}

export type ThreadLine = { seat: 'a' | 'b'; text: string };
