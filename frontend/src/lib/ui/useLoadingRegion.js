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
    current = { fields, start: now(), visible: 0, nodes: new Set() };
    current.timeout = setTimeout(() => log.info('ui.loading.pending', {
      ...fields, elapsedMs: Math.round(now() - current.start),
    }), 10000);
  }
  function visibility() {
    const t = current;
    if (!t) return;
    const at = now();
    if (t.shown != null) t.visible += at - t.shown;
    const visible = [...t.nodes].some(node => !node || (node.isConnected && !node.closest('[hidden]')));
    t.shown = !document.hidden && visible ? at : null;
  }
  function show(node) {
    if (!current || current.nodes.has(node)) return;
    current.nodes.add(node);
    visibility();
    document.addEventListener('visibilitychange', visibility);
  }
  function hide(node) {
    if (current?.nodes.delete(node)) visibility();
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
  return { begin, finish, show, hide, get appearedNodes() { return current?.nodes; }, animation(event) {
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
    const nodes = prior !== clock && scope != null ? prior?.appearedNodes : null;
    if (outcome === 'loading') {
      clock.begin(missing);
      for (const node of nodes ?? []) if (node?.isConnected) clock.show(node);
    } else if (outcome) clock.finish(outcome);
  }, [clock, outcome, missing, scope]);
  return clock;
}
