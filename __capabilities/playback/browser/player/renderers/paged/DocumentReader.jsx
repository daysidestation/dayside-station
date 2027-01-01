import { useLoadingRegion } from '#frontend/lib/ui/useLoadingRegion.js';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { PlotShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  IconArrowsMaximize, IconArrowsHorizontal, IconChevronLeft, IconChevronRight, IconKeyboard, IconLayoutGrid, IconX, IconZoomIn, IconZoomOut,
} from '@tabler/icons-react';
import { holdOwnControls } from '../../../../../../frontend/src/lib/ui/ownControls.js';
import { validatePageManifest } from '@shared-contracts/reading/pageManifest.mjs';
import { useReadingActivity } from '../../useReadingActivity.js';
import { aspectOf, columnsFor, drawnSizes, groupOf, groupPages, nearbyPages } from './pageLayout.js';
import { initialView, pageView } from './pageView.js';
import PageBrowser from './PageBrowser.jsx';
import { PageImage } from './PageImage.jsx';
import { isFar } from './isFar.js';
import { readerKey } from './readerKey.js';
import { useBoxSize } from './useBoxSize.js';
import { createWheelTurns } from './wheelTurns.js';

const PAN_STEP = 0.25;
const FAR_PAN_STEP = 1 / 3;
const SWIPE_PX = 48;
const PINCH_WHEEL = 40;
const REST_MS = 400;
const AWAKE_MS = 2500;
// Pages kept drawn and ready around the one on screen. Forwards first: that is the way most pages turn.
const READY = [1, 2, 3, -1];
// Nothing is drawn over the page. What is beside or above it is used once it is this large: a bar that holds a column
// of icons, a bar that holds words, a band that holds either.
const ICONS_PX = 56;
const WORDS_PX = 120;
const BAND_PX = 80;
// The row the page makes room for while the pointer is in use, when there is no empty space.
const ROW_PX = 56;
const TAP_PX = 10;
const SHORTCUTS = [
  // Keys, number pad, what they do
  ['→  Space  Page Down', '6', 'Next page'],
  ['←  Shift Space  Page Up', '4', 'Previous page'],
  ['↓  ↑', '2  8', 'Move down or up, then on to the next page'],
  ['Scroll', '', 'Turn the page, or move around when zoomed in'],
  ['G  Enter', '5  Enter', 'All pages and contents'],
  [']  [', '9  7', 'Next or previous article'],
  ['Home  End', '1  3', 'First or last page'],
  ['+  −  0', '+  −  0', 'Zoom in, out, whole page'],
  ['W', '*', 'Fit to width or to page'],
  ['D', '', 'One page or two'],
  ['?', '.', 'These shortcuts'],
  ['Esc', '/', 'Close'],
];
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const isField = (node) => node instanceof HTMLElement
  && (node.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName));

