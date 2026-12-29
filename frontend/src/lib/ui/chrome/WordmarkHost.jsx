import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { AppThemeVars } from '../AppThemeProvider.jsx';
import { launcherLabelForPath } from './useAppLauncher.js';
import { cancelWordmarkHandoff } from './useWordmarkHandoff.js';

const WordmarkContext = createContext(null);

export function Brand({ app }) {
  return <><img draggable={false} src="/icon.svg" alt="" width="27" height="27" /><span>Dayside <strong>{app}</strong></span></>;
}

// Only the graphic and public app label outlive the route. React keeps the
// portal mounted while layout effects move its container before paint.
export function WordmarkHost({ children }) {
  // The guarded location changes before lazy routes and session checks finish.
  // A cancelled switch keeps the original location and label.
  const { pathname } = useLocation();
  const [app, setApp] = useState(null);
  const parking = useRef(null);
  const [host] = useState(() => {
    const node = document.createElement('span');
    node.style.display = 'contents';
    // Portal events bubble through the shell. Leave all hit testing to the button.
    node.style.pointerEvents = 'none';
    const occupied = () => node.isConnected && node.parentNode !== parking.current;
    function moveTo(slot) {
      if (node.isConnected && slot.moveBefore) slot.moveBefore(node, null);
      else slot.append(node);
    }
    function release() {
      if (parking.current) moveTo(parking.current);
      queueMicrotask(() => {
        // A denial, sign-in or unrelated page claimed neither slot this commit.
        if (!occupied()) {
          host.position = null;
          cancelWordmarkHandoff();
        }
      });
    }
    return { setApp, node, occupied, moveTo, release };
  });
  return <WordmarkContext.Provider value={host}>
    <span hidden ref={parking} />
    {app && createPortal(<Brand app={launcherLabelForPath(pathname) ?? app} />, host.node)}
    {children}
  </WordmarkContext.Provider>;
}

export function BrandSlot({ app }) {
  const host = useContext(WordmarkContext);
  const vars = useContext(AppThemeVars);
  const slot = useRef(null);
  const [local, setLocal] = useState(false);
  useLayoutEffect(() => {
    if (!host) return;
    // Independently rendered headers still need their own labels.
    if (host.occupied()) {
      setLocal(true);
      return;
    }
    setLocal(false);
    const button = slot.current.parentElement;
    host.moveTo(slot.current);
    host.setApp(app);
    return () => {
      const { left, top, height } = button.getBoundingClientRect();
      host.position = { left, top, height, ...vars };
      host.release();
    };
  }, [host, app, vars]);
  return host ? <span ref={slot} style={{ display: 'contents' }}>{local && <Brand app={app} />}</span> : <Brand app={app} />;
}

// Only mounted by pending route and session gates. No link, menu or account
// data follows the wordmark onto the loading surface.
export function LoadingWordmark() {
  const host = useContext(WordmarkContext);
  const slot = useRef(null);
  const [position, setPosition] = useState(null);
  useLayoutEffect(() => {
    if (!host?.position || host.occupied()) return;
    setPosition(host.position);
    host.moveTo(slot.current);
    return host.release;
  }, [host]);
  if (!host) return null;
  return <span ref={slot} aria-hidden="true" className="ds-wordmark"
    style={{ ...position, position: 'fixed', zIndex: 2, pointerEvents: 'none',
      display: position ? 'inline-flex' : 'none', alignItems: 'center' }} />;
}
