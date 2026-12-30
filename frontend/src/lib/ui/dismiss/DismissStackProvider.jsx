import { createContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

/** `{ register, closeTop }`, or null outside a stack. */
export const DismissContext = createContext(null);

function topLayerOf(layers, event) {
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    if (layers[index].callbacks.current.isActive?.(event) !== false) return layers[index];
  }
  return null;
}

export function DismissStackProvider({ children, onBaseDismiss }) {
  const layersRef = useRef([]);
  const baseRef = useRef(onBaseDismiss);
  useLayoutEffect(() => {
    baseRef.current = onBaseDismiss;
  }, [onBaseDismiss]);

  const register = useCallback(callbacks => {
    const layer = { callbacks };
    layersRef.current.push(layer);
    return () => {
      layersRef.current = layersRef.current.filter(item => item !== layer);
    };
  }, []);

  // Browser Back. No overlay handles it by itself, so a layer that manages its own Escape is closed here too.
  const closeTop = useCallback(event => {
    const top = topLayerOf(layersRef.current, event);
    if (!top) return null;
    const { onDismiss, ownsHistoryEntry = false } = top.callbacks.current;
    onDismiss?.(event);
    return { ownsHistoryEntry };
  }, []);

  useEffect(() => {
    const pendingTasks = new Set();
    const onKey = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // Mantine's input popup may close itself during target handling without
      // preventing the event. Honor the same ownership marker as Mantine Modal.
      if (event.target?.getAttribute?.('data-mantine-stop-propagation') === 'true') return;
      const top = topLayerOf(layersRef.current, event);
      if (!top && !baseRef.current) return;
      const managed = top?.callbacks.current.managed;
      // Snapshot the owner at capture and give target/portal handlers the
      // full native event before dismissing or falling back to route Back.
      const task = setTimeout(() => {
        pendingTasks.delete(task);
        if (event.defaultPrevented) return;
        if (top) {
          const current = top.callbacks.current;
          if (!managed && layersRef.current.includes(top) && current.isActive?.(event) !== false) {
            current.onDismiss?.(event);
          }
          return;
        }
        baseRef.current?.();
      }, 0);
      pendingTasks.add(task);
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      pendingTasks.forEach(task => clearTimeout(task));
    };
  }, []);

  const stack = useMemo(() => ({ register, closeTop }), [register, closeTop]);
  return <DismissContext.Provider value={stack}>{children}</DismissContext.Provider>;
}

export default DismissStackProvider;
