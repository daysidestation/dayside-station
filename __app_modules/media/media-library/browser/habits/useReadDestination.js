// Reading something where Read says (useReadWhere.js): on that screen, or here.
import { useCallback } from 'react';
import { useDispatch } from '../cast/useDispatch.js';
import { usePickFor } from '../search/pickFor.js';
import { DOCUMENT, useReadWhere } from './useReadWhere.js';

/** @param {{ verb?: string }} [options] what the button says it does: "Read", or "Continue reading" */
export function useReadDestination({ verb } = {}) {
  const { dispatchToTarget } = useDispatch();
  const pick = usePickFor();
  const { elsewhere, asks, label, targetIds, screens, recordPlay } = useReadWhere({ verb });
  /** Sends it to the screen Read names, or to `to`. Resolves to the screens it was sent to. */
  const send = useCallback(async (show, title = null, to = targetIds) => {
    await dispatchToTarget({ targetIds: to, show, mode: 'fork', ...(title ? { title } : {}) });
    recordPlay(DOCUMENT, to);
    pick?.clear();
    return to;
  }, [dispatchToTarget, recordPlay, targetIds, pick]);
  /** Reading here on purpose, with a screen on offer, counts as a choice too. */
  const choseHere = useCallback(() => recordPlay(DOCUMENT, []), [recordPlay]);
  return { elsewhere, asks, label, screens, send, choseHere };
}

export default useReadDestination;
