import { detectThreat, factsViewJsonSchema, type FactsView } from '@lowercase/shared';
import { cfg } from '../../config/rc';
import { runModel } from '../router';
import type { AIResult } from '../types';
import { threatLexicon } from './lexicon';

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [];
}

/**
 * The practical content of an incoming message. A threat found by the rules always wins over the
 * model, so a threat can never be summarised away.
 */
export async function readFactsView(message: string): Promise<AIResult<FactsView>> {
  const ruleThreat = detectThreat(message, threatLexicon()).threat;
  const r = await runModel<FactsView>(
    {
      feature: 'facts',
      modeKey: 'mode_facts',
      modelKey: 'model_main',
      system: cfg('prompt_facts'),
      schema: factsViewJsonSchema,
      maxOutputTokens: 400,
      uploadDescription: `the received message (${message.length} characters)`,
    },
    `Message received:\n${message}`,
  );
  if (!r.data || typeof r.data !== 'object') {
    return ruleThreat
      ? { ...r, data: { asks: [], deadlines: [], amounts: [], hostility: 'high', threat: true } }
      : { ...r, data: null };
  }
  const d = r.data as Partial<FactsView>;
  const hostility = d.hostility === 'none' || d.hostility === 'some' || d.hostility === 'high' ? d.hostility : 'some';
  return {
    ...r,
    data: {
      asks: strings(d.asks),
      deadlines: strings(d.deadlines),
      amounts: strings(d.amounts),
      hostility: ruleThreat ? 'high' : hostility,
      threat: ruleThreat || d.threat === true,
    },
  };
}
