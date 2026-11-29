import { getGenerativeModel, InferenceMode, type GenerativeModel, type Part, type ThinkingLevel, type UsageMetadata } from 'firebase/ai';
import { ai } from '../firebase';
import { cfg, cfgBool, cfgNum, type ConfigKey } from '../config/rc';
import { onDeviceStatus } from './availability';
import { receipts } from './receipts';
import type { AIResult, DeviceStatus, FeatureId, RequestedMode, RouteOverride, Source, TokenUsage } from './types';

// ---------- route override (the "under the hood" switch) ----------

let override: RouteOverride = 'auto';
const overrideListeners = new Set<() => void>();

export function setOverride(o: RouteOverride): void {
  override = o;
  overrideListeners.forEach((l) => l());
}
export function getOverride(): RouteOverride {
  return override;
}
export function onOverrideChange(cb: () => void): () => void {
  overrideListeners.add(cb);
  return () => overrideListeners.delete(cb);
}

function online(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/** Why the cloud can't be used right now, or null when it can. */
export function cloudBlocked(): string | null {
  if (!cfgBool('cloud_enabled')) return 'cloud features paused';
  if (override === 'offline' || !online()) return 'offline';
  return null;
}

export function cloudAllowed(): boolean {
  return cloudBlocked() === null;
}

// ---------- routing decision (pure) ----------

export interface RouteInput {
  requested: RequestedMode;
  override: RouteOverride;
  device: DeviceStatus;
  cloudBlocked: string | null;
}

export interface Route {
  mode: RequestedMode | null;
  note?: string;
}

const NO_DEVICE = 'on-device model not available here';

/**
 * Picks the SDK inference mode for one call. Returns mode null when no model may answer, so the
 * caller falls back to rules. `only_on_device` is only ever returned when Nano reports available.
 */
export function resolveRoute({ requested, override: o, device, cloudBlocked: blocked }: RouteInput): Route {
  const deviceReady = device === 'available';
  const cloudOk = blocked === null;
  if (o === 'force-device') return deviceReady ? { mode: 'only_on_device' } : { mode: null, note: NO_DEVICE };
  if (o === 'force-cloud') return cloudOk ? { mode: 'only_in_cloud' } : { mode: null, note: blocked ?? undefined };
  switch (requested) {
    case 'only_on_device':
      return deviceReady ? { mode: 'only_on_device' } : { mode: null, note: NO_DEVICE };
    case 'prefer_on_device':
      if (cloudOk) return { mode: 'prefer_on_device' };
      return deviceReady ? { mode: 'only_on_device' } : { mode: null, note: `${blocked}; ${NO_DEVICE}` };
    case 'prefer_in_cloud':
      if (cloudOk) return { mode: 'prefer_in_cloud' };
      return deviceReady ? { mode: 'only_on_device' } : { mode: null, note: `${blocked}; ${NO_DEVICE}` };
    case 'only_in_cloud':
      return cloudOk ? { mode: 'only_in_cloud' } : { mode: null, note: blocked ?? undefined };
  }
}

const SDK_MODE = {
  only_on_device: InferenceMode.ONLY_ON_DEVICE,
  prefer_on_device: InferenceMode.PREFER_ON_DEVICE,
  prefer_in_cloud: InferenceMode.PREFER_IN_CLOUD,
  only_in_cloud: InferenceMode.ONLY_IN_CLOUD,
} as const;

// ---------- model construction ----------

export interface CallSpec {
  feature: FeatureId;
  /** Remote Config key holding the requested mode for this feature, e.g. 'mode_facts'. */
  modeKey: ConfigKey;
  modelKey: 'model_main' | 'model_lite';
  system: string;
  /** JSON schema for structured answers; omit for free text. */
  schema?: object;
  image?: { mimeType: 'image/jpeg' | 'image/png'; base64: string };
  maxOutputTokens?: number;
  /** Cloud thinking level: a single check stays at the minimum; drafting a reply may think a little. Default 'thinking_check'. */
  thinkingKey?: 'thinking_check' | 'thinking_assist';
  /** Plain words for the receipt when the cloud answers, e.g. "the draft (212 characters)". */
  uploadDescription: string;
  /** Shown on the receipt when nothing else is noted, e.g. "warm-up". */
  label?: string;
}

const modelCache = new Map<string, GenerativeModel>();

function buildModel(spec: CallSpec, mode: RequestedMode): { model: GenerativeModel; name: string } {
  const name = cfg(spec.modelKey);
  const thinkingLevel = cfg(spec.thinkingKey ?? 'thinking_check') as ThinkingLevel;
  const timeout = cfgNum('cloud_timeout_ms');
  const key = [spec.feature, mode, name, spec.image ? 'img' : 'txt', spec.system, spec.schema ? 'json' : 'text', thinkingLevel, timeout].join('|');
  let model = modelCache.get(key);
  if (!model) {
    model = getGenerativeModel(ai, {
      mode: SDK_MODE[mode],
      onDeviceParams: {
        createOptions: {
          expectedInputs: spec.image
            ? [{ type: 'text', languages: ['en'] }, { type: 'image' }]
            : [{ type: 'text', languages: ['en'] }],
          expectedOutputs: [{ type: 'text', languages: ['en'] }],
          initialPrompts: [{ role: 'system', content: [{ type: 'text', value: spec.system }] }],
        },
        promptOptions: spec.schema ? { responseConstraint: spec.schema } : undefined,
      },
      inCloudParams: {
        model: name,
        systemInstruction: spec.system,
        generationConfig: spec.schema
          ? {
              responseMimeType: 'application/json',
              responseJsonSchema: spec.schema as Record<string, unknown>,
              maxOutputTokens: spec.maxOutputTokens ?? 1024,
              thinkingConfig: { thinkingLevel },
            }
          : { maxOutputTokens: spec.maxOutputTokens ?? 512, thinkingConfig: { thinkingLevel } },
      },
    }, { timeout });
    modelCache.set(key, model);
  }
  return { model, name };
}

/** Exposed so the UI can start the Nano download from a click (Chrome requires a user gesture). */
export function deviceModelForDownload(): GenerativeModel {
  return getGenerativeModel(ai, { mode: InferenceMode.PREFER_ON_DEVICE });
}

// ---------- running a call ----------

function stripFences(text: string): string {
  const t = text.trim();
  const m = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return m ? m[1] : t;
}

function sourceOf(raw: unknown, mode: RequestedMode): Source {
  if (raw === 'on_device') return 'ON_DEVICE';
  if (raw === 'in_cloud') return 'IN_CLOUD';
  return mode === 'only_on_device' ? 'ON_DEVICE' : 'IN_CLOUD';
}

function usageOf(meta: UsageMetadata | undefined): TokenUsage | undefined {
  if (!meta) return undefined;
  return {
    inputTokens: meta.promptTokenCount ?? 0,
    outputTokens: (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0),
  };
}

function shortError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.replace(/^\s*\[[^\]]*\]\s*/, '').slice(0, 140);
}

