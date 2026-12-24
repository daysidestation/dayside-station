import { useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { usePianoMidi } from './PianoMidiContext.jsx';
import { usePianoUser } from './PianoUserContext.jsx';
import { usePianoKioskConfig } from './PianoConfig.jsx';
import { usePianoPlayback } from './usePianoPlayback.js';
import { KIOSK_DEVICE_ID } from './kioskDeviceIdentity.js';
import { useMashWatch } from './useMashWatch.js';
import { useStage } from './stage/StageContext.js';

/** Shell-level mount of the key-mash watch; renders only its (non-blocking) toast. */
export default function MashWatch() {
  const { config, basePath } = usePianoKioskConfig();
  const { subscribe, sendLocalControl, outputConnected } = usePianoMidi();
  const { currentUser, currentProfile } = usePianoUser();
  const { playing, videoActive } = usePianoPlayback();
  const { held: stageHeld } = useStage();
  const navigate = useNavigate();
  const location = useLocation();

  const context = useCallback(() => {
    const rel = location.pathname.startsWith(basePath) ? location.pathname.slice(basePath.length) : location.pathname;
    const screen = rel.replace(/^\/+/, '').split('/')[0] || 'home';
    return { screen, path: location.pathname, playing: !!playing, video: !!videoActive, learnerName: currentProfile?.name ?? null };
  }, [location.pathname, basePath, playing, videoActive, currentProfile]);

  const { toast } = useMashWatch({
    subscribe,
    mashing: config.mashing,
    learnerId: currentUser,
    sendLocalControl,
    outputConnected,
    // During a live event the phone decides what is on screen: banging keys never opens the menu.
    goHome: () => { if (!stageHeld) navigate(basePath); },
    friction: (kind) => {
      if (!KIOSK_DEVICE_ID) return undefined;
      return DaysideAPI(`api/v1/device/${encodeURIComponent(KIOSK_DEVICE_ID)}/friction-ping`, { kind }, 'POST').catch(() => {});
    },
    notify: (payload) => DaysideAPI('api/v1/piano/mash-notify', payload, 'POST').catch(() => {}),
    context,
  });

  if (!toast) return null;
  return (
    <div role="status" aria-live="polite" data-testid="mash-toast" style={{
      position: 'fixed', left: '50%', bottom: 32, transform: 'translateX(-50%)', zIndex: 9000,
      pointerEvents: 'none', padding: '14px 28px', borderRadius: 14, fontSize: 24,
      background: 'rgba(20,20,24,0.92)', color: '#fff', maxWidth: '80%', textAlign: 'center',
    }}>{toast}</div>
  );
}
