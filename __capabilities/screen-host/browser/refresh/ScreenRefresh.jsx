import { useEffect, useRef } from 'react';
import getLogger, { flushLogs } from '../../../../frontend/src/lib/logging/Logger.js';
import { guardedReload } from '../../../../frontend/src/lib/reloadGuard.js';
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { createRefresher, LOOK_MS, RETRY_MS } from './refreshWhenIdle.js';
import { lastCommandAt } from './lastCommand.js';
import { screenInUse } from './screenInUse.js';

const RUNNING = import.meta.env?.VITE_BUILD_ID || null;
const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];

/**
 * Renderless: with `enabled`, reloads this screen onto a new build once nobody is using it. Off by default.
 *
 * @param {string|null} props.home the app that is this page (`piano`), if it is one
 * @param {string|null} props.busy a reason only the page knows, such as `workout`
 * @param {() => number} [props.lastTouch] when the page's own input, such as piano keys, was last used
 */
export function ScreenRefresh({ enabled = false, deviceId = null, home = null, busy = null, lastTouch, running = RUNNING }) {
  const state = useRef(null);
  state.current = { home, busy, lastTouch };
  useEffect(() => {
    if (enabled !== true || !running) return undefined;
    const log = getLogger().child({ component: 'screen-refresh', deviceId });
    let touched = Date.now();
    let at = null;
    const touch = ({ type, screenX, screenY }) => {
      if (type === 'pointermove') {
        // The browser sends one when something moves under a pointer that nobody touched.
        const was = at;
        at = `${screenX},${screenY}`;
        if (was === null || was === at) return;
      }
      touched = Date.now();
    };
    for (const type of TOUCHES) window.addEventListener(type, touch, { capture: true, passive: true });
    const refresher = createRefresher({
      running, log,
      inUse: () => {
        const { home: root, busy: reason, lastTouch: own } = state.current;
        return screenInUse({ lastTouch: Math.max(touched, lastCommandAt(), own?.() ?? 0), home: root, busy: reason });
      },
      reload: async () => { await flushLogs({ timeoutMs: 500 }); guardedReload({ reason: 'new-build' }); },
    });
    // A deploy restarts the station, so the line coming back is when to ask.
    let connected = null;
    const off = wsService.onStatusChange(status => {
      if (status.connected && connected === false) void refresher.look();
      connected = Boolean(status.connected);
    });
    const slow = setInterval(refresher.look, LOOK_MS);
    const soon = setInterval(() => { if (refresher.isWaiting()) void refresher.look(); }, RETRY_MS);
    return () => {
      refresher.stop();
      off?.();
      clearInterval(slow);
      clearInterval(soon);
      for (const type of TOUCHES) window.removeEventListener(type, touch, { capture: true });
    };
  }, [enabled, deviceId, running]);
  return null;
}
