import { getGenerativeModel, InferenceMode, type GenerativeModel, type ModelParams, type ThinkingLevel } from 'firebase/ai';
import { ai } from '../../firebase';
import { cfg, cfgNum } from '../../config/rc';
import { receipts } from '../receipts';
import type { FeatureId, RequestedMode, Source } from '../types';

/** A cloud model for features the on-device model can't do (multi-turn chat, tools). */
export function cloudModel(
  mode: 'prefer_in_cloud' | 'only_in_cloud',
  params: Omit<ModelParams, 'model'> & {
    modelKey: 'model_main' | 'model_lite';
    /** Remote Config key for the cloud thinking level; chat and tool turns default to 'thinking_assist'. */
    thinkingKey?: 'thinking_check' | 'thinking_assist';
  },
): { model: GenerativeModel; name: string } {
  const { modelKey, thinkingKey = 'thinking_assist', ...rest } = params;
  const name = cfg(modelKey);
  const thinkingConfig = { thinkingLevel: cfg(thinkingKey) as ThinkingLevel };
  const model = getGenerativeModel(
    ai,
    {
      mode: mode === 'prefer_in_cloud' ? InferenceMode.PREFER_IN_CLOUD : InferenceMode.ONLY_IN_CLOUD,
      inCloudParams: { model: name, ...rest, generationConfig: { ...rest.generationConfig, thinkingConfig } },
    },
    { timeout: cfgNum('cloud_timeout_ms') },
  );
  return { model, name };
}

export function record(
  feature: FeatureId,
  requestedMode: RequestedMode,
  r: { source: Source; latencyMs: number; model: string; leftDevice: string | null; note?: string },
): void {
  receipts.add({ feature, requestedMode, ...r });
}

export function errorNote(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.replace(/^\s*\[[^\]]*\]\s*/, '').slice(0, 140);
}
