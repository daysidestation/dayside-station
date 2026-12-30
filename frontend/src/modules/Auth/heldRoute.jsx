import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { UNSAFE_LocationContext as LocationContext, useLocation, useNavigationType } from 'react-router-dom';
import { recordKeyDown } from '../../lib/ui/keyboardModality.js';
import { PublicAuthContext } from './PublicAuthContext.jsx';

// A <Routes location> reports every visit as POP, so the real type is passed beside it.
export const AdminNavigationType = createContext(null);
export function useAdminNavigationType() {
  const current = useNavigationType();
  return useContext(AdminNavigationType) ?? current;
}

/** The page an app shows: the last address the sign-in check confirmed, until the next one is. */
export function useHeldRoute() {
  const held = Boolean(useContext(PublicAuthContext)?.pending);
  const location = useLocation();
  const type = useNavigationType();
  const [route, setRoute] = useState({ location, type });
  if (!held && route.location !== location) setRoute({ location, type });
  useKeysOffWhile(held);
  return { ...route, held };
}

/**
 * Keeps what is on screen, inert, at `location` while the address somebody went to is still
 * being checked. Everything inside reads `location` as the current one, so no part of the next
 * page can mount before it is confirmed, and nothing already drawn is taken away meanwhile.
 */
export function HeldLocation({ location, type, held, children }) {
  const value = useMemo(() => ({ location, navigationType: type }), [location, type]);
  return <LocationContext.Provider value={value}>
    <div style={{ display: 'contents' }} inert={held ? '' : undefined} aria-busy={held || undefined}>{children}</div>
  </LocationContext.Provider>;
}

/** An app the gate keeps mounted (see useHeldView in AuthGate) shows its last confirmed page. */
export function HeldPage({ children }) {
  return <HeldLocation {...useHeldRoute()}>{children}</HeldLocation>;
}

const KEYS = ['keydown', 'keypress', 'keyup'];

/** `inert` does not stop shortcuts heard on the document. Added once, as the app mounts, so that it comes
 * before the window listeners of any page (the player has some). The browser's own keys still work.
 * That somebody pressed a key is still known (keyboardModality.js): it is only not acted on. */
function useKeysOffWhile(held) {
  const off = useRef(held);
  useLayoutEffect(() => { off.current = held; }, [held]);
  useLayoutEffect(() => {
    const stop = event => {
      if (!off.current) return;
      event.stopImmediatePropagation();
      if (event.type === 'keydown') recordKeyDown(event);
    };
    KEYS.forEach(type => window.addEventListener(type, stop, true));
    return () => KEYS.forEach(type => window.removeEventListener(type, stop, true));
  }, []);
}
