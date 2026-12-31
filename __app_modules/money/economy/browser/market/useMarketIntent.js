import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import getLogger from '@/lib/logging/Logger.js';
import { marketApi, waitForIntent } from './marketApi.js';

/**
 * Open an intent and wait for the finger(s) at the reader.
 *   const { start, cancel, phase, intent, error, result } = useMarketIntent();
 *   phase: idle | opening | waiting | done | failed | expired | refused
 * `waitingFor` names the person whose finger is needed next.
 */
export function useMarketIntent({ cancelOnUnmount = false } = {}) {
  const logger = useMemo(() => getLogger().child({ component: 'economy-intent' }), []);
  const [phase, setPhase] = useState('idle');
  const [intent, setIntent] = useState(null);
  const [error, setError] = useState(null);
  const abort = useRef(null);

  useEffect(() => () => abort.current?.abort(), []);

  const start = useCallback(async (request) => {
    abort.current?.abort();
    const ctl = new AbortController(); abort.current = ctl;
    setPhase('opening'); setError(null); setIntent(null);
    const opened = await marketApi.openIntent(request);
    if (!opened.ok) { setPhase('refused'); setError(opened); logger.info('intent.refused', { action: request.action, code: opened.code }); return { state: 'refused', error: opened }; }
    // The host may close while POST is in flight. Retire its pending reader
    // prompt even if the intent id only arrives after unmount.
    const retire = () => { void marketApi.cancelIntent(opened.value.id); };
    if (cancelOnUnmount && ctl.signal.aborted) {
      retire();
      return { state: 'cancelled' };
    }
    if (cancelOnUnmount) ctl.signal.addEventListener('abort', retire, { once: true });
    setIntent(opened.value); setPhase('waiting');
    const logId = opened.value.id.startsWith('review_') ? undefined : opened.value.id;
    logger.info('intent.opened', { id: logId, action: request.action });
    const r = await waitForIntent(opened.value.id, { signal: ctl.signal, onUpdate: setIntent });
    ctl.signal.removeEventListener('abort', retire);
    if (ctl.signal.aborted) return { state: 'cancelled' };
    setIntent(r.intent);
    setPhase(r.state === 'done' ? 'done' : r.state);
    if (r.state === 'failed') setError({ code: r.intent?.error?.code, message: r.intent?.error?.message });
    logger.info('intent.finished', { id: logId, state: r.state, code: r.intent?.error?.code || null });
    return r;
  }, [logger, cancelOnUnmount]);

  const cancel = useCallback(async () => {
    abort.current?.abort();
    if (!cancelOnUnmount && intent?.id && intent.state === 'open') await marketApi.cancelIntent(intent.id);
    setPhase('idle'); setIntent(null);
  }, [intent, cancelOnUnmount]);

  const waitingFor = intent?.parties?.find((p) => !(intent.confirmed || []).includes(p)) ?? null;
  return { start, cancel, phase, intent, error, result: intent?.result ?? null, waitingFor };
}
