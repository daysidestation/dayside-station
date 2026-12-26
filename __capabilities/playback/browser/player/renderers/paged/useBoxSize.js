import { useLayoutEffect, useState } from 'react';

/** The size of an element's own box, kept current as it is resized. */
export function useBoxSize(ref) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const node = ref.current;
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
  }, [ref]);
  return size;
}
