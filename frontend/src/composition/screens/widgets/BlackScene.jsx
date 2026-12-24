import { useEffect, useState } from 'react';
import { useScreenScene } from '../../../../../__capabilities/screen-host/browser/providers.mjs';
import { getActionBus } from '../../../lib/input/ActionBus.js';

/** `art:black`: a plain black screen. It reports itself like any art scene, so whoever asked knows it is up. */
export default function BlackScene({ sceneRef, commandId }) {
  const { setArtScene } = useScreenScene();
  const [visitId] = useState(() => `black-${Date.now().toString(36)}`);
  useEffect(() => {
    setArtScene({ kind: 'art', visitId, ...(sceneRef ? { ref: sceneRef } : {}), paused: false, ready: true });
    return () => setArtScene(null);
  }, [setArtScene, sceneRef, visitId]);
  useEffect(() => { if (commandId) getActionBus().emit('display:applied', { commandId }); }, [commandId]);
  return <div data-testid="black-scene" style={{ position: 'absolute', inset: 0, background: '#000', cursor: 'none' }} />;
}
