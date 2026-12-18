import { createContext, useCallback, useEffect, useState } from 'react';
import { useRefreshableRead } from '../../lib/hooks/useRefreshableRead.js';
import { readAccessSession, sessionChangeKey } from './browserEnrollment.js';

const loading = Object.freeze({ state: 'loading' });
export const AccessSessionContext = createContext(null);

export function scopedSessionKey({ householdId, accountId, personId, sessionId }) {
  return JSON.stringify([householdId, accountId, personId, sessionId]);
}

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
      if (response.status === 401) return setSession({ state: 'signed-out' });
      if (response.status === 403) return setSession({ state: 'denied' });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (data.householdId !== householdId || !data.accountId || !data.personId || !data.sessionId
          || !Array.isArray(data.apps) || !Array.isArray(data.stepUpApps ?? [])) throw new Error();
      if (isCurrent()) setSession({ ...data, state: 'signed-in' });
    } catch (error) {
      if (isCurrent()) setSession({ state: 'unavailable', networkUnavailable: error instanceof TypeError,
        error: new Error('The browser session could not be checked.') });
    }
  }, [householdId]);
  const { reload } = useRefreshableRead(read, { timeoutMs: 10000, onTimeout });
  useEffect(() => {
    const refresh = () => void reload();
    refresh();
    const storageChanged = event => { if (event.key === sessionChangeKey) refresh(); };
    window.addEventListener('pageshow', refresh);
    window.addEventListener(sessionChangeKey, refresh);
    window.addEventListener('storage', storageChanged);
    return () => {
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener(sessionChangeKey, refresh);
      window.removeEventListener('storage', storageChanged);
    };
  }, [reload]);
  useEffect(() => {
    if (!Number.isSafeInteger(session.expiresInMs)) return;
    const timer = setTimeout(() => void reload(), Math.min(2147483647, session.expiresInMs));
    return () => clearTimeout(timer);
  }, [session, reload]);
  return { ...session, refresh: reload };
}
