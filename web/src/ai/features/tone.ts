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
  /**
   * 'pause' = live check while typing (on-device only); 'send' = the one check before sending;
   * 'confirm' = the cloud's second opinion on a message Gemini Nano flagged, read only when it is being sent.
   */
  trigger: 'pause' | 'send' | 'confirm';
}

const LEVELS = new Set(['calm', 'tense', 'hostile', 'threat']);
const PLACEHOLDER = /\[[^\]]{1,40}\]|\{[^}]{1,40}\}/;
/** Words that carry menace. A "calmer" version containing them is not calmer, so it is never offered. */
const MENACE = /\b(?:consequences?|regret|be sorry|warn(?:ed|ing)?|or else|what happens|i know where)\b/i;

/**
 * A suggestion is only offered when it can be sent as is: no template placeholders, and nothing
 * that reads as a warning (a small model can turn a veiled threat into a polite one).
 */
export function cleanSuggestion(s: unknown): string {
  const t = typeof s === 'string' ? s.trim().replace(/^"|"$/g, '') : '';
  return PLACEHOLDER.test(t) || MENACE.test(t) ? '' : t;
}

/**
 * Hot phrases only. A span that carries a fact (a day, a time, an amount, a child) stays only when
 * the rules also find heat in it, so logistics are never underlined as hostility.
 */
export function heatSpans(spans: ToneResult['spans'], kidNames: string[]): ToneResult['spans'] {
  return spans.filter((s) => {
    if (!s || typeof s.text !== 'string' || !s.text.trim()) return false;
    if (s.kind === 'threat') return true;
    if (extractFacts(s.text, { kidNames }).length === 0) return true;
    return ruleTone(s.text).spans.length > 0;
  });
}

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

const quickSchema = {
  type: 'object',
  properties: { level: (toneJsonSchema as { properties: Record<string, unknown> }).properties.level, spans: (toneJsonSchema as { properties: Record<string, unknown> }).properties.spans },
  required: ['level', 'spans'],
};

/**
 * First stage of the live check: level and hot phrases only, on the device, with a short answer
 * so highlights appear quickly. The suggestion comes from `checkTone` afterwards when needed.
 */
export async function quickTone(draft: string, kidNames: string[]): Promise<AIResult<ToneCheck>> {
  const lexicon = threatLexicon();
  if (detectThreat(draft, lexicon).threat) {
    return { data: threatResult(draft), source: 'RULES', latencyMs: 0, model: 'none', leftDevice: null, note: 'threat: never rewritten' };
  }
  const r = await runModel<{ level: ToneResult['level']; spans: ToneResult['spans'] }>(
    {
      feature: 'tone',
      modeKey: 'mode_tone_live',
      modelKey: 'model_main',
      system: cfg('prompt_tone_quick'),
      schema: quickSchema,
      maxOutputTokens: 250,
      uploadDescription: `the draft (${draft.length} characters)`,
    },
    `Message:\n${draft}`,
  );
  if (!r.data || !wellFormed({ ...r.data, suggestion: '' })) return { ...r, data: null };
  if (r.data.level === 'threat') return { ...r, data: threatResult(draft) };
  const spans = r.data.level === 'calm' ? [] : heatSpans(r.data.spans, kidNames);
  return {
    ...r,
    data: { level: r.data.level, spans, located: locateSpans(draft, spans), suggestion: '', gate: { ok: true, missing: [] } },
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
    modeKey:
      ctx.trigger === 'pause'
        ? ('mode_tone_live' as const)
        : ctx.trigger === 'confirm'
          ? ('mode_tone_confirm' as const)
          : ('mode_tone_send' as const),
    modelKey: 'model_main' as const,
    system: cfg('prompt_tone'),
    schema: toneJsonSchema,
    maxOutputTokens: 600,
    uploadDescription:
      ctx.trigger === 'confirm' ? `the message being sent (${draft.length} characters)` : `the draft (${draft.length} characters)`,
  };

  const first = await runModel<ToneResult>(spec, `Message:\n${draft}`);
  if (!first.data) return { ...first, data: null };
  if (!wellFormed(first.data)) return { ...first, data: null, note: 'unreadable answer' };

  const spans = heatSpans(first.data.spans, ctx.kidNames);
  const result: ToneResult = { ...first.data, spans, suggestion: cleanSuggestion(first.data.suggestion) };
  if (result.level === 'threat' || detectThreat(result.suggestion, lexicon).threat) {
    return { ...first, data: { ...threatResult(draft), spans, located: locateSpans(draft, spans) } };
  }

  if (result.level === 'calm') {
    return { ...first, data: { ...result, spans: [], suggestion: '', located: [], gate: { ok: true, missing: [] } } };
  }
  const located = locateSpans(draft, spans);
  if (!result.suggestion || result.suggestion === draft.trim()) {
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
  const retrySuggestion = wellFormed(retry.data) ? cleanSuggestion(retry.data.suggestion) : '';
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
