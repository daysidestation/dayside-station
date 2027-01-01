import { useCallback, useState } from 'react';
import { mintToken } from '../../../../../frontend/src/lib/deviceIdentity.js';
import { useSignedInPerson } from '../../../../../frontend/src/lib/signedInPerson.js';

const VISITOR_KEY = 'chess-friends:visitor';

function readVisitor() {
  try {
    const { id, name } = JSON.parse(sessionStorage.getItem(VISITOR_KEY)) ?? {};
    return id && name ? { id, name, visitor: true } : null;
  } catch { return null; }
}

/**
 * Who plays on this page. `signedIn` is the person signed in here (`name` is null until the house has said it).
 * `visitor` is somebody who gave a name instead, kept for this browser tab so that a reload keeps their seat.
 */
export function usePlayer() {
  const signedIn = useSignedInPerson();
  const [visitor, setVisitor] = useState(readVisitor);
  const visitAs = useCallback(said => {
    const next = { id: `visitor-${mintToken()}`, name: said };
    try { sessionStorage.setItem(VISITOR_KEY, JSON.stringify(next)); } catch { /* the seat then lasts until a reload */ }
    const player = { ...next, visitor: true };
    setVisitor(player);
    return player;
  }, []);
  return { signedIn, visitor, visitAs };
}
