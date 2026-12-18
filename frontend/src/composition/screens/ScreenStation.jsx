import './ScreenStation.scss';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { PublicAuthContext } from '../../modules/Auth/PublicAuthContext.jsx';
import { Button } from '../../lib/ui/Button.jsx';
import { StationPairing } from './StationPairing.jsx';
import { createStationKeyStore } from './stationKeyStore.js';
import { pairStation, refreshStation } from './stationPairingService.js';
import { useScreenConfig } from './useScreenConfig.js';

export const ScreenConfigContext = createContext(null);

function canonicalOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value ? value : null;
  } catch { return null; }
}

// The enrollment controls stay reachable while supervision or the screen request waits for proof.
export function ScreenStation({ screenId, children }) {
  const station = useContext(PublicAuthContext)?.station;
  const origin = canonicalOrigin(station?.origin);
  const dedicated = !!origin && origin === window.location.origin;
  const householdId = dedicated && station.householdId;
  const storage = useMemo(() => householdId && createStationKeyStore({ origin, householdId, screenId }),
    [origin, householdId, screenId]);
  const load = useScreenConfig(screenId);
  const [supervisionRefused, setSupervisionRefused] = useState(false);
  const [choice, setChoice] = useState(() => new URLSearchParams(window.location.search).has('pair') ? 'pair' : null);
  const refused = supervisionRefused || load.data?.pairingRequired || load.error?.body?.pairingRequired
    || [401, 403].includes(load.error?.status);
  const showForm = storage && (choice === 'pair' || (choice !== 'cancel' && refused));
  const previouslyPaired = useRef(false);
  const latest = useRef(load);
  latest.current = load;

  useEffect(() => {
    if (!storage) return;
    let live = true, checking = false;
    const check = async () => {
      if (!live || checking) return;
      checking = true;
      try {
        const enrolled = !!(await storage.get())?.credentialId;
        if (!live) return;
        const current = enrolled && await refreshStation({ storage, screenId });
        if (!live) return;
        if (!current && (enrolled || previouslyPaired.current)) latest.current.invalidate();
        if (current && latest.current.status === 'error') latest.current.retry();
        previouslyPaired.current = current;
      } catch {
        if (live && previouslyPaired.current) latest.current.invalidate();
      } finally { checking = false; }
    };
    void check();
    const timer = setInterval(check, 30_000);
    window.addEventListener('focus', check);
    return () => { live = false; clearInterval(timer); window.removeEventListener('focus', check); };
  }, [storage, screenId]);

  const ready = useCallback(() => {
    previouslyPaired.current = true;
    setChoice(null);
    setSupervisionRefused(false);
    latest.current.invalidate();
  }, []);
  const link = origin && !dedicated && `${origin}/screen/${encodeURIComponent(screenId)}?pair`;
  return <ScreenConfigContext.Provider value={load}>
    {children(setSupervisionRefused)}
    {(link || storage) && <aside className="screen-station-pairing">
      {link ? <a href={link} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Pair this screen</a> : showForm
        ? <StationPairing pair={claim => pairStation({ claim, screenId, storage })} onReady={ready} onCancel={() => setChoice('cancel')} />
        : <Button onClick={() => setChoice('pair')}>Pair this screen</Button>}
    </aside>}
  </ScreenConfigContext.Provider>;
}
