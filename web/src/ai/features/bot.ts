import { detectThreat } from '@lowercase/shared';
import { cfg } from '../../config/rc';
import { cloudBlocked } from '../router';
import type { AIResult, RequestedMode, ThreadLine } from '../types';
import { cloudModel, errorNote, record } from './cloudChat';
import { threatLexicon } from './lexicon';

const FALLBACK = 'Fine. Let me check and get back to you.';

/** Dan, the demo co-parent. Cloud only, on the lite model; never allowed to send a threat. */
export async function danReply(thread: ThreadLine[]): Promise<AIResult<string>> {
  const requested = cfg('mode_bot') as RequestedMode;
  const blocked = cloudBlocked();
  if (blocked) {
    const r = { source: 'RULES' as const, latencyMs: 0, model: 'none', leftDevice: null, note: `${blocked}: Dan is away` };
    record('bot', requested, r);
    return { data: null, ...r };
  }
  const { model, name } = cloudModel('only_in_cloud', {
    thinkingKey: 'thinking_check',
    modelKey: 'model_lite',
    systemInstruction: cfg('prompt_bot'),
    // Room for the thinking tokens the lite model spends before a one-line reply.
    generationConfig: { maxOutputTokens: 600 },
  });
  const transcript = thread
    .slice(-12)
    .map((l) => `${l.seat === 'a' ? 'Maya' : 'Dan'}: ${l.text}`)
    .join('\n');
  const t0 = performance.now();
  try {
    const res = await model.generateContent(`${transcript}\n\nWrite Dan's next message.`);
    let text = res.response.text().trim().replace(/^dan:\s*/i, '').replace(/^"|"$/g, '');
    if (!text || detectThreat(text, threatLexicon()).threat) text = FALLBACK;
    const r = {
      source: 'IN_CLOUD' as const,
      latencyMs: Math.round(performance.now() - t0),
      model: name,
      leftDevice: 'the demo thread (to write Dan’s reply)',
    };
    record('bot', requested, r);
    return { data: text.slice(0, 600), ...r };
  } catch (e) {
    const r = { source: 'IN_CLOUD' as const, latencyMs: Math.round(performance.now() - t0), model: name, leftDevice: null, note: errorNote(e) };
    record('bot', requested, r);
    return { data: null, ...r };
  }
}