/**
 * One routed model call. Parses JSON when a schema is given. Every outcome, including "no model
 * could answer", is written to the AI receipts.
 */
export async function runModel<T>(spec: CallSpec, prompt: string): Promise<AIResult<T>> {
  const requested = cfg(spec.modeKey) as RequestedMode;
  const device = await onDeviceStatus(Boolean(spec.image));
  const route = resolveRoute({ requested, override, device, cloudBlocked: cloudBlocked() });
  const t0 = performance.now();

  let usage: TokenUsage | undefined;
  const finish = (r: AIResult<T>): AIResult<T> => {
    receipts.add({
      feature: spec.feature,
      requestedMode: requested,
      source: r.source,
      latencyMs: r.latencyMs,
      model: r.model,
      leftDevice: r.leftDevice,
      note: r.note ?? spec.label,
      usage,
    });
    return r;
  };

  if (!route.mode) {
    return finish({ data: null, source: 'RULES', latencyMs: 0, model: 'none', leftDevice: null, note: route.note });
  }

  let built: { model: GenerativeModel; name: string };
  try {
    built = buildModel(spec, route.mode);
  } catch (e) {
    return finish({ data: null, source: 'RULES', latencyMs: 0, model: 'none', leftDevice: null, note: shortError(e) });
  }
  const { model, name } = built;
  const parts: (string | Part)[] = spec.image
    ? [prompt, { type: 'inlineData', inlineData: { mimeType: spec.image.mimeType, data: spec.image.base64 } }]
    : [prompt];

  try {
    const result = await model.generateContent(parts);
    const latencyMs = Math.round(performance.now() - t0);
    usage = usageOf(result.response.usageMetadata);
    const source = sourceOf(result.response.inferenceSource, route.mode);
    const modelLabel = source === 'ON_DEVICE' ? 'gemini-nano' : name;
    const leftDevice = source === 'IN_CLOUD' ? spec.uploadDescription : null;

    if (route.mode === 'only_on_device' && source !== 'ON_DEVICE') {
      return finish({ data: null, source, latencyMs, model: modelLabel, leftDevice, note: 'answer did not come from this device, discarded' });
    }

    const text = result.response.text();
    if (!spec.schema) {
      return finish({ data: text.trim() as T, source, latencyMs, model: modelLabel, leftDevice });
    }
    try {
      const data = JSON.parse(stripFences(text)) as T;
      return finish({ data, source, latencyMs, model: modelLabel, leftDevice });
    } catch {
      return finish({ data: null, source, latencyMs, model: modelLabel, leftDevice, note: 'unreadable answer' });
    }
  } catch (e) {
    const latencyMs = Math.round(performance.now() - t0);
    const source: Source = route.mode === 'only_on_device' ? 'ON_DEVICE' : 'IN_CLOUD';
    return finish({ data: null, source, latencyMs, model: source === 'ON_DEVICE' ? 'gemini-nano' : name, leftDevice: null, note: shortError(e) });
  }
}
