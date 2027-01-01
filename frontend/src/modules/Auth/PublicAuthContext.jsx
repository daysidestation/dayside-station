import { stationUnavailable, watchStation } from '../Station/stationSession.js';
import { isPublicDisplay } from '../Station/isPublicDisplay.js';
import { useLoadingRegion } from '../../lib/ui/useLoadingRegion.js';
import { BootSurface, BootTiming } from '../../lib/ui/BootSurface.jsx';
import { createContext, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Navigate, useLocation, useNavigationType } from 'react-router-dom';
import { daysideApiResponse } from '../../lib/api.mjs';
import { setSessionUser } from '../../lib/auth.js';
import { useRefreshableRead } from '../../lib/hooks/useRefreshableRead.js';

export const PublicAuthContext = createContext(null);
const NONE = [];
const CHECK_MS = 5000;

/** Own the public context read used by both app startup and the sign-in form.
 * `fallback` is drawn until the read settles (the page's boot surface). */
export function SetupCheck({ children, fallback = null }) {
  const { pathname, key } = useLocation();
  // One visit is one address somebody went to. An app that redirects inside itself is still on it.
  const visit = useRef(key);
  if (useNavigationType() !== 'REPLACE') visit.current = key;
  const unavailable = useSyncExternalStore(watchStation, stationUnavailable);
  const display = isPublicDisplay();
  const setup = /^\/setup\/*$/i.test(pathname);
  const bypass = /^\/invite\/[^/]+\/*$/i.test(pathname);
  const [released, setReleased] = useState(false);
  const [result, setResult] = useState(null);
  // Kept across rereads, so a page never flickers between shown and turned off.
  const [featuresOff, setFeaturesOff] = useState(NONE);
  const [demo, setDemo] = useState(false);

  const settle = useCallback(outcome => {
    setResult({ ...outcome, pathname });
    setReleased(true);
  }, [pathname]);
  const onTimeout = useCallback(() => {
    settle({ error: new Error('The household setup check timed out.') });
  }, [settle]);
  const read = useCallback(async (isCurrent, signal, navigated) => {
    // Moving to another address keeps the last answer to draw with. Any other reread drops it.
    setResult(last => navigated === true && !bypass && last?.data ? { data: last.data, owner: last.owner } : null);
    if (bypass) {
      setReleased(true);
      return;
    }

    try {
      // This public read uses same-origin cookies before a login mode is known.
      const response = await daysideApiResponse('/api/v1/auth/context', { signal });
      if (!response.ok) throw new Error('The public context request failed.');
      const { needsSetup, newHousehold, setupAdmin, householdName, householdId, sessionMode, factorsEnabled, browserAccess, featuresOff: off, demo: isDemo, user } = await response.json();
      if (typeof needsSetup !== 'boolean' || (setupAdmin != null && typeof setupAdmin !== 'string')) {
        throw new Error('The public context has an invalid setup state.');
      }
      if (isCurrent()) setSessionUser(user, householdId, sessionMode, browserAccess?.signedIn);
      if (isCurrent()) setFeaturesOff(Array.isArray(off) && off.length ? off : NONE);
      if (isCurrent()) setDemo(isDemo === true);
      if (isCurrent()) settle({ owner: JSON.stringify([householdId, user?.sub, user?.hid]), data: {
        ...(browserAccess && { browserAccess }),
        ...(sessionMode === 'scoped' && { sessionMode, householdId, factorMethods: factorsEnabled ? ['passkey', 'totp'] : [] }),
        needsSetup,
        newHousehold: newHousehold === true,
        setupAdmin,
        householdName: typeof householdName === 'string' ? householdName : null,
      } });
    } catch {
      if (isCurrent()) settle({ error: new Error('The household setup could not be checked.') });
    }
  }, [bypass, settle]);

  const { reload } = useRefreshableRead(read, { timeoutMs: CHECK_MS, onTimeout });
  useEffect(() => { void reload(true); }, [reload]);
  // An open page finds out from its next refused request (lib/api.mjs).
  useEffect(() => {
    const reread = () => { void reload(); };
    window.addEventListener('dayside:feature-off', reread);
    return () => window.removeEventListener('dayside:feature-off', reread);
  }, [reload]);

  const current = result?.pathname === pathname ? result : null;
  const pending = !bypass && !current;
  const answer = current?.data;
  // One limit for the whole hold: moving on again does not renew it.
  const holding = pending && Boolean(result?.data);
  useEffect(() => {
    if (!holding) return undefined;
    const timer = setTimeout(() => setResult(last => (last?.pathname ? last : null)), CHECK_MS);
    return () => clearTimeout(timer);
  }, [holding]);
  // Keep the requested activity and query intact through setup and restarts.
  // A signed-out browser account is normal for a device with its own session.
  const waiting = display && (current?.error || answer?.needsSetup);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => void reload(), CHECK_MS);
    return () => clearTimeout(timer);
  }, [waiting, current, reload]);
  // After startup the mounted gates own the visible recheck or held page.
  const booting = pending && (!released || setup || (display && !holding));
  const timing = useLoadingRegion('SetupCheck', 'context', booting ? 'loading'
    : bypass ? 'cancelled' : current?.error ? 'failed' : 'loaded', 'api', false, visit.current);
  if (display && (unavailable || !released || (!current && !holding) || waiting || /^\/(?:$|(?:admin|setup|invite|settings|pair)(?:\/|$))/i.test(pathname))) {
    return <BootTiming.Provider value={timing}><BootSurface /></BootTiming.Provider>;
  }
  if (booting) return <BootTiming.Provider value={timing}>{fallback}</BootTiming.Provider>;
  if (setup && (!answer?.needsSetup || answer.setupAdmin)) return <Navigate to="/" replace />;
  if (!setup && !bypass && answer?.needsSetup && !answer.setupAdmin) return <Navigate to="/setup" replace />;

  // While `pending`, `data` is the answer for the previous address: it admits nobody (see AuthGate).
  const { data = null, owner } = (pending ? result : current) ?? {};
  return <PublicAuthContext.Provider value={{ data, owner, error: current?.error, pending, visit: visit.current, featuresOff, demo, reload }}>
    {children}
  </PublicAuthContext.Provider>;
}
