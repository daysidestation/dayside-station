import { useContext, useRef } from 'react';
import { PublicAuthContext } from './PublicAuthContext.jsx';
import { AccessSessionContext } from './useAccessSession.js';

/** The household as it is without scoped sign-in (access mode off or warn), else null.
 * The page checks the sign-in again at every address. That check being slow or failing
 * must not take away what needs no sign-in, so the last answer holds. If no check has
 * ever answered, the server decides each request, as it always does. */
export function useOpenHousehold() {
  const auth = useContext(PublicAuthContext);
  const admitted = useContext(AccessSessionContext);
  const seen = useRef(null);
  if (auth?.data) seen.current = { open: auth.data.sessionMode !== 'scoped', owner: auth.owner };
  if (!auth) return null;
  if (seen.current) return seen.current.open ? seen.current : null;
  return auth.error && !admitted ? { open: true } : null;
}
