import { useMemo } from 'react';
import { useMenuNavigationContext } from "../navigation/useMenuNavigationContext.js";
import { useScreenOverlay } from '../overlays/ScreenOverlayProvider.jsx';
import { useScreenScene } from '../providers/useScreenScene.js';
import { isContentActive } from '../screenActivity.js';
import { useScreenPresencePublisher } from './useScreenPresencePublisher.js';
import { useRegistryPlaybackState } from "../../../playback/browser/sessions.mjs";

/**
 * Renderless: computes content-presence from the nav stack + overlay state and
 * publishes it for the backend ScreenPresenceService (drives office_tv_active)
 * and ScreenContentTracker. `playing` excludes ArtMode scenes (screensaver /
 * ambient presets), which are passive even though they own a fullscreen overlay.
 * When a legacy Player is registered in the playerSessionRegistry, its live
 * state is authoritative for `playing` (a paused player is not playing); when
 * nothing is registered (apps, readalong, etc.) the activity heuristic stands.
 * Must be mounted inside MenuNavigationProvider + ScreenOverlayProvider + ScreenSceneProvider.
 */
export function ScreenPresencePublisher({ deviceId }) {
  const { currentContent } = useMenuNavigationContext();
  const { hasOverlay } = useScreenOverlay();
  const { artScene, artSceneActive } = useScreenScene();
  const { registered, playing: registryPlaying } = useRegistryPlaybackState();
  const active = !!artSceneActive || registered || isContentActive(currentContent, hasOverlay);
  const playing = active && !artSceneActive && (registered ? registryPlaying : true);
  const scene = useMemo(() => {
    if (artSceneActive) return artScene || {kind:'art',ready:false};
    if (registered) return {kind:'media',paused:!registryPlaying,ready:true};
    if (!active) return {kind:'home',ready:true};
    return {kind:'other',ready:true};
  }, [artScene, artSceneActive, registered, registryPlaying, active]);
  useScreenPresencePublisher({ deviceId, active, playing, scene });
  return null;
}

export default ScreenPresencePublisher;
