import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { validatePageManifest } from '@shared-contracts/reading/pageManifest.mjs';
import { useReadingActivity } from '../../useReadingActivity.js';
import { aspectOf, columnsFor, drawnSizes, groupOf, groupPages } from './pageLayout.js';
import { initialView, pageView } from './pageView.js';
import { useBoxSize } from './useBoxSize.js';

const PAN_STEP = 0.25;
const FAR_PAN_STEP = 1 / 3;
const SWIPE_PX = 48;
const PINCH_WHEEL = 40;
const AWAKE_MS = 2500;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const isField = (node) => node instanceof HTMLElement
  && (node.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName));

/** A page image at the width it is drawn; the server snaps it to the size it keeps. */
function sizedUrl(url, width) {
  if (!(width > 0)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}w=${Math.ceil(width)}`;
}

/** A television: a large box with no mouse and no touch, read from across the room. */
const isFar = (box) => box.width >= 1600 && typeof window !== 'undefined' && !(window.navigator?.maxTouchPoints > 0)
  && window.matchMedia?.('(pointer: coarse), (pointer: none)')?.matches === true;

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
 * @param {Function} [props.onPlace] - Told the place whenever it changes, and whether a page was turned to get there
 */
export default function DocumentReader({ contentId, manifestUrl, page: openPage, range: openRange, savedPage, clear, controlRef, onPlace }) {
  const { manifest, failed } = useManifest(manifestUrl);
  const [stage, box, stageNode] = useBoxSize();
  const far = isFar(box);
  const [view, dispatch] = useReducer(pageView, initialView);
  const [layout, setLayout] = useState('auto');
  const [page, setPage] = useState(null);
  const [broken, setBroken] = useState(() => new Set());
  const [natural, setNatural] = useState({});
  const [awake, setAwake] = useState(true);
  const anchor = useRef(null);
  const pointers = useRef(new Map());
  const gesture = useRef(null);
  const sleep = useRef(null);
  const turned = useRef(false);
  // The far screen's first step in chose one page; its way out gives the pair back.
  const stepped = useRef(false);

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

  const drawn = rtl ? [...pagesShown].reverse() : pagesShown;
  const sizes = drawnSizes(drawn.map((index) => natural[index] ?? aspectOf(manifest?.pages[index - 1])), box, view.fit);
  // How far the picture runs past the box on each side, as a fraction of the box.
  const picture = sizes ? { width: sizes.reduce((sum, size) => sum + size.width, 0), height: sizes[0].height } : null;
  const over = (size, room) => Math.max(0, (size * view.zoom - room) / 2) / room;
  const limitX = picture ? over(picture.width, box.width) : 0;
  const limitY = picture ? over(picture.height, box.height) : 0;

  const stateRef = useRef({});
  stateRef.current = { groups, at, view, limits: { x: limitX, y: limitY }, rtl, pageCount, clear, far, columns, firstShown };

  // The controls show on any input, then get out of the way of the page.
  const wake = useCallback(() => {
    setAwake(true);
    clearTimeout(sleep.current);
    sleep.current = setTimeout(() => setAwake(false), AWAKE_MS);
  }, []);
  useEffect(() => { wake(); return () => clearTimeout(sleep.current); }, [wake]);

  const turnTo = useCallback((index, edge = 'top') => {
    const { groups: all, at: now } = stateRef.current;
    const target = clamp(index, 0, all.length - 1);
    if (target === now || !all[target]) return false;
    anchor.current = edge;
    turned.current = true;
    // A page that failed to load gets another try when it is turned to again.
    setBroken((was) => (was.size > 0 ? new Set() : was));
    dispatch({ type: 'turn' });
    setPage(all[target][0]);
    return true;
  }, []);

  const control = useCallback((command) => {
    const { groups: all, at: now, view: seen, limits: reach, rtl: reversed, pageCount: total, clear: close, far: fromAfar, columns: shownColumns } = stateRef.current;
    if (!command) return false;
    if (command.action === 'close') { close?.(); return true; }
    if (now < 0) return false;
    wake();
    const unstep = () => { if (stepped.current) { stepped.current = false; setLayout('auto'); } };
    switch (command.action) {
      case 'turn': return turnTo(now + (command.to === 'prev' ? -1 : 1));
      case 'goTo': {
        if (!Number.isFinite(command.page)) return false;
        const target = groupOf(all, clamp(Math.round(command.page), 1, total));
        return target >= 0 ? (turnTo(target), true) : false;
      }
      case 'zoom': {
        // From across the room, the first step in from a pair is one page as wide as the screen, and the
        // last step out goes back to the pair.
        if (fromAfar && seen.zoom === 1 && command.to === 'in' && shownColumns === 2) {
          stepped.current = true;
          setLayout('single');
          anchor.current = 'top';
          dispatch({ type: 'fit', to: 'width' });
          return true;
        }
        if (fromAfar && seen.fit === 'width' && (command.to === 'reset' || (command.to === 'out' && seen.zoom === 1))) {
          unstep();
          dispatch({ type: 'fit', to: 'page' });
          return true;
        }
        dispatch({ type: 'zoom', to: command.to });
        return true;
      }
      case 'fit': if (command.to === 'page') unstep(); anchor.current = 'top'; dispatch({ type: 'fit', to: command.to }); return true;
      case 'layout': stepped.current = false; setLayout(['single', 'double'].includes(command.to) ? command.to : 'auto'); return true;
      case 'pan': {
        const { direction } = command;
        const sign = direction === 'right' || direction === 'down' ? 1 : -1;
        const across = direction === 'left' || direction === 'right';
        const limit = across ? reach.x : reach.y;
        const here = across ? seen.x : seen.y;
        // Room left in that direction: move the view. At the edge: the next page in reading order.
        if (limit - sign * here > 0.001) {
          const step = sign * (fromAfar ? FAR_PAN_STEP : PAN_STEP);
          dispatch({ type: 'pan', dx: across ? step : 0, dy: across ? 0 : step, limitX: reach.x, limitY: reach.y });
          return true;
        }
        const forward = across ? (reversed ? sign < 0 : sign > 0) : sign > 0;
        return turnTo(now + (forward ? 1 : -1), forward ? 'top' : 'bottom');
      }
      default: return false;
    }
  }, [turnTo, wake]);

  useEffect(() => {
    if (!controlRef) return undefined;
    controlRef.current = control;
    return () => { if (controlRef.current === control) controlRef.current = null; };
  }, [control, controlRef]);

  // A new page starts at its top (or at its foot, when read backwards); otherwise the view stays inside the picture.
  const measured = Boolean(picture);
  useLayoutEffect(() => {
    if (!measured) return;
    const edge = anchor.current;
    anchor.current = null;
    dispatch({ type: 'pan', dx: 0, dy: edge === 'bottom' ? 1000 : edge === 'top' ? -1000 : 0, limitX, limitY });
  }, [measured, limitX, limitY, firstShown]);

  // On a far screen a page at full width is a step in from the whole page, and is reported as that much zoom,
  // so a remote can tell that it zoomed and offer the way out.
  const shownZoom = far && view.fit === 'width' && picture
    ? Math.round(view.zoom * Math.max(1, picture.height / box.height) * 100) / 100 : view.zoom;
  // No place before the box is measured: which pages share the screen is not known yet.
  const place = useMemo(() => (firstShown == null || !measured ? null : {
    page: firstShown, pages: pagesShown, pageCount, range, zoom: shownZoom, fit: view.fit,
    layout: columns === 2 ? 'double' : 'single',
  }), [firstShown, measured, pagesShown.join(','), pageCount, range, shownZoom, view.fit, columns]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (place) onPlace?.(place, turned.current); }, [place, onPlace]);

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
      wake();
      if (command.action === 'goTo') turnTo(command.page === 1 ? 0 : all.length - 1);
      else control(command);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [manifest, control, turnTo, wake]);

  // Touch and trackpad: swipe to turn, drag to pan when there is somewhere to go, pinch to zoom.
  const spanOf = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const onPointerDown = (event) => {
    wake();
    // Held, so a drag that ends over the controls still ends here.
    try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch { /* the pointer is already gone */ }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    gesture.current = pointers.current.size === 2
      ? { kind: 'pinch', span: spanOf() }
      : { kind: 'drag', x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY };
  };
  const onPointerMove = (event) => {
    if (event.pointerType === 'mouse') wake();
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
      if (stageNode) stageNode.dataset.dragging = 'true';
    }
    now.x = event.clientX;
    now.y = event.clientY;
  };
  const onPointerUp = (event) => {
    const now = gesture.current;
    pointers.current.delete(event.pointerId);
    if (pointers.current.size === 0) {
      gesture.current = null;
      if (stageNode) delete stageNode.dataset.dragging;
    } else if (pointers.current.size === 1) {
      // The finger left from a pinch moves the page; lifting it is not a swipe.
      const [left] = pointers.current.values();
      gesture.current = { kind: 'drag', x: left.x, y: left.y, pinched: true };
    }
    // A swipe across turns the page unless there is picture to move to on that axis.
    if (!now || now.kind !== 'drag' || now.pinched || stateRef.current.limits.x > 0) return;
    const travelled = event.clientX - now.startX;
    if (Math.abs(travelled) < SWIPE_PX || Math.abs(travelled) < Math.abs(event.clientY - now.startY)) return;
    const forward = stateRef.current.rtl ? travelled > 0 : travelled < 0;
    control({ action: 'turn', to: forward ? 'next' : 'prev' });
  };
  // Attached by hand: the browser must be told a pinch is taken, and React's own wheel listener cannot say so.
  useEffect(() => {
    if (!stageNode) return undefined;
    let pinch = 0;
    const onWheel = (event) => {
      event.preventDefault();
      if (event.ctrlKey) {
        pinch += event.deltaY;
        if (Math.abs(pinch) < PINCH_WHEEL) return;
        control({ action: 'zoom', to: pinch < 0 ? 'in' : 'out' });
        pinch = 0;
        return;
      }
      const { limits: reach } = stateRef.current;
      if (reach.x > 0 || reach.y > 0) {
        dispatch({ type: 'pan', dx: event.deltaX / stageNode.clientWidth, dy: event.deltaY / stageNode.clientHeight, limitX: reach.x, limitY: reach.y });
      }
    };
    stageNode.addEventListener('wheel', onWheel, { passive: false });
    return () => stageNode.removeEventListener('wheel', onWheel);
  }, [stageNode, control]);

  // The next pages, fetched ahead at the size they will be drawn.
  const ratio = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
  const wanted = (size) => (size ? size.width * ratio * view.zoom : 1200);
  useEffect(() => {
    const ahead = groups[at + 1];
    if (!manifest || !ahead || typeof Image !== 'function') return;
    const next = drawnSizes(ahead.map((index) => aspectOf(manifest.pages[index - 1])), box, view.fit);
    ahead.forEach((index, i) => { new Image().src = sizedUrl(manifest.pages[index - 1].url, wanted(next?.[i])); });
  }, [manifest, groups, at, box, view.fit, view.zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  if (failed) return <div className="paged-reader paged-reader--placeholder"><p role="status">Document unavailable</p></div>;
  if (!manifest || page == null) return <div className="paged-reader paged-reader--placeholder"><p role="status">Loading…</p></div>;

  const widthFit = view.fit === 'width';
  const transform = `translate(${-view.x * box.width}px, ${-view.y * box.height}px) scale(${view.zoom})`;
  return <section className={`document-reader${awake ? ' document-reader--awake' : ''}${far ? ' document-reader--far' : ''}`} aria-label={manifest.title || 'Document'}>
    <div ref={stage} className="document-reader__stage" onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
      <div data-testid="document-reader-spread" style={{ transform }}
        className={`document-reader__spread${widthFit ? ' document-reader__spread--width' : ''}`}>
        {drawn.map((index, i) => {
          const shownPage = manifest.pages[index - 1];
          return broken.has(index)
            ? <p key={index} className="document-reader__missing">Page unavailable</p>
            : <img key={index} draggable={false} style={sizes?.[i]} alt={shownPage.description || shownPage.label || `Page ${index}`}
                src={sizedUrl(shownPage.url, wanted(sizes?.[i]))}
                onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
                  // The image has the last word on its shape; a manifest may not give one.
                  if (!(naturalWidth > 0 && naturalHeight > 0)) return;
                  const aspect = naturalWidth / naturalHeight;
                  setNatural((was) => (Math.abs((was[index] ?? aspectOf(shownPage)) - aspect) < 0.01 ? was : { ...was, [index]: aspect }));
                }}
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
