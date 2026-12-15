import { useCallback, useEffect, useRef, useState } from 'react';
import { DaysideAPI } from '../../../lib/api.mjs';
import { notifyFailure } from '../shared/feedback.js';
import { useUnsavedGuard } from '../shared/useUnsavedGuard.js';
import { BRIDGE_API, exposureBody } from './haBridgeModel.js';

/** How long edits gather before the whole exposure is saved. */
export const SAVE_DELAY_MS = 600;
/** Waits between retries of a save that failed for a reason that may pass. */
export const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000];

const PATH = `${BRIDGE_API}/exposure`;

/**
 * A failure worth retrying: the network (DaysideAPI marks it transient), the
 * server (5xx), a timeout (408) or a rate limit (429). Anything else,
 * including an error with no status, is final.
 */
export function isTransient(error) {
  const status = error?.status;
  return error?.transient === true || status >= 500 || status === 408 || status === 429;
}

function refusalMessage(error) {
  return error?.body?.error || error?.message || 'The server refused it';
}

/**
 * The household's exposure, edited in place, with no save step.
 *
 * Every change shows at once and is saved SAVE_DELAY_MS later: one PUT of
 * the whole exposure for a burst of edits, and one more after a PUT that
 * newer edits arrived during. Status: `pending` (waiting to save), `saving`,
 * `saved`, or `retrying`.
 *
 * - A refusal (4xx) puts back what the server last accepted and says the
 *   last change was undone, with the server's reason.
 * - A failure that may pass (network, 5xx) keeps the edits on screen and
 *   retries with backoff, and again on the next change.
 * - While anything is unsaved the admin unsaved-changes guard is armed, so
 *   closing the tab asks first.
 * - Leaving (unmount, or the browser's `pagehide`) stops all retries and
 *   follow-up saves. Unsaved edits are sent once with `keepalive`: on
 *   `pagehide` at once; on unmount after any save still on its way lands,
 *   so an older body can never land last. The browser may still drop that
 *   last request; nothing here can confirm it.
 *
 * @returns {{exposure, change: (update: (current) => next) => void, status: string}}
 */
export function useExposureAutosave(loaded, { onSaved } = {}) {
  const [exposure, setExposure] = useState(null);
  const [status, setStatusState] = useState('idle');
  const current = useRef(null);
  const accepted = useRef(null);
  const edits = useRef(0);
  const savedEdit = useRef(0);
  const sendingEdit = useRef(null);
  const timer = useRef(null);
  const failures = useRef(0);
  const mounted = useRef(true);
  const leaving = useRef(false);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    if (!loaded || current.current) return;
    const start = exposureBody(loaded);
    current.current = start;
    accepted.current = start;
    setExposure(start);
  }, [loaded]);

  const setStatus = useCallback((next) => {
    if (mounted.current) setStatusState(next);
  }, []);

  const show = useCallback((next) => {
    current.current = next;
    if (mounted.current) setExposure(next);
  }, []);

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const runRef = useRef(null);
  const schedule = (delay) => {
    clearTimer();
    timer.current = setTimeout(() => runRef.current(), delay);
  };

  /** The edits on screen, once, on a request the browser keeps alive past the page. */
  const sendKeepalive = () => {
    clearTimer();
    savedEdit.current = edits.current;
    DaysideAPI(PATH, exposureBody(current.current), 'PUT', { keepalive: true }).catch(() => {});
  };

  const fail = (error) => {
    if (isTransient(error)) {
      const delay = RETRY_DELAYS_MS[Math.min(failures.current, RETRY_DELAYS_MS.length - 1)];
      failures.current += 1;
      setStatus('retrying');
      if (!timer.current) schedule(delay);
      return;
    }
    clearTimer();
    failures.current = 0;
    savedEdit.current = edits.current;
    show(accepted.current);
    setStatus('idle');
    notifyFailure({ title: 'Change undone', message: `The last change was undone: ${refusalMessage(error)}` });
  };

  runRef.current = async () => {
    timer.current = null;
    if (leaving.current) return;
    // A save already on its way picks up these edits when it returns.
    if (sendingEdit.current !== null) return;
    const edit = edits.current;
    sendingEdit.current = edit;
    setStatus('saving');
    let saved = null;
    let failure = null;
    try {
      saved = exposureBody(await DaysideAPI(PATH, exposureBody(current.current), 'PUT'));
    } catch (error) {
      failure = error;
    }
    sendingEdit.current = null;
    if (leaving.current) {
      if (!failure) onSavedRef.current?.();
      // Edits newer than this save, not already sent at pagehide: once, kept alive.
      if (edit !== edits.current && edits.current !== savedEdit.current) sendKeepalive();
      return;
    }
    if (failure) {
      fail(failure);
      return;
    }
    failures.current = 0;
    accepted.current = saved;
    savedEdit.current = edit;
    if (edit === edits.current) {
      show(saved);
      setStatus('saved');
    } else if (!timer.current) {
      runRef.current();
    }
    onSavedRef.current?.();
  };

  const change = useCallback((update) => {
    if (!current.current) return;
    edits.current += 1;
    show(update(current.current));
    setStatus('pending');
    if (leaving.current) {
      // The page is going: no timers. A save on its way sends this when it lands.
      if (sendingEdit.current === null) sendKeepalive();
      return;
    }
    schedule(SAVE_DELAY_MS);
  }, [show, setStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Unsaved edits leave with the page. `immediate` (pagehide) sends now; an
   * unmount waits for a save still on its way, then sends what is newer.
   */
  const leave = useCallback((immediate) => {
    leaving.current = true;
    clearTimer();
    if (!current.current || edits.current === savedEdit.current) return;
    // A save on its way sends anything newer when it lands; pagehide cannot wait.
    if (sendingEdit.current !== null && (sendingEdit.current === edits.current || !immediate)) return;
    sendKeepalive();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    mounted.current = true;
    leaving.current = false;
    const onPageHide = () => leave(true);
    // A page restored from the back-forward cache is live again.
    const onPageShow = (event) => {
      if (!event.persisted) return;
      leaving.current = false;
      failures.current = 0;
      if (sendingEdit.current !== null) {
        setStatus('saving');
      } else if (edits.current !== savedEdit.current) {
        setStatus('pending');
        schedule(SAVE_DELAY_MS);
      } else {
        setStatus('idle');
      }
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      mounted.current = false;
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      leave(false);
    };
  }, [leave]); // eslint-disable-line react-hooks/exhaustive-deps

  useUnsavedGuard(['pending', 'saving', 'retrying'].includes(status), { label: 'home-assistant-exposure' });

  return { exposure, change, status };
}
