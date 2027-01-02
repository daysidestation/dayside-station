import { confirmScopedOwner } from '../../lib/resourceSession.js';
import { createContext, useCallback, useEffect, useState } from 'react';
import { useRefreshableRead } from '../../lib/hooks/useRefreshableRead.js';
import { readAccessSession } from './browserEnrollment.js';

const loading = Object.freeze({ state: 'loading' });
export const AccessSessionContext = createContext(null);

export function scopedSessionKey({ householdId, accountId, personId, sessionId }) {
  return JSON.stringify([householdId, accountId, personId, sessionId]);
}

// Pass null when a parent already supplies the session or scoped access is off.
export function useAccessSession(householdId) {
  const [session, setSession] = useState(loading);
  const onTimeout = useCallback(() => {
    setSession({ state: 'unavailable', error: new Error('The session check timed out.') });
  }, []);
  const read = useCallback(async (isCurrent, signal) => {
    setSession(loading);
    try {
      const response = await readAccessSession(signal);
      if (!isCurrent()) return;
      if (response.status === 401 || response.status === 403) confirmScopedOwner(null);
      if (response.status === 401) return setSession({ state: 'signed-out' });
      if (response.status === 403) return setSession({ state: 'denied' });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (data.householdId !== householdId || !data.accountId || !data.personId || !data.sessionId
          || !Array.isArray(data.apps) || !Array.isArray(data.stepUpApps ?? [])) throw new Error();
      if (isCurrent()) {
        confirmScopedOwner(scopedSessionKey(data));
        setSession({ ...data, state: 'signed-in' });
      }
    } catch (error) {
      if (isCurrent()) setSession({ state: 'unavailable', networkUnavailable: error instanceof TypeError,
        error: new Error('The browser session could not be checked.') });
    }
  }, [householdId]);
  const { reload } = useRefreshableRead(read, { timeoutMs: 10000, onTimeout });
  useEffect(() => {
    if (householdId === null) {
      setSession(loading);
      return;
    }
    const refresh = () => void reload();
    refresh();
    window.addEventListener('pageshow', refresh);
    return () => window.removeEventListener('pageshow', refresh);
  }, [householdId, reload]);
  useEffect(() => {
    if (householdId === null || !Number.isSafeInteger(session.expiresInMs)) return;
    const timer = setTimeout(() => void reload(), Math.min(2147483647, session.expiresInMs));
    return () => clearTimeout(timer);
  }, [householdId, session, reload]);
  return { ...session, refresh: reload };
}
