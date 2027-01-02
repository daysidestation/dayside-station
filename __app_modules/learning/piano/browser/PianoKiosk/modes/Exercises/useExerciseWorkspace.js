import { useCallback, useEffect, useState } from 'react';
import { dataOutcome } from '../../../../../../../frontend/src/lib/ui/dataOutcome.js';
import { pianoLearningApi } from './pianoLearningApi.js';

function pending(identity, revision, data = null) {
  return { identity, revision, data, loading: true, error: false };
}

// Compare the owner during render. Cleanup alone guards late responses but
// would leave the previous learner in the first commit after a switch.
export function useExerciseRead(read, identity, revision = 0) {
  const [state, setState] = useState(() => pending(identity, revision));
  if (state.identity !== identity) setState(pending(identity, revision));
  else if (state.revision !== revision) setState(pending(identity, revision, state.data));

  const refresh = useCallback(() => {
    setState(current => current.identity === identity
      ? pending(identity, current.revision, current.data) : current);
  }, [identity]);

  useEffect(() => {
    if (!state.loading || identity == null) return undefined;
    let alive = true;
    function finish(result) {
      if (!alive) return;
      const ok = result?.ok && result.data != null;
      const denied = result?.status === 401 || result?.status === 403;
      setState(current => current !== state ? current : {
        ...state, loading: false, error: !ok, data: ok ? result.data : denied ? null : state.data,
      });
    }
    Promise.resolve().then(() => alive && read(identity)).then(finish, () => finish(null));
    return () => { alive = false; };
  }, [identity, read, state]);

  return { ...state, refresh };
}

// Combine only reads needed to draw the same result, e.g. filtered rows
// need both the catalog and this player's progress.
export function exerciseSlot(data, ...reads) {
  const error = reads.some(read => read.error);
  const outcome = dataOutcome({ data: reads.every(read => read.data != null) ? data : null, error });
  return {
    outcome,
    onRetry: () => reads.filter(read => read.error).forEach(read => read.refresh()),
    refreshing: reads.some(read => read.loading && read.data != null),
    refreshFailed: error && outcome !== 'failed',
  };
}

export function useExerciseWorkspace(userId) {
  const library = useExerciseRead(pianoLearningApi.catalog, 'catalog');
  const practice = useExerciseRead(pianoLearningApi.learning, userId || 'guest');
  return { library, practice };
}
