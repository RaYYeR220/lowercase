import { useCallback, useEffect, useRef, useState } from 'react';
import { detectThreat } from '@lowercase/shared';
import { cfgNum } from '../config/rc';
import { checkTone, quickTone, ruleHighlights } from '../ai/features/tone';
import { threatLexicon } from '../ai/features/lexicon';
import type { Source, ToneCheck } from '../ai/types';
import type { CheckedBy } from '../data/types';

export type Stage = 'idle' | 'highlighting' | 'suggesting' | 'checking-send';

export interface ComposerState {
  draft: string;
  stage: Stage;
  /** Highlights for the current draft (model or rules) and where they came from. */
  live: ToneCheck | null;
  liveSource: Source | null;
  liveLatencyMs: number | null;
  /** A calmer version that passed the facts lock, when there is one. */
  suggestion: ToneCheck | null;
  suggestionSource: Source | null;
  suggestionLatencyMs: number | null;
  note: string | null;
  /** True once the parent accepted the suggestion (and true→edited when they change it after). */
  assist: 'none' | 'accepted' | 'edited';
}

const EMPTY: ComposerState = {
  draft: '',
  stage: 'idle',
  live: null,
  liveSource: null,
  liveLatencyMs: null,
  suggestion: null,
  suggestionSource: null,
  suggestionLatencyMs: null,
  note: null,
  assist: 'none',
};

export interface SendPayload {
  text: string;
  assist: 'none' | 'accepted' | 'edited';
  checkedBy: CheckedBy;
}

/**
 * The composer's brain. With an on-device model: every typing pause runs a quick on-device check
 * (highlights), then a second on-device call for a calmer version when the draft is tense or hostile.
 * Without one: rules-only highlights while typing, and one check at send time on text that is
 * being sent anyway (held for at most `send_hold_ms`).
 */
export function useComposer(opts: { kidNames: string[]; deviceReady: boolean; onSend: (p: SendPayload) => Promise<void> }) {
  const [s, setS] = useState<ComposerState>(EMPTY);
  const version = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { kidNames, deviceReady, onSend } = opts;

  const runLive = useCallback(
    async (draft: string, v: number) => {
      setS((p) => ({ ...p, stage: 'highlighting' }));
      const quick = await quickTone(draft, kidNames);
      if (version.current !== v) return;
      if (!quick.data) {
        setS((p) => ({ ...p, stage: 'idle', live: ruleHighlights(draft), liveSource: 'RULES', note: quick.note ?? null }));
        return;
      }
      setS((p) => ({ ...p, live: quick.data, liveSource: quick.source, liveLatencyMs: quick.latencyMs, note: quick.note ?? null }));
      if (quick.data.level !== 'tense' && quick.data.level !== 'hostile') {
        setS((p) => ({ ...p, stage: 'idle', suggestion: null }));
        return;
      }
      setS((p) => ({ ...p, stage: 'suggesting' }));
      const full = await checkTone(draft, { kidNames, trigger: 'pause' });
      if (version.current !== v) return;
      setS((p) => ({
        ...p,
        stage: 'idle',
        suggestion: full.data?.suggestion ? full.data : null,
        suggestionSource: full.source,
        suggestionLatencyMs: full.latencyMs,
        note: full.note ?? p.note,
      }));
    },
    [kidNames],
  );

  const setDraft = useCallback(
    (draft: string) => {
      const v = ++version.current;
      if (timer.current) clearTimeout(timer.current);
      setS((p) => {
        const threat = detectThreat(draft, threatLexicon()).threat;
        const rules = draft.trim() ? ruleHighlights(draft) : null;
        return {
          ...p,
          draft,
          assist: p.assist === 'accepted' ? 'edited' : p.assist,
          // Rules answer instantly; the model replaces them after the pause when there is one.
          live: threat || !deviceReady ? rules : p.live,
          liveSource: threat || !deviceReady ? (rules ? 'RULES' : null) : p.liveSource,
          suggestion: null,
          stage: 'idle',
        };
      });
      if (!deviceReady || !draft.trim() || detectThreat(draft, threatLexicon()).threat) return;
      timer.current = setTimeout(() => void runLive(draft, v), cfgNum('tone_debounce_ms'));
    },
    [deviceReady, runLive],
  );

  const acceptSuggestion = useCallback(() => {
    setS((p) => (p.suggestion ? { ...p, draft: p.suggestion.suggestion, assist: 'accepted', suggestion: null, live: null } : p));
  }, []);

  const dismissSuggestion = useCallback(() => setS((p) => ({ ...p, suggestion: null })), []);

  const reset = useCallback(() => {
    version.current++;
    if (timer.current) clearTimeout(timer.current);
    setS(EMPTY);
  }, []);

  /**
   * Send. Without an on-device model the draft gets one check first; when that check offers a calmer
   * version, sending pauses so the parent can choose. `force` sends exactly what was typed.
   */
  const send = useCallback(
    async (force = false): Promise<'sent' | 'held'> => {
      const text = s.draft.trim();
      if (!text) return 'held';
      let checkedBy: CheckedBy = s.liveSource ?? 'NONE';
      if (!force && !deviceReady && s.assist === 'none') {
        const v = ++version.current;
        setS((p) => ({ ...p, stage: 'checking-send' }));
        const hold = cfgNum('send_hold_ms');
        const timeout = new Promise<null>((r) => setTimeout(() => r(null), hold));
        const res = await Promise.race([checkTone(text, { kidNames, trigger: 'send' }), timeout]);
        if (version.current !== v) return 'held';
        if (res?.data) {
          checkedBy = res.source;
          if (res.data.level === 'threat' || res.data.suggestion) {
            setS((p) => ({
              ...p,
              stage: 'idle',
              live: res.data,
              liveSource: res.source,
              suggestion: res.data?.suggestion ? res.data : null,
              suggestionSource: res.source,
              suggestionLatencyMs: res.latencyMs,
            }));
            return 'held';
          }
        }
      } else if (!force && s.live?.level === 'threat') {
        return 'held';
      }
      await onSend({ text, assist: s.assist, checkedBy });
      reset();
      return 'sent';
    },
    [s, deviceReady, kidNames, onSend, reset],
  );

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return { state: s, setDraft, acceptSuggestion, dismissSuggestion, send, reset };
}
