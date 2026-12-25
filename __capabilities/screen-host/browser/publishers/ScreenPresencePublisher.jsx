import { useMemo, useSyncExternalStore } from 'react';
import { entries, listeners } from '../../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';
import { useMenuNavigationContext } from "../navigation/useMenuNavigationContext.js";
import { useScreenOverlay } from '../overlays/ScreenOverlayProvider.jsx';
import { useScreenScene } from '../providers/useScreenScene.js';
import { isContentActive } from '../screenActivity.js';
import { useScreenPresencePublisher } from './useScreenPresencePublisher.js';
import { useRegistryPlaybackState } from "../../../playback/browser/sessions.mjs";

const watchApp = (changed) => { listeners.add(changed); return () => listeners.delete(changed); };
/** The app open on this screen, by name, and the game session it holds once there is one. Text, so it compares by value. */
function openApp() {
  let id = null, game = null;
  for (const { value } of entries.values()) {
    if (value?.schema === 'app.running' && value.foreground && !value.parentId) id = value.payload.appId;
    const shared = value?.contexts?.find((context) => context.schema === 'sharedSession')?.payload;
    if (shared?.role === 'host') game = { sessionId: shared.sessionId, title: value.label };
  }
  return id ? JSON.stringify({ id, ...game }) : '';
}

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
  const app = useSyncExternalStore(watchApp, openApp);
  const scene = useMemo(() => {
    const named = app ? { app: JSON.parse(app) } : {};
    if (artSceneActive) return artScene || {kind:'art',ready:false};
    if (registered) return {kind:'media',paused:!registryPlaying,ready:true,...named};
    if (!active) return {kind:'home',ready:true};
    return {kind:'other',ready:true,...named};
  }, [app, artScene, artSceneActive, registered, registryPlaying, active]);
  useScreenPresencePublisher({ deviceId, active, playing, scene });
  return null;
}

export default ScreenPresencePublisher;
