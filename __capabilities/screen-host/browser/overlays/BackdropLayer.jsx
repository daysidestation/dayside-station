import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import ScreenSceneContext from '../providers/ScreenSceneContext.jsx';

/** A picture that has not said it is ready by now is shown as it is. */
export const BACKDROP_READY_MS = 8000;

/**
 * One picture that stays on the screen underneath whatever opens over it.
 *
 * It is told `covered` while it is not what a viewer sees: something is open over
 * it, or it is still loading on top of the picture it replaces. A covered picture
 * stays mounted and painted but plays, moves and reports nothing, so uncovering it
 * takes no request and no wait. The scene it publishes reaches the screen only
 * while it is the one on show.
 */
export function BackdropLayer({ entry, first, onShow, hidden, onReady }) {
  const { setArtScene } = useContext(ScreenSceneContext);
  const [scene, setScene] = useState(null);
  const reported = useRef(false);
  const sceneRef = entry.props?.sceneRef;

  const ready = useCallback(() => {
    if (reported.current) return;
    reported.current = true;
    onReady(entry.id);
  }, [entry.id, onReady]);
  useEffect(() => { if (scene?.ready) ready(); }, [scene?.ready, ready]);
  useEffect(() => {
    const timer = setTimeout(ready, BACKDROP_READY_MS);
    return () => clearTimeout(timer);
  }, [ready]);

  // A layer still loading is a scene all the same: the screen never says "home" from behind a picture.
  useEffect(() => {
    if (onShow) setArtScene(scene ?? { kind: 'art', ready: false, ...(sceneRef ? { ref: sceneRef } : {}) });
  }, [onShow, scene, sceneRef, setArtScene]);
  useEffect(() => (onShow ? () => setArtScene(null) : undefined), [onShow, setArtScene]);

  const setArtSceneActive = useCallback((value) => setScene(value ? { kind: 'art', ready: false } : null), []);
  const own = useMemo(() => ({
    artScene: scene, artSceneActive: Boolean(scene), setArtScene: setScene, setArtSceneActive,
  }), [scene, setArtSceneActive]);

  return (
    <div className="screen-overlay--backdrop" data-testid="screen-backdrop" data-on-show={onShow || undefined}
      data-shown={first || entry.ready || undefined} style={hidden ? { visibility: 'hidden' } : undefined}>
      <ScreenSceneContext.Provider value={own}>
        <entry.Component {...entry.props} covered={!onShow} />
      </ScreenSceneContext.Provider>
    </div>
  );
}

export default BackdropLayer;
