import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { startCooldownCall, type CallState, type CooldownCall } from '../ai/features/live';

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <h3>{title}</h3>
          <button className="btn btn-ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function SafetySheet({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="If you feel unsafe" onClose={onClose}>
      <p>If you are in immediate danger, call your local emergency number (911 in the US).</p>
      <p>
        The National Domestic Violence Hotline is free and confidential, 24/7: call <a href="tel:18007997233">1-800-799-7233</a> or text START to 88788.
      </p>
      <p className="hint">lowercase never shares your location and never asks for it. Threats stay in your record exactly as written; export the record for your lawyer from the Record tab.</p>
    </Modal>
  );
}

/** The cool-down call: a voice conversation with a coach (Gemini Live API) before replying. */
export function CooldownCallModal({ context, onClose }: { context: string; onClose: () => void }) {
  const [state, setState] = useState<CallState | 'idle'>('idle');
  const [error, setError] = useState<string | null>(null);
  const call = useRef<CooldownCall | null>(null);

  useEffect(() => () => void call.current?.stop(), []);

  async function start() {
    setError(null);
    setState('connecting');
    try {
      const c = await startCooldownCall(context);
      call.current = c;
      c.onState(setState);
      setState(c.state());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState('error');
    }
  }

  return (
    <Modal title="Talk it through first" onClose={onClose}>
      <p>A short voice call with a calm coach before you reply. It hears your voice live through the cloud while the call is on; nothing is added to the record.</p>
      <blockquote className="original">{context.slice(0, 300)}</blockquote>
      {state === 'idle' || state === 'error' || state === 'ended' ? (
        <button className="btn btn-primary" onClick={() => void start()}>
          {state === 'ended' ? 'Call again' : 'Start the call'}
        </button>
      ) : (
        <div className="row">
          <span className="chip chip-in_cloud">
            <i className="dot" /> {state === 'connecting' ? 'connecting…' : 'listening · Gemini Live'}
          </span>
          <button className="btn" onClick={() => void call.current?.stop()}>
            End call
          </button>
        </div>
      )}
      {error && <p className="bad">Couldn’t start the call: {error}</p>}
    </Modal>
  );
}

export function SeatQr({ code, onClose }: { code: string; onClose: () => void }) {
  const [src, setSrc] = useState('');
  const url = `${location.origin}/seat/${code}`;
  useEffect(() => {
    void QRCode.toDataURL(url, { margin: 1, width: 240, errorCorrectionLevel: 'M' }).then(setSrc);
  }, [url]);
  return (
    <Modal title="Take Dan’s seat" onClose={onClose}>
      <p>Open this on a second device (the Android app, or another browser) to play Dan yourself. The bot goes quiet while you hold the seat.</p>
      {src && <img className="qr" src={src} width={240} height={240} alt={`QR code for ${url}`} />}
      <p>
        Code <code className="seat-code">{code}</code> · <a href={url}>{url}</a>
      </p>
      <p className="hint">Android app: enter the code on the first screen, or open lowercase://seat/{code}</p>
    </Modal>
  );
}
