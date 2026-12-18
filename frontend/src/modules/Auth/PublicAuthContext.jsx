import { createContext, useCallback, useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { daysideApiResponse } from '../../lib/api.mjs';
import { useRefreshableRead } from '../../lib/hooks/useRefreshableRead.js';

export const PublicAuthContext = createContext(null);

/** Own the public context read used by both app startup and the sign-in form.
 * `fallback` is drawn until the read settles (the page's boot surface). */
export function SetupCheck({ children, fallback = null }) {
  const { pathname } = useLocation();
  const setup = /^\/setup\/*$/i.test(pathname);
  const bypass = /^\/invite\/[^/]+\/*$/i.test(pathname);
  const [released, setReleased] = useState(false);
  const [result, setResult] = useState(null);

  const settle = useCallback(outcome => {
    setResult({ ...outcome, pathname });
    setReleased(true);
  }, [pathname]);
  const onTimeout = useCallback(() => {
    settle({ error: new Error('The household setup check timed out.') });
  }, [settle]);
  const read = useCallback(async (isCurrent, signal) => {
    setResult(null);
    if (bypass) {
      setReleased(true);
      return;
    }

    let station;
    try {
      // This public read uses same-origin cookies before a login mode is known.
      const response = await daysideApiResponse('/api/v1/auth/context', { signal });
      station = {
        origin: response.headers?.get('X-Dayside-Station-Origin'),
        householdId: response.headers?.get('X-Dayside-Station-Household'),
      };
      if (!response.ok) throw new Error('The public context request failed.');
      const { needsSetup, setupAdmin, householdName, householdId, sessionMode, factorsEnabled, browserAccess } = await response.json();
      if (typeof needsSetup !== 'boolean' || (setupAdmin != null && typeof setupAdmin !== 'string')) {
        throw new Error('The public context has an invalid setup state.');
      }
      if (isCurrent()) settle({ station, data: {
        ...(browserAccess && { browserAccess }),
        ...(sessionMode === 'scoped' && { sessionMode, householdId, factorMethods: factorsEnabled ? ['passkey', 'totp'] : [] }),
        needsSetup,
        setupAdmin,
        householdName: typeof householdName === 'string' ? householdName : null,
      } });
    } catch {
      if (isCurrent()) settle({ station, error: new Error('The household setup could not be checked.') });
    }
  }, [bypass, settle]);

  const { reload } = useRefreshableRead(read, { timeoutMs: 5000, onTimeout });
  useEffect(() => { void reload(); }, [reload]);

  const current = result?.pathname === pathname ? result : null;
  const data = current?.data ?? null;
  if (!released && !bypass) return fallback;
  if (setup && !current) return fallback;
  if (setup && (!data?.needsSetup || data.setupAdmin)) return <Navigate to="/" replace />;
  if (!setup && !bypass && data?.needsSetup && !data.setupAdmin) return <Navigate to="/setup" replace />;

  return <PublicAuthContext.Provider value={{ data, station: current?.station, error: current?.error, pending: !bypass && !current, reload }}>
    {children}
  </PublicAuthContext.Provider>;
}
