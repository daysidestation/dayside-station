import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { recordKeyDown } from '../../../lib/ui/keyboardModality.js';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';

// A <Routes location> reports every visit as POP, so the real type is passed beside it.
export const AdminNavigationType = createContext(null);
export function useAdminNavigationType() {
  const current = useNavigationType();
  return useContext(AdminNavigationType) ?? current;
}

/** The page Admin shows: the last address the sign-in check confirmed, until the next one is. */
export function useHeldRoute() {
  const held = Boolean(useContext(PublicAuthContext)?.pending);
  const location = useLocation();
  const type = useNavigationType();
  const [route, setRoute] = useState({ location, type });
  if (!held && route.location !== location) setRoute({ location, type });
  useKeysOffWhile(held);
  return { ...route, held };
}

const KEYS = ['keydown', 'keypress', 'keyup'];

/** `inert` does not stop shortcuts heard on the document. Added once, as Admin mounts, so that it comes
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
