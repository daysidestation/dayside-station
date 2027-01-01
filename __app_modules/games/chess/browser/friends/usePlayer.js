import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { getUser, subscribeToken } from '../../../../../frontend/src/lib/auth.js';
import { mintToken } from '../../../../../frontend/src/lib/deviceIdentity.js';

const VISITOR_KEY = 'chess-friends:visitor';

function readVisitor() {
  try {
    const { id, name } = JSON.parse(sessionStorage.getItem(VISITOR_KEY)) ?? {};
    return id && name ? { id, name, visitor: true } : null;
  } catch { return null; }
}

/** The name the house uses for this person, or their id when the household list does not have one. */
function useHouseName(id) {
  const [known, setKnown] = useState({ id: null, name: null });
  useEffect(() => {
    if (!id) return undefined;
    let alive = true;
    const say = name => { if (alive) setKnown({ id, name }); };
    fetch('/api/v1/household/roster')
      .then(response => (response.ok ? response.json() : null))
      .then(body => {
        const person = body?.users?.find(user => user.id === id);
        say(person?.group_label || person?.name || id);
      })
      .catch(() => say(id));
    return () => { alive = false; };
  }, [id]);
  return known.id === id ? known.name : null;
}

/**
 * Who plays on this page. `signedIn` is the person signed in here (`name` is null until the house has said it).
 * `visitor` is somebody who gave a name instead, kept for this browser tab so that a reload keeps their seat.
 */
export function usePlayer() {
  const userId = useSyncExternalStore(subscribeToken, () => getUser()?.sub ?? null);
  const name = useHouseName(userId);
  const [visitor, setVisitor] = useState(readVisitor);
  const visitAs = useCallback(said => {
    const next = { id: `visitor-${mintToken()}`, name: said };
    try { sessionStorage.setItem(VISITOR_KEY, JSON.stringify(next)); } catch { /* the seat then lasts until a reload */ }
    const player = { ...next, visitor: true };
    setVisitor(player);
    return player;
  }, []);
  return { signedIn: userId ? { id: userId, name } : null, visitor, visitAs };
}
