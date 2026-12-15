import { useCallback, useEffect, useRef, useState } from 'react';
import { DaysideAPI } from '../../../lib/api.mjs';
import { notifyFailure } from '../shared/feedback.js';
import { BRIDGE_API, exposureBody } from './haBridgeModel.js';

/** How long edits gather before the whole exposure is saved. */
export const SAVE_DELAY_MS = 600;

const EMPTY = { gates: [], triggers: [] };

function refusalMessage(error) {
  return error?.body?.error || error?.message || 'The exposure was not saved';
}

/**
 * The household's exposure, edited in place. Every change shows at once and
 * is saved shortly after (one PUT of the whole exposure for a burst of
 * edits). A refused save puts back what the server last accepted and says
 * why. A save still waiting when the page closes is sent then, not dropped.
 *
 * @returns {{exposure, change: (update: (current) => next) => void, status: 'idle'|'saving'|'saved'}}
 */
export function useExposureAutosave(loaded, { onSaved } = {}) {
  const [exposure, setExposure] = useState(null);
  const [status, setStatus] = useState('idle');
  const current = useRef(null);
  const accepted = useRef(null);
  const edits = useRef(0);
  const timer = useRef(null);
  const chain = useRef(Promise.resolve());
  const mounted = useRef(true);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    if (!loaded || current.current) return;
    const start = exposureBody(loaded ?? EMPTY);
    current.current = start;
    accepted.current = start;
    setExposure(start);
  }, [loaded]);

  const show = useCallback((next) => {
    current.current = next;
    if (mounted.current) setExposure(next);
  }, []);

  const save = useCallback(() => {
    timer.current = null;
    chain.current = chain.current.then(async () => {
      const edit = edits.current;
      const body = exposureBody(current.current);
      if (mounted.current) setStatus('saving');
      try {
        const saved = exposureBody(await DaysideAPI(`${BRIDGE_API}/exposure`, body, 'PUT'));
        accepted.current = saved;
        if (edit === edits.current) show(saved);
        if (mounted.current) setStatus('saved');
        onSavedRef.current?.();
      } catch (error) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        edits.current += 1;
        show(accepted.current);
        if (mounted.current) setStatus('idle');
        notifyFailure({ title: 'Not saved', message: refusalMessage(error) });
      }
    });
  }, [show]);

  const change = useCallback((update) => {
    if (!current.current) return;
    edits.current += 1;
    show(update(current.current));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(save, SAVE_DELAY_MS);
  }, [save, show]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) {
        clearTimeout(timer.current);
        save();
      }
    };
  }, [save]);

  return { exposure, change, status };
}
