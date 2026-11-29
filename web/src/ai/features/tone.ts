import {
  detectThreat,
  extractFacts,
  gateSuggestion,
  locateSpans,
  ruleTone,
  toneJsonSchema,
  type ToneResult,
} from '@lowercase/shared';
import { cfg } from '../../config/rc';
import { runModel } from '../router';
import type { AIResult, ToneCheck } from '../types';
import { threatLexicon } from './lexicon';

export interface ToneContext {
  kidNames: string[];
  /** 'pause' = live check while typing (on-device only); 'send' = the one check before sending. */
  trigger: 'pause' | 'send';
}

const LEVELS = new Set(['calm', 'tense', 'hostile', 'threat']);

function wellFormed(r: unknown): r is ToneResult {
  if (!r || typeof r !== 'object') return false;
  const o = r as Record<string, unknown>;
  return (
    typeof o.level === 'string' &&
    LEVELS.has(o.level) &&
    Array.isArray(o.spans) &&
    typeof (o.suggestion ?? '') === 'string'
  );
}

function threatResult(draft: string): ToneCheck {
  const rules = ruleTone(draft);
  return {
    level: 'threat',
    spans: rules.spans.map(({ text, kind, why }) => ({ text, kind, why })),
    located: rules.spans,
    suggestion: '',
    gate: { ok: false, missing: [] },
  };
}

/**
 * Tone check for an outgoing draft. Threats short-circuit before any model call and never get a
 * suggestion. Every suggestion must pass the facts lock; one retry names the missing facts.
 */
export async function checkTone(draft: string, ctx: ToneContext): Promise<AIResult<ToneCheck>> {
  const lexicon = threatLexicon();
  if (detectThreat(draft, lexicon).threat) {
    return { data: threatResult(draft), source: 'RULES', latencyMs: 0, model: 'none', leftDevice: null, note: 'threat: never rewritten' };
  }

  const spec = {
    feature: 'tone' as const,
    modeKey: ctx.trigger === 'pause' ? ('mode_tone_live' as const) : ('mode_tone_send' as const),
    modelKey: 'model_main' as const,
    system: cfg('prompt_tone'),
    schema: toneJsonSchema,
    maxOutputTokens: 600,
    uploadDescription: `the draft (${draft.length} characters)`,
  };

  const first = await runModel<ToneResult>(spec, `Message:\n${draft}`);
  if (!first.data) return { ...first, data: null };
  if (!wellFormed(first.data)) return { ...first, data: null, note: 'unreadable answer' };

  const result: ToneResult = { ...first.data, suggestion: (first.data.suggestion ?? '').trim() };
  if (result.level === 'threat' || detectThreat(result.suggestion, lexicon).threat) {
    return { ...first, data: { ...threatResult(draft), spans: result.spans, located: locateSpans(draft, result.spans) } };
  }

  const located = locateSpans(draft, result.spans);
  if (result.level === 'calm' || !result.suggestion || result.suggestion === draft.trim()) {
    return { ...first, data: { ...result, suggestion: '', located, gate: { ok: true, missing: [] } } };
  }

  let gate = gateSuggestion(draft, result.suggestion, { kidNames: ctx.kidNames });
  if (gate.ok) return { ...first, data: { ...result, located, gate } };

  // One retry that names every fact the rewrite must keep.
  const mustKeep = extractFacts(draft, { kidNames: ctx.kidNames }).map((f) => f.raw);
  const retry = await runModel<ToneResult>(
    { ...spec, maxOutputTokens: 600 },
    `Message:\n${draft}\n\nThe rewrite must include each of these exactly: ${mustKeep.join('; ')}.`,
  );
  const retrySuggestion = wellFormed(retry.data) ? (retry.data.suggestion ?? '').trim() : '';
  if (retrySuggestion && !detectThreat(retrySuggestion, lexicon).threat) {
    gate = gateSuggestion(draft, retrySuggestion, { kidNames: ctx.kidNames });
    if (gate.ok) {
      return {
        ...retry,
        latencyMs: first.latencyMs + retry.latencyMs,
        data: { ...result, suggestion: retrySuggestion, located, gate },
      };
    }
  }

  const missing = gate.missing.map((f) => f.raw).join(', ');
  return {
    ...first,
    data: { ...result, suggestion: '', located, gate },
    note: `suggestion dropped by the facts lock (missing ${missing})`,
  };
}

/** Rules-only highlights, used while typing when no on-device model is available. */
export function ruleHighlights(draft: string): ToneCheck {
  const rules = ruleTone(draft);
  return {
    level: rules.level,
    spans: rules.spans.map(({ text, kind, why }) => ({ text, kind, why })),
    located: rules.spans,
    suggestion: '',
    gate: { ok: true, missing: [] },
  };
}
