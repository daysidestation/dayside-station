import { useEffect, useMemo, useRef, useState } from 'react';
import getLogger from '../../../../../../../frontend/src/lib/logging/Logger.js';
import { TouchButton } from '../../../../../../../frontend/src/lib/ui/index.js';
import { ASK_COPY, ASK_POLL_MS, answerCopy, raiseApproval, readApproval, refusalCopy } from './askParent.js';

/**
 * "Ask an admin" on the games lock. One tap raises a request; the kiosk then
 * reads it until an approver answers or it runs out, and says what happened. A
 * grant unlocks Games on its own (the access hook follows State Gates); this
 * only shows the answer. A piano or learner the household has not set up to
 * ask gets no button after the first refusal.
 */
export default function AskParent({ learnerId, deviceId = null, onAnswered = null }) {
  const log = useMemo(() => getLogger().child({ component: 'piano-ask-parent' }), []);
  const [requestId, setRequestId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [line, setLine] = useState(null);
  // The lock re-renders on every access refresh; the poll must not restart with it.
  const answeredRef = useRef(onAnswered);
  answeredRef.current = onAnswered;

  useEffect(() => {
    setRequestId(null); setLine(null); setUnavailable(false);
  }, [learnerId]);

  useEffect(() => {
    if (!requestId) return () => {};
    let cancelled = false;
    const read = async () => {
      try {
        const request = await readApproval(requestId);
        if (cancelled) return;
        const answer = answerCopy(request);
        if (!answer) return;
        setLine(answer);
        setRequestId(null);
        log.info('piano.ask-parent.answered', { learnerId, requestId, status: request.status });
        answeredRef.current?.(request);
      } catch (error) {
        log.warn('piano.ask-parent.read-failed', { learnerId, requestId, status: error?.status ?? null });
      }
    };
    const timer = setInterval(read, ASK_POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [requestId, learnerId, log]);

  const ask = async () => {
    setBusy(true);
    setLine(null);
    try {
      const res = await raiseApproval(learnerId, deviceId);
      setRequestId(res?.requestId ?? null);
      setLine({ tone: 'wait', text: ASK_COPY.waiting });
      log.info('piano.ask-parent.raised', { learnerId, requestId: res?.requestId ?? null });
    } catch (error) {
      const refused = refusalCopy(error);
      log.warn('piano.ask-parent.refused', { learnerId, status: error?.status ?? null, code: error?.body?.code ?? null });
      if (refused.unavailable) setUnavailable(true);
      setLine(refused.text ? { tone: 'warn', text: refused.text } : null);
    } finally {
      setBusy(false);
    }
  };

  if (unavailable) return null;
  const waiting = Boolean(requestId);
  return (
    <div className="piano-school-lock__ask" aria-busy={busy}>
      {!waiting && (
        <TouchButton variant="secondary" className="piano-school-lock__ask-button" onClick={ask} disabled={busy}>
          {busy ? ASK_COPY.asking : ASK_COPY.button}
        </TouchButton>
      )}
      <p className={`piano-school-lock__sentence${line ? ` piano-school-lock__sentence--${line.tone}` : ''}`} role="status" aria-live="polite">
        {line?.text ?? ''}
      </p>
    </div>
  );
}
