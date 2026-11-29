import { getGenerativeModel, InferenceMode, type GenerativeModel, type ModelParams } from 'firebase/ai';
import { ai } from '../../firebase';
import { cfg } from '../../config/rc';
import { receipts } from '../receipts';
import type { FeatureId, RequestedMode, Source } from '../types';

/** A cloud model for features the on-device model can't do (multi-turn chat, tools). */
export function cloudModel(
  mode: 'prefer_in_cloud' | 'only_in_cloud',
  params: Omit<ModelParams, 'model'> & { modelKey: 'model_main' | 'model_lite' },
): { model: GenerativeModel; name: string } {
  const { modelKey, ...rest } = params;
  const name = cfg(modelKey);
  const model = getGenerativeModel(ai, {
    mode: mode === 'prefer_in_cloud' ? InferenceMode.PREFER_IN_CLOUD : InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: { model: name, ...rest },
  });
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
