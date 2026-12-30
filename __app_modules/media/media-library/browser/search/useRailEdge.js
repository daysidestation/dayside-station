// Where the rail (shell/PrimaryNav.jsx) ends on the page, in px from its left
// edge; 0 without one (a phone). Its width follows the text's size, and with
// large text the search box starts beside the brand's mark, above the rail: the
// open search keeps clear of this edge.
import { useEffect, useState } from 'react';

export function useRailEdge() {
  const [edge, setEdge] = useState(0);
  useEffect(() => {
    const rail = document.querySelector('.media-nav-rail');
    if (!rail) return undefined;
    const measure = () => setEdge(Math.ceil(rail.getBoundingClientRect().right));
    measure();
    // The rail's own size (text, or shown and hidden), and the page's (its gutter).
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    sizes?.observe(rail);
    window.addEventListener('resize', measure);
    return () => { sizes?.disconnect(); window.removeEventListener('resize', measure); };
  }, []);
  return edge;
}

export default useRailEdge;
