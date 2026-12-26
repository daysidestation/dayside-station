import { useCallback, useLayoutEffect, useState } from 'react';

const NONE = { width: 0, height: 0 };

/**
 * The size of an element's own box, kept current as it is resized.
 * Returns `[attach, size, node]`: `attach` is a callback ref, so an element
 * that is drawn later (after a loading message) is measured when it appears.
 */
export function useBoxSize() {
  const [node, setNode] = useState(null);
  const [size, setSize] = useState(NONE);
  const attach = useCallback((element) => setNode(element), []);
  useLayoutEffect(() => {
    if (!node) return undefined;
    const read = () => setSize((was) => {
      const next = { width: node.clientWidth, height: node.clientHeight };
      return was.width === next.width && was.height === next.height ? was : next;
    });
    read();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [attach, size, node];
}
