import { useMemo, useRef, type ReactNode } from 'react';
import { extractFacts, type LocatedSpan } from '@lowercase/shared';
import { AIChip } from './Chips';
import { useComposer, type SendPayload } from './useComposer';

const KIND_LABEL: Record<string, string> = {
  blame: 'blame',
  absolute: 'always / never',
  sarcasm: 'sarcasm',
  insult: 'insult',
  old_grievance: 'old grievance',
  threat: 'threat',
  shouting: 'shouting',
};

interface Mark {
  start: number;
  end: number;
  kind: 'heat' | 'fact' | 'threat';
}

function factMarks(text: string, kidNames: string[]): Mark[] {
  const out: Mark[] = [];
  let from = 0;
  for (const f of extractFacts(text, { kidNames })) {
    const i = text.indexOf(f.raw, from);
    const at = i >= 0 ? i : text.indexOf(f.raw);
    if (at >= 0) {
      out.push({ start: at, end: at + f.raw.length, kind: 'fact' });
      from = at + f.raw.length;
    }
  }
  return out;
}

/** The draft with heat and facts marked, drawn behind the transparent textarea. */
function Highlights({ text, spans, kidNames }: { text: string; spans: LocatedSpan[]; kidNames: string[] }) {
  const parts = useMemo(() => {
    const marks: Mark[] = [
      ...spans.map((s) => ({ start: s.start, end: s.end, kind: s.kind === 'threat' ? ('threat' as const) : ('heat' as const) })),
      ...factMarks(text, kidNames),
    ].sort((a, b) => a.start - b.start || b.end - a.end);
    const nodes: ReactNode[] = [];
    let at = 0;
    for (const m of marks) {
      if (m.start < at) continue;
      if (m.start > at) nodes.push(text.slice(at, m.start));
      nodes.push(
        <mark key={`${m.start}-${m.kind}`} className={`hl hl-${m.kind}`}>
          {text.slice(m.start, m.end)}
        </mark>,
      );
      at = m.end;
    }
    nodes.push(text.slice(at) + '​');
    return nodes;
  }, [text, spans, kidNames]);
  return (
    <div className="composer-mirror" aria-hidden="true">
      {parts}
    </div>
  );
}

export function Composer(props: {
  kidNames: string[];
  deviceReady: boolean;
  placeholder: string;
  onSend: (p: SendPayload) => Promise<void>;
  onCooldown: (context: string) => void;
  onSafety: () => void;
}) {
  const { state: s, setDraft, acceptSuggestion, dismissSuggestion, send } = useComposer({
    kidNames: props.kidNames,
    deviceReady: props.deviceReady,
    onSend: props.onSend,
  });
  const ta = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const isThreat = s.live?.level === 'threat';
  const facts = useMemo(() => extractFacts(s.draft, { kidNames: props.kidNames }), [s.draft, props.kidNames]);
  const busy = s.stage === 'highlighting' || s.stage === 'suggesting';

  const status =
    s.stage === 'highlighting'
      ? 'checking · on this device'
      : s.stage === 'suggesting'
        ? 'writing a calmer version · on this device'
        : s.stage === 'checking-send'
          ? 'checking before sending · cloud'
          : s.stage === 'confirming'
            ? 'Gemini Nano flagged this · second opinion · cloud'
          : props.deviceReady
            ? 'checks as you type · on this device'
            : 'rules while you type · one check when you send';

  return (
    <div className={`composer${isThreat ? ' is-threat' : ''}`}>
      <div className="composer-head">
        <span className={`composer-status${busy || s.stage === 'checking-send' || s.stage === 'confirming' ? ' is-busy' : ''}`}>{status}</span>
        {s.liveSource && s.live && <AIChip source={s.liveSource} latencyMs={s.liveLatencyMs} />}
      </div>

      <div className="composer-field">
        <div ref={mirror} className="composer-mirror-wrap">
          <Highlights text={s.draft} spans={s.live?.located ?? []} kidNames={props.kidNames} />
        </div>
        <textarea
          ref={ta}
          value={s.draft}
          placeholder={props.placeholder}
          rows={3}
          aria-label="Message"
          onChange={(e) => setDraft(e.target.value)}
          onScroll={(e) => {
            if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send();
          }}
        />
      </div>

      {(s.live?.located.length ?? 0) > 0 && !isThreat && (
        <ul className="reasons" aria-label="Why it reads hot">
          {s.live!.located.map((sp, i) => (
            <li key={i}>
              <span className="reason-kind">{KIND_LABEL[sp.kind] ?? sp.kind}</span> “{sp.text}”
            </li>
          ))}
        </ul>
      )}

      {facts.length > 0 && (
        <ul className="facts" aria-label="Facts locked">
          {facts.map((f) => (
            <li key={`${f.kind}-${f.norm}`} className="fact-chip" title="locked: a suggestion that drops this is rejected">
              <Lock /> {f.raw}
            </li>
          ))}
        </ul>
      )}

      {isThreat && (
        <div className="threat-card" role="alert">
          <strong>This reads as a threat.</strong> lowercase never rewrites threats, and a judge may read this later.
          <div className="row">
            <button className="btn" onClick={() => props.onCooldown(s.draft)}>
              Talk it through first
            </button>
            <button className="btn btn-ghost" onClick={props.onSafety}>
              If you feel unsafe
            </button>
            <button className="btn btn-link" onClick={() => void send(true)}>
              Send as written
            </button>
          </div>
        </div>
      )}

      {s.suggestion && !isThreat && (
        <div className="suggestion">
          <div className="suggestion-head">
            <span>{s.secondOpinion ? 'Second opinion · calmer version' : 'Calmer version'}</span>
            <AIChip source={s.suggestionSource} latencyMs={s.suggestionLatencyMs} />
          </div>
          <p>{s.suggestion.suggestion}</p>
          <div className="suggestion-foot">
            <span className="kept">
              {facts.length > 0 ? `${facts.length} of ${facts.length} facts kept` : 'no facts to keep'} · you stay the author
            </span>
            <span className="row">
              <button className="btn btn-primary" onClick={acceptSuggestion}>
                Use it
              </button>
              <button className="btn btn-ghost" onClick={dismissSuggestion}>
                Keep mine
              </button>
            </span>
          </div>
        </div>
      )}

      {s.note && !s.suggestion && !isThreat && <p className="composer-note">{s.note}</p>}

      <div className="composer-actions">
        <span className="hint">{s.assist !== 'none' ? `wording: ${s.assist === 'accepted' ? 'suggested, accepted' : 'suggested, edited'}` : 'Ctrl + Enter to send'}</span>
        <button
          className="btn btn-primary"
          disabled={!s.draft.trim() || s.stage === 'checking-send' || s.stage === 'confirming' || s.stage === 'sending'}
          onClick={() => void send()}
        >
          {s.stage === 'checking-send' || s.stage === 'confirming' ? 'Checking…' : s.stage === 'sending' ? 'Sending…' : 'Send'}
        </button>
      </div>
    </div>
  );
}

export function Lock() {
  return (
    <svg className="lock" width="10" height="12" viewBox="0 0 10 12" aria-hidden="true">
      <rect x="1" y="5" width="8" height="6.5" rx="1.2" fill="currentColor" />
      <path d="M3 5V3.5a2 2 0 0 1 4 0V5" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}
