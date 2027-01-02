import { useCallback, useState } from 'react';
import { mintToken } from '../../../../../frontend/src/lib/deviceIdentity.js';
import { useSignedInPerson } from '../../../../../frontend/src/lib/signedInPerson.js';

const VISITOR_KEY = 'chess-friends:visitor';
const SECRET_KEY = 'chess-friends:secret';

/** This browser tab's own. Only the station gets it, so nobody else can act on a request made here. */
function tabSecret() {
  try {
    const kept = sessionStorage.getItem(SECRET_KEY);
    if (kept) return kept;
  } catch { /* one for this page, then */ }
  const secret = `${mintToken()}${mintToken()}`;
  try { sessionStorage.setItem(SECRET_KEY, secret); } catch { /* it then lasts until a reload */ }
  return secret;
}

function readVisitor() {
  try {
    const { id, name } = JSON.parse(sessionStorage.getItem(VISITOR_KEY)) ?? {};
    return id && name ? { id, name, visitor: true } : null;
  } catch { return null; }
}

/**
 * Who plays on this page. `signedIn` is the person signed in here (`name` is null until the house has said it).
 * `visitor` is somebody who gave a name instead, kept for this browser tab so that a reload keeps their seat.
 * Both carry the tab's `secret`: whoever is signed in may be from outside the household, and then has to ask as well.
 */
export function usePlayer() {
  const signedIn = useSignedInPerson();
  const [visitor, setVisitor] = useState(readVisitor);
  const [secret] = useState(tabSecret);
  const visitAs = useCallback(said => {
    const next = { id: `visitor-${mintToken()}`, name: said };
    try { sessionStorage.setItem(VISITOR_KEY, JSON.stringify(next)); } catch { /* the seat then lasts until a reload */ }
    const player = { ...next, visitor: true };
    setVisitor(player);
    return { ...player, secret };
  }, [secret]);
  return { signedIn: signedIn && { ...signedIn, secret }, visitor: visitor && { ...visitor, secret }, visitAs };
}
