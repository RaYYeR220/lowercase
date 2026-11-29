import { useCallback, useEffect, useRef, useState } from 'react';
import { detectThreat } from '@lowercase/shared';
import { cfgBool, cfgNum } from '../config/rc';
import { checkTone, ruleHighlights } from '../ai/features/tone';
import { threatLexicon } from '../ai/features/lexicon';
import type { Source, ToneCheck } from '../ai/types';
import type { CheckedBy } from '../data/types';
import { decideAfterSecondOpinion, needsSecondOpinion } from './secondOpinion';

export type Stage = 'idle' | 'highlighting' | 'suggesting' | 'checking-send' | 'confirming' | 'sending';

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
  /** The cloud gave a second opinion on this message after Gemini Nano flagged it. */
  secondOpinion: boolean;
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
  secondOpinion: false,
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
  /** One send at a time: messages are permanent, so a double click must never write twice. */
  const sending = useRef(false);
  /** Text the parent already saw a check for and chose to keep; it is sent as written. */
  const kept = useRef<string | null>(null);
  const { kidNames, deviceReady, onSend } = opts;

  const runLive = useCallback(
    async (draft: string, v: number) => {
      // Rules highlights are already on screen; one on-device call adds the model's reading and,
      // when the draft runs hot, a calmer version that passed the facts lock.
      setS((p) => ({ ...p, stage: 'suggesting' }));
      let full: Awaited<ReturnType<typeof checkTone>>;
      try {
        full = await checkTone(draft, { kidNames, trigger: 'pause' });
      } catch (e) {
        if (version.current === v) setS((p) => ({ ...p, stage: 'idle', note: e instanceof Error ? e.message : String(e) }));
        return;
      }
      if (version.current !== v) return;
      if (!full.data) {
        setS((p) => ({ ...p, stage: 'idle', live: ruleHighlights(draft), liveSource: 'RULES', note: full.note ?? null }));
        return;
      }
      setS((p) => ({
        ...p,
        stage: 'idle',
        live: full.data,
        liveSource: full.source,
        liveLatencyMs: full.latencyMs,
        suggestion: full.data?.suggestion ? full.data : null,
        suggestionSource: full.source,
        suggestionLatencyMs: full.latencyMs,
        note: full.note ?? null,
      }));
    },
    [kidNames],
  );

  const setDraft = useCallback(
    (draft: string) => {
      const v = ++version.current;
      if (timer.current) clearTimeout(timer.current);
      setS((p) => {
        const rules = draft.trim() ? ruleHighlights(draft) : null;
        return {
          ...p,
          draft,
          // Clearing the box starts a new message; editing an accepted suggestion marks it edited.
          assist: !draft.trim() ? 'none' : p.assist === 'accepted' ? 'edited' : p.assist,
          secondOpinion: draft.trim() ? p.secondOpinion : false,
          // Rules answer instantly; the model replaces them after the pause when there is one.
          live: rules,
          liveSource: rules ? 'RULES' : null,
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

  const dismissSuggestion = useCallback(() => {
    setS((p) => {
      kept.current = p.draft.trim();
      return { ...p, suggestion: null };
    });
  }, []);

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
      if (!text || sending.current) return 'held';
      sending.current = true;
      try {
        let checkedBy: CheckedBy = s.liveSource ?? 'NONE';
        const alreadyKept = kept.current === text;
        if (!force && !alreadyKept && !deviceReady && s.assist === 'none') {
          const v = ++version.current;
          setS((p) => ({ ...p, stage: 'checking-send' }));
          const hold = cfgNum('send_hold_ms');
          const timeout = new Promise<null>((r) => setTimeout(() => r(null), hold));
          const res = await Promise.race([checkTone(text, { kidNames, trigger: 'send' }).catch(() => null), timeout]);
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
        } else if (
          s.live &&
          needsSecondOpinion({
            enabled: cfgBool('second_opinion'),
            deviceReady,
            force,
            alreadyKept,
            assist: s.assist,
            live: s.live,
            liveSource: s.liveSource,
          })
        ) {
          // Gemini Nano flagged this and it is being sent as typed: the cloud model reads the message
          // once before it goes. Unsent drafts never reach this point.
          const nano = s.live;
          const v = ++version.current;
          setS((p) => ({ ...p, stage: 'confirming' }));
          const hold = cfgNum('send_hold_ms');
          const timeout = new Promise<null>((r) => setTimeout(() => r(null), hold));
          const res = await Promise.race([checkTone(text, { kidNames, trigger: 'confirm' }).catch(() => null), timeout]);
          if (version.current !== v) return 'held';
          const outcome = decideAfterSecondOpinion(res, nano);
          if (outcome.action === 'hold-threat') {
            setS((p) => ({ ...p, stage: 'idle', live: outcome.check, liveSource: outcome.source, suggestion: null, secondOpinion: outcome.source === 'IN_CLOUD' }));
            return 'held';
          }
          if (outcome.action === 'hold-suggestion') {
            setS((p) => ({
              ...p,
              stage: 'idle',
              live: outcome.check,
              liveSource: outcome.source,
              liveLatencyMs: outcome.latencyMs,
              suggestion: outcome.check,
              suggestionSource: outcome.source,
              suggestionLatencyMs: outcome.latencyMs,
              secondOpinion: true,
              note: 'second opinion: the cloud model reads it the same way',
            }));
            return 'held';
          }
          checkedBy = outcome.checkedBy;
        } else if (!force && !alreadyKept && s.live?.level === 'threat') {
          return 'held';
        }
        if (s.secondOpinion && checkedBy !== 'NONE') checkedBy = 'DEVICE_THEN_CLOUD';
        setS((p) => ({ ...p, stage: 'sending' }));
        await onSend({ text, assist: s.assist, checkedBy });
        kept.current = null;
        reset();
        return 'sent';
      } catch (e) {
        // The draft stays so nothing the parent wrote is lost.
        setS((p) => ({ ...p, stage: 'idle', note: `Not sent: ${e instanceof Error ? e.message : String(e)}` }));
        return 'held';
      } finally {
        sending.current = false;
      }
    },
    [s, deviceReady, kidNames, onSend, reset],
  );

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return { state: s, setDraft, acceptSuggestion, dismissSuggestion, send, reset };
}
