import './ScreenStation.scss';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { PublicAuthContext } from '../../modules/Auth/PublicAuthContext.jsx';
import { Button } from '../../lib/ui/Button.jsx';
import { StationPairing } from './StationPairing.jsx';
import { exportStationPublicKey } from './stationKey.js';
import { createStationKeyStore } from './stationKeyStore.js';
import { pairStation, refreshStation } from './stationPairingService.js';
import { useScreenConfig } from './useScreenConfig.js';

export const ScreenConfigContext = createContext(null);

function stationURL(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value ? url : null;
  } catch { return null; }
}

// The enrollment controls stay reachable while supervision or the screen request waits for proof.
export function ScreenStation({ screenId, children }) {
  const station = useContext(PublicAuthContext)?.station;
  const url = stationURL(station?.origin);
  const origin = url?.origin;
  const dedicated = !!origin && origin === window.location.origin;
  const householdId = dedicated && station.householdId;
  const storage = useMemo(() => householdId && createStationKeyStore({ origin, householdId, screenId }),
    [origin, householdId, screenId]);
  const load = useScreenConfig(screenId);
  const [supervisionRefused, setSupervisionRefused] = useState(false);
  const [choice, setChoice] = useState(() => new URLSearchParams(window.location.search).has('pair') ? 'pair' : null);
  useEffect(() => {
    if (!dedicated) return;
    const url = new URL(window.location.href);
    if (url.searchParams.has('pair')) {
      url.searchParams.delete('pair');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
  }, [dedicated]);
  const [credentialRefused, setCredentialRefused] = useState(false);
  const refused = credentialRefused || supervisionRefused || load.data?.pairingRequired || load.error?.body?.pairingRequired;
  const showForm = storage && (choice === 'pair' || (choice !== 'cancel' && refused));
  const previouslyPaired = useRef(false);
  const pendingPublicKey = useRef(null);
  const latest = useRef(load);
  latest.current = load;

  const ready = useCallback(() => {
    pendingPublicKey.current = null;
    previouslyPaired.current = true;
    setChoice(null);
    setCredentialRefused(false);
    setSupervisionRefused(false);
    latest.current.invalidate();
  }, []);

  useEffect(() => {
    if (!storage) return;
    let live = true, checking = false;
    const check = async () => {
      if (!live || checking) return;
      checking = true;
      try {
        let revoked = false;
        let enrollment;
        const current = await refreshStation({ storage, screenId,
          onCredentialRefused: () => { revoked = true; },
          onCurrentEnrollment: result => { enrollment = result; },
        });

        // Another tab may have promoted this form's candidate while this tab was suspended.
        const recovered = enrollment?.activated || (pendingPublicKey.current && enrollment?.publicKey
          && await exportStationPublicKey(enrollment.publicKey) === pendingPublicKey.current);
        if (!live) return;
        if (revoked) setCredentialRefused(true);
        if (!current && (revoked || previouslyPaired.current)) latest.current.invalidate();
        if (recovered) ready();
        else if (current) latest.current.retry();
        previouslyPaired.current = current;
      } catch {
        if (live && previouslyPaired.current) latest.current.invalidate();
      } finally { checking = false; }
    };
    void check();
    const timer = setInterval(check, 30_000);
    window.addEventListener('focus', check);
    return () => { live = false; clearInterval(timer); window.removeEventListener('focus', check); };
  }, [storage, screenId, ready]);

  const separateHost = url && url.hostname.replace(/\.$/, '') !== window.location.hostname.replace(/\.$/, '');
  const link = separateHost && `${origin}/screen/${encodeURIComponent(screenId)}?pair`;
  return <ScreenConfigContext.Provider value={load}>
    {children(setSupervisionRefused)}
    {(link || storage) && <aside className="screen-station-pairing">
      {link ? <a href={link} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Pair this screen</a> : showForm
        ? <StationPairing pair={claim => {
          pendingPublicKey.current = null;
          return pairStation({ claim, screenId, storage, onRecoveryPending: key => { pendingPublicKey.current = key; } });
        }} onReady={ready} onCancel={() => { pendingPublicKey.current = null; setChoice('cancel'); }} />
        : <Button onClick={() => setChoice('pair')}>Pair this screen</Button>}
    </aside>}
  </ScreenConfigContext.Provider>;
}
