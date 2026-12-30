import { useEffect, useMemo } from 'react';
import { useSessionController } from './controller/useSessionController.js';
import { useDevice } from './fleet/useDevice.js';
import { useOpenDocument } from './fleet/useOpenDocument.js';
import { showsDocument } from './fleet/openDocument.js';
import { deviceName } from './fleet/deviceDisplay.js';
import { usePeek } from './peek/usePeek.js';
import { NavContext } from './shell/navContext.js';
import { LocalPlaybackOutcomes } from './shell/LocalPlaybackOutcomes.jsx';
import { DispatchProgressTray } from './cast/DispatchProgressTray.jsx';
import { TransportBar } from './shell/TransportBar.jsx';
import { EmbeddedQueue } from './shell/QueuePanel.jsx';
import { SeekBar } from './shell/SeekBar.jsx';
import { ReadingControls } from './shell/ReadingControls.jsx';
import { Button } from '@/lib/ui/Button.jsx';

function RemoteControls({ deviceId, onClose, activeOnly }) {
  const { device, entry } = useDevice(deviceId);
  const { enterPeek, exitPeek } = usePeek();
  useEffect(() => {
    enterPeek(deviceId);
    return () => exitPeek(deviceId);
  }, [deviceId, enterPeek, exitPeek]);
  const target = useMemo(() => ({ deviceId }), [deviceId]);
  const { snapshot } = useSessionController(target);
  const openDocument = useOpenDocument(deviceId);
  const reading = !!openDocument || showsDocument(snapshot);
  // Keep observing while the dispatch tray handles pending and failed sends.
  if (activeOnly && !reading && !snapshot?.currentItem) return null;
  const name = deviceName(device, deviceId);
  const available = !entry?.offline && !entry?.isStale;
  return (
    <section className="embedded-remote" aria-label={`Remote for ${name}`}>
      <div className="embedded-remote-title">
        <strong>{name}</strong>
        <span>{snapshot?.currentItem?.title ?? 'Waiting for playback'}</span>
        <Button variant="plain" density="compact" onClick={onClose}>Hide remote</Button>
      </div>
      {/* A document has pages in place of a clock, so its own controls stand in for the transport. */}
      {reading && <ReadingControls deviceId={deviceId} />}
      {snapshot?.currentItem && !reading && <>
        <SeekBar target={target} />
        <TransportBar target={target} targetLabel={name} availability={{ available }} />
      </>}
      {!reading && <EmbeddedQueue target={target} available={available} />}
    </section>
  );
}

export function EmbeddedPlaybackStatus({ target, setTarget, activeOnly = false }) {
  const nav = useMemo(() => ({
    push(view, params) { if (view === 'device') setTarget(params.deviceId); },
  }), [setTarget]);
  return (
    <NavContext.Provider value={nav}>
      <LocalPlaybackOutcomes />
      <div className="embedded-playback-status">
        {target && <RemoteControls activeOnly={activeOnly} key={target} deviceId={target} onClose={() => setTarget(null)} />}
        <DispatchProgressTray />
      </div>
    </NavContext.Provider>
  );
}