function useManifest(manifestUrl, source) {
  const [state, setState] = useState({ manifest: null, failed: false });
  useEffect(() => {
    if (source) return undefined;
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
  }, [manifestUrl, source]);
  return source ?? state;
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
 * @param {string} [props.manifestUrl]
 * @param {{manifest: object|null, failed: boolean|string}} [props.source] - A manifest made here instead (a PDF), and why there is none
 * @param {number} [props.page] - Page to open at
 * @param {[number, number]} [props.range] - The article's first and last page
 * @param {number} [props.savedPage] - Where this document was left
 * @param {Function} [props.clear] - Closes the reader
 * @param {{current: Function|null}} [props.controlRef] - Receives the control function
 * @param {Function} [props.onPlace] - Told the place whenever it changes, and whether a page was turned to get there
 * @param {boolean} [props.following] - Someone else turns the pages: only `controlRef` does, and the keys here do nothing
 */
export default function DocumentReader({ contentId, manifestUrl, source, page: openPage, range: openRange, savedPage, clear, controlRef, onPlace, referenceOnly = false, following = false }) {
  const { manifest, failed } = useManifest(manifestUrl, source);
  const [stage, box, stageNode] = useBoxSize();
  const far = isFar(box);
  const [view, dispatch] = useReducer(pageView, initialView);
  const [layout, setLayout] = useState('auto');
  const [page, setPage] = useState(null);
  const [broken, setBroken] = useState(() => new Set());
  const [natural, setNatural] = useState({});
  // 'seen': a page was just turned, so say where this is. 'handy': the pointer is in use, so the buttons are out.
  const [awake, setAwake] = useState(() => (window.navigator?.maxTouchPoints > 0 ? 'handy' : 'seen'));
  const [loaded, setLoaded] = useState(() => new Set());
  const [panel, setPanel] = useState(null); // 'pages' | 'keys' | null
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
    setLoaded(new Set());
  }, [manifest]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = page == null ? -1 : Math.max(0, groupOf(groups, page));
  const pagesShown = at >= 0 ? groups[at] ?? [] : [];
  const firstShown = pagesShown[0] ?? null;

  const inOrder = (group) => (rtl ? [...group].reverse() : group);
  const sizesOf = (group, fit = view.fit) => drawnSizes(inOrder(group).map((index) => natural[index] ?? aspectOf(manifest?.pages[index - 1])), box, fit);
  const sizes = sizesOf(pagesShown);
  // How far the picture runs past the box on each side, as a fraction of the box.
  const pictureOf = (drawn) => (drawn ? { width: drawn.reduce((sum, size) => sum + size.width, 0), height: drawn[0].height } : null);
  const picture = pictureOf(sizes);
  const whole = pictureOf(sizesOf(pagesShown, 'page'));
  const over = (size, room) => Math.max(0, (size * view.zoom - room) / 2) / room;
  const limitX = picture ? over(picture.width, box.width) : 0;
  const limitY = picture ? over(picture.height, box.height) : 0;

  const stateRef = useRef({});
  stateRef.current = { groups, at, view, limits: { x: limitX, y: limitY }, rtl, pageCount, clear, far, columns, firstShown, contents: manifest?.contents ?? [], panel, fit: view.fit,
    size: whole && { width: whole.width / box.width, height: whole.height / box.height } };

  // The place shows on any input and the buttons only for the pointer, then both go away.
  const wake = useCallback((how = 'seen') => {
    setAwake((was) => (was === 'handy' ? was : how));
    clearTimeout(sleep.current);
    sleep.current = setTimeout(() => setAwake(null), AWAKE_MS);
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
    // It comes many times a second while a finger moves, so it does not bring up the page number.
    if (command.action === 'view') {
      const { size } = stateRef.current;
      if (!size || command.page !== stateRef.current.firstShown) return false;
      setPanel(null);
      if (command.zoom === 1 && stepped.current) { stepped.current = false; setLayout('auto'); }
      anchor.current = null;
      dispatch({ type: 'view', zoom: command.zoom, at: { x: command.x, y: command.y }, size });
      return true;
    }
    wake();
    setPanel(null);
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
  // Where a remote that shows the pages should start: said once the picture has come to rest.
  const centre = (offset, room, size) => (size ? Math.round(clamp(0.5 + (offset * room) / (size * view.zoom), 0, 1) * 100) / 100 : 0.5);
  const spotX = centre(view.x, box.width, picture?.width), spotY = centre(view.y, box.height, picture?.height);
  const [rest, setRest] = useState({ x: 0.5, y: 0.5 });
  useEffect(() => {
    const timer = setTimeout(() => setRest((was) => (was.x === spotX && was.y === spotY ? was : { x: spotX, y: spotY })), REST_MS);
    return () => clearTimeout(timer);
  }, [spotX, spotY]);
  const lastShown = pagesShown[pagesShown.length - 1];
  const articles = manifest?.contents ?? [];
  const article = articles.filter((entry) => entry.page <= lastShown).pop() ?? null;
  useReadingActivity({
    workId: referenceOnly ? null : contentId, page: firstShown ?? undefined, pageCount,
    open: place && {
      title: manifest.title, cover: manifest.cover, nearby: nearbyPages(manifest.pages, firstShown), to: lastShown, label: article?.title,
      next: articles.find((entry) => entry.page > lastShown)?.title,
      view: { zoom: place.zoom, fit: place.fit, layout: place.layout, ...rest },
    },
  });

  // The article before or after the one being read. Back goes to the start of this one first, as a player does.
  const toArticle = useCallback((step) => {
    const { contents, firstShown: here, groups: all } = stateRef.current;
    const starts = contents.map((entry) => entry.page);
    const target = step > 0 ? starts.find((start) => start > here) : starts.filter((start) => start < here).pop();
    if (target != null) turnTo(groupOf(all, target));
  }, [turnTo]);

  // Keys reach the reader wherever focus is, so a remote's presses work too.
  useEffect(() => {
    if (!manifest || following) return undefined;
    const onKey = (event) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || isField(event.target)) return;
      const { rtl: reversed, groups: all, fit, columns: shownColumns, clear: close } = stateRef.current;
      const closes = event.key !== 'Escape' && typeof close === 'function';
      const onButton = event.target instanceof HTMLElement && event.target.closest('button') !== null;
      // Space and Enter press the button that has focus.
      if (onButton && (event.key === ' ' || event.key === 'Enter')) return;
      const act = {
        ArrowRight: () => control({ action: 'pan', direction: 'right' }),
        ArrowLeft: () => control({ action: 'pan', direction: 'left' }),
        ArrowDown: () => control({ action: 'pan', direction: 'down' }),
        ArrowUp: () => control({ action: 'pan', direction: 'up' }),
        PageDown: () => control({ action: 'turn', to: 'next' }),
        ' ': () => control({ action: 'turn', to: event.shiftKey ? 'prev' : 'next' }),
        PageUp: () => control({ action: 'turn', to: 'prev' }),
        Home: () => turnTo(reversed ? all.length - 1 : 0),
        End: () => turnTo(reversed ? 0 : all.length - 1),
        '+': () => control({ action: 'zoom', to: 'in' }),
        '=': () => control({ action: 'zoom', to: 'in' }),
        '-': () => control({ action: 'zoom', to: 'out' }),
        0: () => control({ action: 'zoom', to: 'reset' }),
        w: () => control({ action: 'fit', to: fit === 'width' ? 'page' : 'width' }),
        d: () => control({ action: 'layout', to: shownColumns === 2 ? 'single' : 'double' }),
        ']': () => toArticle(1),
        '[': () => toArticle(-1),
        g: () => setPanel('pages'),
        t: () => setPanel('pages'),
        Enter: () => setPanel('pages'),
        '?': () => setPanel((was) => (was === 'keys' ? null : 'keys')),
        // Only from the number pad: the Escape key itself is taken below. Here, so a screen with a
        // programmed pad hears it first.
        Escape: closes ? () => control({ action: 'close' }) : null,
      }[readerKey(event)];
      if (!act) return;
      event.preventDefault();
      wake();
      act();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [manifest, control, turnTo, toArticle, wake, following]);

  // Escape puts the list of shortcuts away, then closes the document. Taken before the screen hears it, so that
  // one press does one thing; where nothing can be closed from here the screen has it.
  const closable = typeof clear === 'function';
  // On a touch screen Close is one tap away here, so the screen draws no bar of its own over the page. A document
  // that does not load, or cannot be closed from here, keeps the screen's bar.
  const ownControls = Boolean(manifest) && closable && !far;
  useEffect(() => (ownControls ? holdOwnControls() : undefined), [ownControls]);
  useEffect(() => {
    if (panel === 'pages' || (panel !== 'keys' && !closable)) return undefined;
    const onKey = (event) => {
      // With the list open, the pad's / puts it away too.
      if ((panel === 'keys' ? readerKey(event) : event.key) !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (panel === 'keys') setPanel(null);
      else control({ action: 'close' });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [panel, closable, control]);

  // Touch and trackpad: swipe to turn, drag to pan when there is somewhere to go, pinch to zoom.
  const spanOf = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const onPointerDown = (event) => {
    if (event.pointerType === 'mouse') wake('handy');
    // Held, so a drag that ends over the controls still ends here.
    try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch { /* the pointer is already gone */ }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    gesture.current = pointers.current.size === 2
      ? { kind: 'pinch', span: spanOf() }
      : { kind: 'drag', x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY };
  };
  const onPointerMove = (event) => {
    if (event.pointerType === 'mouse') wake('handy');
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
    if (!now || now.kind !== 'drag' || now.pinched) return;
    // A tap brings the buttons.
    if (Math.hypot(event.clientX - now.startX, event.clientY - now.startY) < TAP_PX) { wake('handy'); return; }
    // A swipe across turns the page unless there is picture to move to on that axis.
    if (stateRef.current.limits.x > 0) return;
    const travelled = event.clientX - now.startX;
    if (Math.abs(travelled) < SWIPE_PX || Math.abs(travelled) < Math.abs(event.clientY - now.startY)) return;
    const forward = stateRef.current.rtl ? travelled > 0 : travelled < 0;
    control({ action: 'turn', to: forward ? 'next' : 'prev' });
  };
  // Attached by hand: the browser must be told a pinch is taken, and React's own wheel listener cannot say so.
  useEffect(() => {
    if (!stageNode) return undefined;
    let pinch = 0;
    const turns = createWheelTurns();
    const onWheel = (event) => {
      event.preventDefault();
      if (event.ctrlKey) {
        pinch += event.deltaY;
        if (Math.abs(pinch) < PINCH_WHEEL) return;
        control({ action: 'zoom', to: pinch < 0 ? 'in' : 'out' });
        pinch = 0;
        return;
      }
      const { limits: reach, view: seen, rtl: reversed } = stateRef.current;
      const across = Math.abs(event.deltaX) > Math.abs(event.deltaY);
      const delta = across ? event.deltaX : event.deltaY;
      if (!delta) return;
      const limit = across ? reach.x : reach.y;
      const here = across ? seen.x : seen.y;
      // Room left that way: move the view. The gesture that reaches the edge stops there; the next one turns the page.
      if (limit - Math.sign(delta) * here > 0.001) {
        turns.hold(delta, event.timeStamp);
        const line = event.deltaMode > 0 ? 40 : 1;
        dispatch({ type: 'pan', dx: (event.deltaX * line) / stageNode.clientWidth, dy: (event.deltaY * line) / stageNode.clientHeight, limitX: reach.x, limitY: reach.y });
        return;
      }
      const turn = turns.turn(event, delta, event.timeStamp);
      if (!turn) return;
      const forward = across && reversed ? turn < 0 : turn > 0;
      wake();
      turnTo(stateRef.current.at + (forward ? 1 : -1), forward ? 'top' : 'bottom');
    };
    stageNode.addEventListener('wheel', onWheel, { passive: false });
    return () => stageNode.removeEventListener('wheel', onWheel);
  }, [stageNode, control, turnTo, wake]);

  const ratio = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
  const wanted = (size) => (size ? size.width * ratio * view.zoom : 1200);

  // The pages on screen, and once those have arrived the ones around them, hidden but drawn: a turn only
  // shows them. The station draws a page it has not drawn before in two or three seconds.
  const arrived = pagesShown.length > 0 && pagesShown.every((index) => loaded.has(index) || broken.has(index));
  const mounted = [at, ...(arrived ? READY.map((step) => at + step) : [])].filter((position) => groups[position]);

  // The small pages of the grid, one at a time while the reader reads: the station keeps each one it has drawn.
  const settled = arrived && mounted.every((position) => groups[position].every((index) => loaded.has(index) || broken.has(index)));
  const started = useRef(null);
  useEffect(() => {
    if (!settled || started.current === manifest || !manifest.pages[0]?.thumbnail) return;
    started.current = manifest;
    const nearest = [...manifest.pages].sort((a, b) => Math.abs(a.index - page) - Math.abs(b.index - page));
    const next = () => {
      const entry = nearest.shift();
      if (!entry || started.current !== manifest) return;
      const image = new Image();
      image.onload = next;
      image.onerror = next;
      image.src = entry.thumbnail;
    };
    next();
  }, [settled, manifest]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { started.current = null; }, []);

  const timing = useLoadingRegion('DocumentReader', 'content', failed ? 'failed' : !manifest || page == null ? 'loading' : 'loaded');
  if (failed) return <div className="paged-reader paged-reader--placeholder paged-reader--document"><p role="status">{typeof failed === 'string' ? failed : 'Document unavailable'}</p></div>;
  if (!manifest || page == null) return <div className="paged-reader paged-reader--placeholder paged-reader--document"><DataSlot timing={timing} name="document" outcome="loading"
    placeholder={DocumentReaderShape} role="status" aria-label="Loading document" /></div>;

  const widthFit = view.fit === 'width';
  const transform = `translate(${-view.x * box.width}px, ${-view.y * box.height}px) scale(${view.zoom})`;
  // The empty space around a whole page: bars beside it, else bands above and below, else none.
  const still = picture && view.zoom === 1;
  const side = still ? Math.floor((box.width - picture.width) / 2) : 0;
  const band = still ? Math.floor((box.height - picture.height) / 2) : 0;
  const room = side >= (far ? WORDS_PX : ICONS_PX) ? 'side' : band >= BAND_PX ? 'band' : 'none';
  const titled = room === 'band' || (room === 'side' && side >= WORDS_PX);
  const issue = [manifest.series, manifest.title].filter(Boolean);
  const open = (index) => { setPanel(null); turnTo(groupOf(groups, index)); };
  const where = <>
    <output className="document-reader__said" role="status" aria-live="polite">{placeText(pagesShown, pageCount, range)}</output>
    <p className="document-reader__count" aria-hidden="true">
      <span>{firstShown === lastShown ? firstShown : `${firstShown}–${lastShown}`}</span><span> / {pageCount}</span>
    </p>
  </>;
  const button = (name, Icon, onClick, disabled = false) => <button type="button" aria-label={name} title={name} onClick={onClick} disabled={disabled}>
    <Icon size={24} stroke={1.75} aria-hidden="true" />
  </button>;
  const className = ['document-reader', `document-reader--${room}`, awake && 'document-reader--awake', awake === 'handy' && 'document-reader--handy', far && 'document-reader--far'].filter(Boolean).join(' ');
  return <section className={className} aria-label={manifest.title || 'Document'}
    style={{ '--side': `${side}px`, '--band': `${band}px`, '--row': `${ROW_PX}px`, '--shrink': box.height > ROW_PX ? (box.height - ROW_PX) / box.height : 1 }}>
    <div ref={stage} className="document-reader__stage" onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
      {mounted.map((position) => {
        const shown = position === at;
        const group = inOrder(groups[position]);
        const groupSizes = shown ? sizes : sizesOf(groups[position]);
        return <div key={groups[position][0]} style={{ transform }} aria-hidden={shown ? undefined : true}
          data-testid={shown ? 'document-reader-spread' : 'document-reader-ready'}
          className={`document-reader__spread${widthFit ? ' document-reader__spread--width' : ''}${shown ? '' : ' document-reader__spread--ready'}`}>
          {group.map((index, i) => {
            const shownPage = manifest.pages[index - 1];
            return broken.has(index)
              ? <p key={index} className="document-reader__missing">Page unavailable</p>
              : <PageImage key={index} page={shownPage} width={wanted(groupSizes?.[i])} style={groupSizes?.[i]} alt={shownPage.description || shownPage.label || `Page ${index}`}
                  onLoad={({ currentTarget }) => {
                    // Unpacked now, so showing it later costs nothing.
                    currentTarget.decode?.().catch(() => {});
                    setLoaded((was) => (was.has(index) ? was : new Set(was).add(index)));
                    const { naturalWidth, naturalHeight } = currentTarget;
                    // The image has the last word on its shape; a manifest may not give one.
                    if (!(naturalWidth > 0 && naturalHeight > 0)) return;
                    const aspect = naturalWidth / naturalHeight;
                    setNatural((was) => (Math.abs((was[index] ?? aspectOf(shownPage)) - aspect) < 0.01 ? was : { ...was, [index]: aspect }));
                  }}
                  onError={() => setBroken((was) => new Set(was).add(index))} />;
          })}
        </div>;
      })}
    </div>
    {titled && <header className="document-reader__heading">
      {manifest.cover && <img src={manifest.cover} alt="" draggable={false} />}
      <div>
        <p>{issue.map((part, i) => <span key={part}>{i > 0 && <i> · </i>}{part}</span>)}</p>
        {article && <h1>{article.title}</h1>}
      </div>
    </header>}
    {/* Buttons are for a hand at this screen. A far screen is worked from somewhere else. */}
    {far ? <div className="document-reader__place">{where}</div> : <nav className="document-reader__controls" aria-label="Document controls"
      onPointerMove={() => wake('handy')}>
      {button('Previous page', IconChevronLeft, () => control({ action: 'turn', to: 'prev' }), at <= 0)}
      {where}
      {button('Next page', IconChevronRight, () => control({ action: 'turn', to: 'next' }), at >= groups.length - 1)}
      {button('All pages', IconLayoutGrid, () => setPanel('pages'))}
      {button('Zoom out', IconZoomOut, () => control({ action: 'zoom', to: 'out' }), view.zoom <= 1)}
      {button('Zoom in', IconZoomIn, () => control({ action: 'zoom', to: 'in' }), view.zoom >= 4)}
      {button(widthFit ? 'Fit to page' : 'Fit to width', widthFit ? IconArrowsMaximize : IconArrowsHorizontal, () => control({ action: 'fit', to: widthFit ? 'page' : 'width' }))}
      {button('Shortcuts', IconKeyboard, () => setPanel('keys'))}
      {closable && button('Close', IconX, () => control({ action: 'close' }))}
    </nav>}
    <div className="document-reader__progress" aria-hidden="true"><i style={{ inlineSize: `${(100 * pagesShown[pagesShown.length - 1]) / pageCount}%` }} /></div>
    {panel === 'pages' && <PageBrowser manifest={manifest} page={firstShown} onOpen={open} onClose={() => setPanel(null)} />}
    {panel === 'keys' && <div className="document-reader__keys" role="dialog" aria-label="Shortcuts" onClick={() => setPanel(null)}>
      <table>
        <thead><tr><th>Keys</th><th>Number pad</th><th /></tr></thead>
        <tbody>{SHORTCUTS.map(([keys, pad, does]) => <tr key={does}><td>{keys}</td><td>{pad}</td><td>{does}</td></tr>)}</tbody>
      </table>
    </div>}
  </section>;
}

function DocumentReaderShape() {
  return <PlotShape ratio="3 / 4" />;
}
