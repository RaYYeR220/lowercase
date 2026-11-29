import { getLiveGenerativeModel, ResponseModality, startAudioConversation } from 'firebase/ai';
import { ai } from '../../firebase';
import { cfg, cfgBool, fill } from '../../config/rc';
import { cloudBlocked } from '../router';
import { record } from './cloudChat';

export type CallState = 'connecting' | 'listening' | 'ended' | 'error';

export interface CooldownCall {
  stop(): Promise<void>;
  state(): CallState;
  onState(cb: (s: CallState) => void): () => void;
}

/**
 * The cool-down call: a short voice conversation with a coach over the Gemini Live API before
 * replying to a hard message. Realtime voice only exists in the cloud, so it is off when offline.
 */
export async function startCooldownCall(contextText: string): Promise<CooldownCall> {
  let state: CallState = 'connecting';
  const listeners = new Set<(s: CallState) => void>();
  const set = (s: CallState) => {
    state = s;
    listeners.forEach((l) => l(s));
  };
  const blocked = cloudBlocked() ?? (cfgBool('feature_cooldown_call') ? null : 'cool-down call is turned off');
  if (blocked) throw new Error(blocked);

  const model = getLiveGenerativeModel(ai, {
    model: cfg('model_live'),
    generationConfig: { responseModalities: [ResponseModality.AUDIO] },
    systemInstruction: fill(cfg('prompt_cooldown'), { context: contextText.slice(0, 800) }),
  });
  const t0 = performance.now();
  const session = await model.connect();
  const controller = await startAudioConversation(session);
  record('reply', 'only_in_cloud', {
    source: 'IN_CLOUD',
    latencyMs: Math.round(performance.now() - t0),
    model: cfg('model_live'),
    leftDevice: 'your voice, live, for the length of the call',
    note: 'cool-down call (Live API)',
  });
  set('listening');

  return {
    async stop() {
      try {
        await controller.stop();
        await session.close();
      } finally {
        set('ended');
      }
    },
    state: () => state,
    onState(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}
