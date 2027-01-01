import { useLayoutEffect, useMemo, useRef } from 'react';
import { createAppLogger } from './createAppLogger.js';

const log = createAppLogger('ui');
const now = () => performance.now();
let sequence = 0;

// IDs come from source or the registry, never display names, URLs or user data.
// A wait belongs to one mounted region. Parallel copies have independent clocks.
function timer(componentId, regionId, waitType) {
  let current;
  function begin(missing = false) {
    if (current) return;
    const fields = { componentId, regionId, waitType, missing, waitId: ++sequence };
    current = { fields, start: now(), visible: 0 };
    current.timeout = setTimeout(() => log.info('ui.loading.pending', {
      ...fields, elapsedMs: Math.round(now() - current.start),
    }), 10000);
  }
  function visibility() {
    const t = current;
    if (!t) return;
    if (t.shown != null) t.visible += now() - t.shown;
    t.shown = document.hidden || t.node?.closest('[hidden]') ? null : now();
  }
  function show(node) {
    if (!current || current.appeared) return;
    current.appeared = true;
    current.node = node;
    visibility();
    document.addEventListener('visibilitychange', visibility);
  }
  function finish(outcome) {
    if (!current) return;
    const t = current;
    current = null;
    clearTimeout(t.timeout);
    document.removeEventListener('visibilitychange', visibility);
    const end = now();
    const visible = t.visible + (t.shown == null ? 0 : end - t.shown);
    log.info('ui.loading.complete', { ...t.fields, outcome,
      elapsedMs: Math.round(end - t.start), visibleMs: Math.round(visible) });
  }
  return { begin, finish, show, get appearedNode() { return current?.node; }, animation(event) {
    if (event.target === event.currentTarget && event.animationName === 'ds-slot-appear') show(event.currentTarget);
  } };
}

// Keep this hook in the owner if the slot itself disappears when data arrives.
// An explicit timer can also be driven by Suspense fallback and content commits.
export function useLoadingRegion(componentId, regionId, outcome, waitType = 'api', missing = false, scope) {
  // An opaque dependency can change while the region stays in loading. Never log it.
  const clock = useMemo(() => timer(componentId, regionId, waitType), [componentId, regionId, waitType, scope]);
  useLayoutEffect(() => {
    clock.mounted = true;
    return () => {
      clock.mounted = false;
      // StrictMode reinstalls the same layout effect before this microtask.
      queueMicrotask(() => { if (!clock.mounted) clock.finish('cancelled'); });
    };
  }, [clock]);
  const previous = useRef();
  useLayoutEffect(() => {
    // React can reuse the visible slot DOM across a change of read identity.
    // That node will not fire animationstart again for the replacement clock.
    const prior = previous.current;
    previous.current = clock;
    const node = prior !== clock && scope != null ? prior?.appearedNode : null;
    if (outcome === 'loading') {
      clock.begin(missing);
      if (node?.isConnected) clock.show(node);
    } else if (outcome) clock.finish(outcome);
  }, [clock, outcome, missing, scope]);
  return clock;
}
