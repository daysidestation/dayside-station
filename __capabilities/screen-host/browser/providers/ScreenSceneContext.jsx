import React, { createContext, useState, useCallback, useMemo } from 'react';

const ScreenSceneContext = createContext({ artScene: null, artSceneActive: false, setArtScene: () => {}, setArtSceneActive: () => {} });

export function ScreenSceneProvider({ children }) {
  const [artScene, setArtScene] = useState(null);
  // Compatibility for existing screensavers until they publish their state.
  const setArtSceneActive = useCallback(value => setArtScene(value ? {kind:'art', ready:false} : null), []);
  const value = useMemo(() => ({ artScene, artSceneActive: !!artScene, setArtScene, setArtSceneActive }), [artScene, setArtSceneActive]);
  return <ScreenSceneContext.Provider value={value}>{children}</ScreenSceneContext.Provider>;
}
export default ScreenSceneContext;
