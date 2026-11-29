import type { DeviceStatus } from './types';

/** Minimal shape of Chrome's built-in Prompt API global that we read directly. */
interface LanguageModelStatic {
  availability(options?: {
    expectedInputs?: { type: string; languages?: string[] }[];
    expectedOutputs?: { type: string; languages?: string[] }[];
  }): Promise<'available' | 'downloadable' | 'downloading' | 'unavailable'>;
}

function languageModel(): LanguageModelStatic | undefined {
  return (globalThis as { LanguageModel?: LanguageModelStatic }).LanguageModel;
}

let cached: { at: number; status: DeviceStatus } | null = null;
const listeners = new Set<(s: DeviceStatus) => void>();

/**
 * Whether Gemini Nano can answer here. We check this ourselves before every on-device-only
 * call: without the Prompt API global, the SDK's only_on_device mode can quietly reach the cloud.
 */
export async function onDeviceStatus(withImage = false): Promise<DeviceStatus> {
  if (!withImage && cached && Date.now() - cached.at < 5_000) return cached.status;
  const lm = languageModel();
  let status: DeviceStatus;
  if (!lm) {
    status = 'unsupported';
  } else {
    try {
      status = await lm.availability({
        expectedInputs: withImage
          ? [{ type: 'text', languages: ['en'] }, { type: 'image' }]
          : [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
      });
    } catch {
      status = 'unavailable';
    }
  }
  if (!withImage) {
    const changed = cached?.status !== status;
    cached = { at: Date.now(), status };
    if (changed) listeners.forEach((l) => l(status));
  }
  return status;
}

export function onStatusChange(cb: (s: DeviceStatus) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** For tests and for the "under the hood" refresh button. */
export function resetStatusCache(): void {
  cached = null;
}
