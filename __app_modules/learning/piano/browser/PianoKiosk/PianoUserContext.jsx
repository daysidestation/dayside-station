import { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { resolveProfile, GUEST_PROFILE } from './pianoUser.js';

/**
 * Piano roster + current player.
 *
 * The piano kiosk has a roster (household.yml → users). Whoever is sitting
 * down picks themselves; their recordings, lesson progress, and preferences are
 * all scoped to that user on the backend. The selection persists per piano (so a
 * given kiosk remembers who used it last) and defaults to the first on the roster.
 */
const PianoUserContext = createContext(null);

export function PianoUserProvider({ pianoId, children }) {
  const [station, setStation] = useState(null);
  const dismissed = useRef(null);
  const [seatGeneration, setSeatGeneration] = useState(null);
  const [seatRevision, setSeatRevision] = useState(null);
  const [users, setUsers] = useState([]);
  const [currentUser, setCurrent] = useState(null);
  const storeKey = `piano:user:${pianoId || 'default'}`;

  // Load the roster, retrying transient failures: kiosks reload exactly when
  // the backend restarts (deploys), and a single failed fetch used to leave
  // the tab userless until a manual reload (audit F6). Bounded backoff, then
  // give up (the tab is likely offline for good).
  const RETRY_DELAYS_MS = [2000, 5000, 15000, 30000];
  useEffect(() => {
    let cancelled = false;
    let timer = null;
    let attempt = 0;
    let pollingStation = false;
    const load = () => {
      DaysideAPI('api/v1/piano/users')
        .then((r) => {
          if (cancelled) return;
          const roster = Array.isArray(r?.users) ? r.users : [];
          setUsers(roster);
          pollingStation = r?.station === true;
          setStation(pollingStation);
          setSeatRevision(r?.seatRevision ?? null);
          setSeatGeneration(r?.seatGeneration ?? null);
          attempt = 0;
          if (r?.station) {
            setCurrent(r.seatGeneration && r.seatGeneration !== dismissed.current ? roster[0]?.id ?? GUEST_PROFILE.id : GUEST_PROFILE.id);
            timer = setTimeout(load, 5000);
          }
        })
        .catch(() => {
          if (cancelled) return;
          if (pollingStation) {
            setUsers([]);
            setCurrent(GUEST_PROFILE.id);
            setSeatRevision(null);
            setSeatGeneration(null);
            timer = setTimeout(load, 5000);
            return;
          }
          if (attempt >= RETRY_DELAYS_MS.length) return;
          const delay = RETRY_DELAYS_MS[attempt];
          attempt += 1;
          getLogger().child({ component: 'piano-user' }).warn('piano.user.roster-retry', { attempt, delay });
          timer = setTimeout(load, delay);
        });
    };
    load();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-once fetch loop
  }, []);

  // Restore the last player for this piano once the roster loads. A persisted
  // 'guest' is a deliberate "stepping away" state (screen-off / dismissed
  // prompt) and must survive reloads — falling back to users[0] here would
  // silently credit the first roster user (audit F3).
  useEffect(() => {
    if (station || !users.length) return;
    let saved = null;
    let requested = null;
    try { saved = localStorage.getItem(storeKey); } catch { /* private mode */ }
    try { requested = new URLSearchParams(window.location.search).get('user'); } catch { /* no location */ }
    const known = (id) => id === GUEST_PROFILE.id || users.some((u) => u.id === id);
    setCurrent((prev) => {
      if (requested && known(requested)) return requested;
      if (prev && known(prev)) return prev;
      if (saved && known(saved)) return saved;
      return users[0].id;
    });
  }, [users, storeKey, station]);

  const setCurrentUser = useCallback((id) => {
    if (station) {
      if (id === GUEST_PROFILE.id && seatGeneration) {
        dismissed.current = seatGeneration;
        DaysideAPI('api/v1/piano/activity/seat', { dismissRevision: seatRevision, dismissGeneration: seatGeneration }, 'POST')
          .catch(() => getLogger().child({ component: 'piano-user' }).warn('piano.user.seat-dismiss-failed'));
      } else if (id !== GUEST_PROFILE.id && (!seatGeneration || dismissed.current === seatGeneration
          || !users.some(user => user.id === id))) return;
    }
    setCurrent(id);
    try { localStorage.setItem(storeKey, id); } catch { /* private mode */ }
    getLogger().child({ component: 'piano-user' }).info('piano.user.select', { id });
  }, [storeKey, station, seatRevision, seatGeneration, users]);

  const currentProfile = useMemo(
    () => resolveProfile(users, currentUser),
    [users, currentUser],
  );

  const value = useMemo(
    () => ({ users, currentUser, currentProfile, setCurrentUser, station, seatRevision, seatGeneration }),
    [users, currentUser, currentProfile, setCurrentUser, station, seatRevision, seatGeneration],
  );
  return <PianoUserContext.Provider value={value}>{children}</PianoUserContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components -- usePianoUser is co-located with its Context/Provider (standard pattern); 41 consumers, splitting out of scope for a lint pass
export function usePianoUser() {
  const ctx = useContext(PianoUserContext);
  if (!ctx) throw new Error('usePianoUser must be used within a PianoUserProvider');
  return ctx;
}

export default PianoUserContext;
