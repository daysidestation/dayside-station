import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { validatePageManifest } from '@shared-contracts/reading/pageManifest.mjs';
import { useReadingActivity } from '../../useReadingActivity.js';
import { columnsFor, groupOf, groupPages } from './pageLayout.js';
import { initialView, pageView } from './pageView.js';
import { useBoxSize } from './useBoxSize.js';

const PAN_STEP = 0.25;
const SWIPE_PX = 48;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const isField = (node) => node instanceof HTMLElement
  && (node.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName));

/** A page image at the width it is drawn; the server snaps it to the size it keeps. */
function sizedUrl(url, width) {
  if (!(width > 0)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}w=${Math.ceil(width)}`;
}

function useManifest(manifestUrl) {
  const [state, setState] = useState({ manifest: null, failed: false });
  useEffect(() => {
    if (!manifestUrl) { setState({ manifest: null, failed: true }); return undefined; }
    const request = new AbortController();
    setState({ manifest: null, failed: false });
    (async () => {
      try {
        const response = await fetch(manifestUrl, { signal: request.signal });
        if (!response.ok) throw new Error('Document unavailable');
        const manifest = await response.json();
        if (!validatePageManifest(manifest).valid) throw new Error('Document unavailable');
        setState({ manifest, failed: false });
      } catch {
        if (!request.signal.aborted) setState({ manifest: null, failed: true });
      }
    })();
    return () => request.abort();
  }, [manifestUrl]);
  return state;
}

function placeText(pages, pageCount, range) {
  const [first] = pages;
  const last = pages[pages.length - 1];
  const where = first === last ? `Page ${first} of ${pageCount}` : `Pages ${first}–${last} of ${pageCount}`;
  if (!range || first < range[0] || first > range[1]) return where;
  return `Article page ${first - range[0] + 1} of ${range[1] - range[0] + 1} · ${where}`;
}

/**
 * A page-based document from a page manifest: one page on a tall box, two on
 * a wide one, with zoom and pan. Every input (keys, touch, buttons, a remote)
 * goes through one `control` function that takes the reading commands of
 * shared/contracts/media/reading.mjs.
 *
 * @param {Object} props
 * @param {string} props.contentId
 * @param {string} props.manifestUrl
 * @param {number} [props.page] - Page to open at
 * @param {[number, number]} [props.range] - The article's first and last page
 * @param {number} [props.savedPage] - Where this document was left
 * @param {Function} [props.clear] - Closes the reader
 * @param {{current: Function|null}} [props.controlRef] - Receives the control function
 * @param {Function} [props.onPlace] - Told the place whenever it changes
 */
export default function DocumentReader({ contentId, manifestUrl, page: openPage, range: openRange, savedPage, clear, controlRef, onPlace }) {
  const { manifest, failed } = useManifest(manifestUrl);
  const stage = useRef(null);
  const spread = useRef(null);
  const box = useBoxSize(stage);
  const [view, dispatch] = useReducer(pageView, initialView);
  const [layout, setLayout] = useState('auto');
  const [page, setPage] = useState(null);
  const [broken, setBroken] = useState(() => new Set());
  const [limits, setLimits] = useState({ x: 0, y: 0 });
  const anchor = useRef(null);
  const pointers = useRef(new Map());
  const gesture = useRef(null);

  const pageCount = manifest?.totalPages ?? 0;
  const range = useMemo(() => {
    if (!Array.isArray(openRange) || openRange.length !== 2 || !pageCount) return null;
    const first = clamp(Math.round(openRange[0]), 1, pageCount);
    const last = clamp(Math.round(openRange[1]), first, pageCount);
    return [first, last];
  }, [openRange, pageCount]);
  const rtl = manifest?.readingDirection === 'rtl';
  const columns = layout === 'single' ? 1 : layout === 'double' ? 2 : columnsFor(box);
  const groups = useMemo(() => (manifest ? groupPages(manifest.pages, columns) : []), [manifest, columns]);

  // Where to open: the page asked for, else where it was left, else the article, else the cover.
  useEffect(() => {
    if (!manifest) return;
    const start = [openPage, savedPage, range?.[0], 1].find((p) => Number.isFinite(p) && p > 0);
    setPage(clamp(Math.round(start), 1, manifest.totalPages));
    setBroken(new Set());
  }, [manifest]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = page == null ? -1 : Math.max(0, groupOf(groups, page));
  const pagesShown = at >= 0 ? groups[at] ?? [] : [];
  const firstShown = pagesShown[0] ?? null;
  useReadingActivity({ workId: contentId, page: firstShown ?? undefined });

  const stateRef = useRef({});
  stateRef.current = { groups, at, view, limits, rtl, pageCount, clear };

  const turnTo = useCallback((index, edge = 'top') => {
    const { groups: all, at: now } = stateRef.current;
    const target = clamp(index, 0, all.length - 1);
    if (target === now || !all[target]) return false;
    anchor.current = edge;
    dispatch({ type: 'turn' });
    setPage(all[target][0]);
    return true;
  }, []);

  const control = useCallback((command) => {
    const { groups: all, at: now, view: seen, limits: reach, rtl: reversed, pageCount: total, clear: close } = stateRef.current;
    if (!command || now < 0) return false;
    switch (command.action) {
      case 'turn': return turnTo(now + (command.to === 'prev' ? -1 : 1));
      case 'goTo': {
        if (!Number.isFinite(command.page)) return false;
        const target = groupOf(all, clamp(Math.round(command.page), 1, total));
        return target >= 0 ? (turnTo(target), true) : false;
      }
      case 'zoom': dispatch({ type: 'zoom', to: command.to }); return true;
      case 'fit': dispatch({ type: 'fit', to: command.to }); return true;
      case 'layout': setLayout(['single', 'double'].includes(command.to) ? command.to : 'auto'); return true;
      case 'close': close?.(); return true;
      case 'pan': {
        const { direction } = command;
        const sign = direction === 'right' || direction === 'down' ? 1 : -1;
        const across = direction === 'left' || direction === 'right';
        const limit = across ? reach.x : reach.y;
        const here = across ? seen.x : seen.y;
        // Room left in that direction: move the view. At the edge: the next page in reading order.
        if (limit - sign * here > 0.001) {
          dispatch({ type: 'pan', dx: across ? sign * PAN_STEP : 0, dy: across ? 0 : sign * PAN_STEP, limitX: reach.x, limitY: reach.y });
          return true;
        }
        const forward = across ? (reversed ? sign < 0 : sign > 0) : sign > 0;
        return turnTo(now + (forward ? 1 : -1), forward ? 'top' : 'bottom');
      }
      default: return false;
    }
  }, [turnTo]);

  useEffect(() => {
    if (!controlRef) return undefined;
    controlRef.current = control;
    return () => { if (controlRef.current === control) controlRef.current = null; };
  }, [control, controlRef]);

  // How far the picture overflows the box, and where a new page starts.
  const measure = useCallback(() => {
    const picture = spread.current;
    if (!picture || !(box.width > 0) || !(box.height > 0)) return;
    const next = {
      x: Math.max(0, (picture.offsetWidth * view.zoom - box.width) / 2) / box.width,
      y: Math.max(0, (picture.offsetHeight * view.zoom - box.height) / 2) / box.height,
    };
    setLimits((was) => (Math.abs(was.x - next.x) < 0.001 && Math.abs(was.y - next.y) < 0.001 ? was : next));
    if (anchor.current) {
      const edge = anchor.current;
      anchor.current = null;
      dispatch({ type: 'pan', dx: 0, dy: edge === 'bottom' ? 10 : -10, limitX: next.x, limitY: next.y });
    } else {
      dispatch({ type: 'pan', dx: 0, dy: 0, limitX: next.x, limitY: next.y });
    }
  }, [box.width, box.height, view.zoom]);
  useLayoutEffect(measure, [measure, firstShown, view.fit, columns]);

  const place = useMemo(() => (firstShown == null ? null : {
    page: firstShown, pages: pagesShown, pageCount, range, zoom: view.zoom, fit: view.fit,
    layout: columns === 2 ? 'double' : 'single',
  }), [firstShown, pagesShown.join(','), pageCount, range, view.zoom, view.fit, columns]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (place) onPlace?.(place); }, [place, onPlace]);

  // Keys reach the reader wherever focus is, so a remote's presses work too.
  useEffect(() => {
    if (!manifest) return undefined;
    const onKey = (event) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || isField(event.target)) return;
      const { rtl: reversed, groups: all } = stateRef.current;
      const command = {
        ArrowRight: { action: 'pan', direction: 'right' },
        ArrowLeft: { action: 'pan', direction: 'left' },
        ArrowDown: { action: 'pan', direction: 'down' },
        ArrowUp: { action: 'pan', direction: 'up' },
        PageDown: { action: 'turn', to: 'next' },
        ' ': { action: 'turn', to: 'next' },
        PageUp: { action: 'turn', to: 'prev' },
        Home: { action: 'goTo', page: reversed ? Infinity : 1 },
        End: { action: 'goTo', page: reversed ? 1 : Infinity },
        '+': { action: 'zoom', to: 'in' },
        '=': { action: 'zoom', to: 'in' },
        '-': { action: 'zoom', to: 'out' },
        0: { action: 'zoom', to: 'reset' },
      }[event.key];
      if (!command) return;
      event.preventDefault();
      if (command.action === 'goTo') turnTo(command.page === 1 ? 0 : all.length - 1);
      else control(command);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [manifest, control, turnTo]);

  // Touch and trackpad: swipe to turn, drag to pan when there is somewhere to go, pinch to zoom.
  const spanOf = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const onPointerDown = (event) => {
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    gesture.current = pointers.current.size === 2
      ? { kind: 'pinch', span: spanOf() }
      : { kind: 'drag', x: event.clientX, y: event.clientY, startX: event.clientX, moved: false };
  };
  const onPointerMove = (event) => {
    if (!pointers.current.has(event.pointerId) || !gesture.current) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const now = gesture.current;
    if (now.kind === 'pinch') {
      const span = spanOf();
      if (now.span > 0 && span / now.span > 1.25) { control({ action: 'zoom', to: 'in' }); now.span = span; }
      else if (now.span > 0 && span / now.span < 0.8) { control({ action: 'zoom', to: 'out' }); now.span = span; }
      return;
    }
    const { limits: reach } = stateRef.current;
    if ((reach.x > 0 || reach.y > 0) && box.width > 0 && box.height > 0) {
      dispatch({ type: 'pan', dx: (now.x - event.clientX) / box.width, dy: (now.y - event.clientY) / box.height, limitX: reach.x, limitY: reach.y });
      now.moved = true;
    }
    now.x = event.clientX;
    now.y = event.clientY;
  };
  const onPointerUp = (event) => {
    const now = gesture.current;
    pointers.current.delete(event.pointerId);
    if (pointers.current.size === 0) gesture.current = null;
    if (!now || now.kind !== 'drag' || now.moved) return;
    const travelled = event.clientX - now.startX;
    if (Math.abs(travelled) < SWIPE_PX) return;
    const forward = stateRef.current.rtl ? travelled > 0 : travelled < 0;
    control({ action: 'turn', to: forward ? 'next' : 'prev' });
  };
  const onWheel = (event) => {
    if (event.ctrlKey) { control({ action: 'zoom', to: event.deltaY < 0 ? 'in' : 'out' }); return; }
    const { limits: reach } = stateRef.current;
    if ((reach.x > 0 || reach.y > 0) && box.width > 0 && box.height > 0) {
      dispatch({ type: 'pan', dx: event.deltaX / box.width, dy: event.deltaY / box.height, limitX: reach.x, limitY: reach.y });
    }
  };

  // The next pages, fetched ahead at the size they will be drawn.
  const drawnWidth = useCallback((count) => {
    if (!(box.width > 0)) return 1200;
    const ratio = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    return (box.width / count) * ratio * Math.max(1, view.zoom);
  }, [box.width, view.zoom]);
  useEffect(() => {
    const ahead = groups[at + 1];
    if (!manifest || !ahead || typeof Image !== 'function') return;
    for (const index of ahead) new Image().src = sizedUrl(manifest.pages[index - 1].url, drawnWidth(ahead.length));
  }, [manifest, groups, at, drawnWidth]);

  if (failed) return <div className="paged-reader paged-reader--placeholder"><p role="status">Document unavailable</p></div>;
  if (!manifest || page == null) return <div className="paged-reader paged-reader--placeholder"><p role="status">Loading…</p></div>;

  const drawn = rtl ? [...pagesShown].reverse() : pagesShown;
  const widthFit = view.fit === 'width';
  const transform = `translate(${-view.x * box.width}px, ${-view.y * box.height}px) scale(${view.zoom})`;
  return <section className="document-reader" aria-label={manifest.title || 'Document'}>
    <div ref={stage} className="document-reader__stage" onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onWheel={onWheel}>
      <div ref={spread} data-testid="document-reader-spread" style={{ transform }}
        className={`document-reader__spread document-reader__spread--${drawn.length}${widthFit ? ' document-reader__spread--width' : ''}`}>
        {drawn.map((index) => {
          const shownPage = manifest.pages[index - 1];
          return broken.has(index)
            ? <p key={index} className="document-reader__missing">Page unavailable</p>
            : <img key={index} draggable={false} alt={shownPage.description || shownPage.label || `Page ${index}`}
                src={sizedUrl(shownPage.url, drawnWidth(drawn.length))} onLoad={measure}
                onError={() => setBroken((was) => new Set(was).add(index))} />;
        })}
      </div>
    </div>
    <nav className="document-reader__controls" aria-label="Document controls">
      <button type="button" onClick={() => control({ action: 'turn', to: 'prev' })} disabled={at <= 0}>Previous page</button>
      <output role="status" aria-live="polite">{placeText(pagesShown, pageCount, range)}</output>
      <button type="button" onClick={() => control({ action: 'turn', to: 'next' })} disabled={at >= groups.length - 1}>Next page</button>
      <button type="button" onClick={() => control({ action: 'zoom', to: 'out' })} disabled={view.zoom <= 1}>Zoom out</button>
      <button type="button" onClick={() => control({ action: 'zoom', to: 'in' })} disabled={view.zoom >= 4}>Zoom in</button>
      <button type="button" onClick={() => control({ action: 'fit', to: widthFit ? 'page' : 'width' })}>{widthFit ? 'Fit to page' : 'Fit to width'}</button>
    </nav>
  </section>;
}
