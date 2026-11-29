import type { Content } from 'firebase/ai';
import { cfg } from '../../config/rc';
import { cloudBlocked, getOverride, runModel } from '../router';
import type { AIResult, RequestedMode, ThreadLine } from '../types';
import { cloudModel, errorNote, record } from './cloudChat';

function threadText(thread: ThreadLine[], names: { a: string; b: string }, limit: number): string {
  return thread
    .slice(-limit)
    .map((l) => `${names[l.seat]}: ${l.text}`)
    .join('\n');
}

/**
 * "Help me reply": a multi-turn chat in the cloud. Offline (or with cloud features paused) it falls
 * back to one on-device answer over the last few messages, because the on-device model is single-turn.
 */
export function startReplyChat(thread: ThreadLine[], me: 'a' | 'b', names: { a: string; b: string }) {
  const history: Content[] = [];
  const system = `${cfg('prompt_reply')}\n\nYou are helping ${names[me]}. Recent thread:\n${threadText(thread, names, 20)}`;

  return {
    async send(message: string): Promise<AIResult<string>> {
      const requested = cfg('mode_reply') as RequestedMode;
      if (cloudBlocked() === null && getOverride() !== 'force-device') {
        const t0 = performance.now();
        const { model, name } = cloudModel('prefer_in_cloud', {
          modelKey: 'model_main',
          systemInstruction: system,
          generationConfig: { maxOutputTokens: 600 },
        });
        try {
          const chat = model.startChat({ history: [...history] });
          const res = await chat.sendMessage(message);
          const text = res.response.text().trim();
          const source = res.response.inferenceSource === 'on_device' ? 'ON_DEVICE' : 'IN_CLOUD';
          history.push({ role: 'user', parts: [{ type: 'text', text: message }] }, { role: 'model', parts: [{ type: 'text', text }] });
          const r = {
            data: text,
            source,
            latencyMs: Math.round(performance.now() - t0),
            model: source === 'ON_DEVICE' ? 'gemini-nano' : name,
            leftDevice: source === 'IN_CLOUD' ? 'the last 20 messages of the thread and your question' : null,
          } as const;
          record('reply', requested, r);
          return { ...r };
        } catch (e) {
          record('reply', requested, { source: 'IN_CLOUD', latencyMs: Math.round(performance.now() - t0), model: name, leftDevice: null, note: errorNote(e) });
          // fall through to the single-turn on-device answer
        }
      }
      return runModel<string>(
        {
          feature: 'reply',
          modeKey: 'mode_reply',
          modelKey: 'model_main',
          system: cfg('prompt_reply'),
          maxOutputTokens: 300,
          thinkingKey: 'thinking_assist',
          uploadDescription: 'the last 3 messages and your question',
        },
        `You are helping ${names[me]}. Last messages:\n${threadText(thread, names, 3)}\n\nQuestion: ${message}`,
      );
    },
  };
}
