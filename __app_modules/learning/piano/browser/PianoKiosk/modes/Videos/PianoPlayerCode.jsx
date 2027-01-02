import { useEffect, useLayoutEffect, useState } from 'react';
import { DataSlot } from '../../../../../../../frontend/src/lib/ui/DataSlot.jsx';
import { dataOutcome } from '../../../../../../../frontend/src/lib/ui/dataOutcome.js';
import Skeleton from '../../../../../../../frontend/src/lib/ui/Skeleton.jsx';
import { useLoadingRegion } from '../../../../../../../frontend/src/lib/ui/useLoadingRegion.js';
import { importWithLocalRecovery } from '../../../../../../../frontend/src/lib/chunkReload.js';

function VideoAreaShape() {
  return <Skeleton width="100%" height="100%" />;
}

// Resolve synchronously on later mounts, as React.lazy does. The player ref
// must already be attached when the parent's media binding runs on a warm visit.
let cachedModule;

// Keep the player's original DOM and ref intact once its code is available.
export default function PianoPlayerCode({ children, ready, onFailed }) {
  const [module, setModule] = useState(cachedModule);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (cachedModule) { setModule(cachedModule); return undefined; }
    let active = true;
    importWithLocalRecovery(() => import('../../../../../../media/media-library/browser/playback.mjs'))
      .then(value => {
        if (!value?.default) throw new Error('Player module unavailable');
        cachedModule = value;
        if (active) setModule(value);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);
  const outcome = dataOutcome({ data: module, error: failed });
  const timing = useLoadingRegion('PianoPlayerCode', 'player', outcome, 'code');
  useLayoutEffect(() => {
    ready.current = !!module;
    return () => { ready.current = false; };
  }, [module, ready]);
  useEffect(() => { if (failed) onFailed?.(); }, [failed, onFailed]);
  if (module) return children(module.default);
  // A browser can cache a rejected module URL for the life of the document.
  return <DataSlot timing={timing} outcome={outcome} placeholder={VideoAreaShape}
    style={{ height: '100%' }} name="player" onRetry={() => window.location.reload()} />;
}
