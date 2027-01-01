import { ArticleShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconChevronLeft, IconChevronRight, IconKeyboard, IconList, IconTextDecrease, IconTextIncrease, IconX } from '@tabler/icons-react';
import { holdOwnControls } from '../../../../../../frontend/src/lib/ui/ownControls.js';
import getLogger from '../../../../../../frontend/src/lib/logging/Logger.js';
import { useReadingActivity } from '../../useReadingActivity.js';
import { isFar } from '../paged/isFar.js';
import { readerKey } from '../paged/readerKey.js';
import { useBoxSize } from '../paged/useBoxSize.js';
import { createWheelTurns } from '../paged/wheelTurns.js';
import BookContents from './BookContents.jsx';
import { createResources, openEpub, resolveHref, sectionOf, sectionPage } from './epubBook.js';
import { flowGeometry, measureSection, pagesOnScreen, readerStyle, TEXT_SIZES } from './flowLayout.js';

const AWAKE_MS = 2500;
const SWIPE_PX = 48;
const TAP_PX = 10;
const PINCH_WHEEL = 40;
const SIZE_KEY = 'reader-text-size';
// What a remote may do here. The text always fits the screen, so there is no `fit`.
const ACTIONS = Object.freeze(['turn', 'goTo', 'zoom', 'pan', 'layout', 'close', 'move']);
const SHORTCUTS = [
  ['→  Space  Page Down', '6', 'Next page'],
  ['←  Shift Space  Page Up', '4', 'Previous page'],
  ['G  Enter', '5  Enter', 'Contents'],
  [']  [', '9  7', 'Next or previous chapter'],
  ['Home  End', '1  3', 'Start or end of the book'],
  ['+  −  0', '+  −  0', 'Larger, smaller, usual text size'],
  ['D', '', 'One column or two'],
  ['?', '.', 'These shortcuts'],
  ['Esc', '/', 'Close'],
];
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const isField = (node) => node instanceof HTMLElement
  && (node.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName));

function savedSize() {
  try {
    const size = Number(window.localStorage.getItem(SIZE_KEY));
    return TEXT_SIZES.includes(size) ? size : 1;
  } catch { return 1; }
}

function useBook(url) {
  const [state, setState] = useState({ book: null, resources: null, failed: null });
  useEffect(() => {
    const request = new AbortController();
    let resources = null;
    setState({ book: null, resources: null, failed: null });
    (async () => {
      try {
        const response = await fetch(url, { signal: request.signal });
        if (!response.ok) throw Object.assign(new Error(`Book answered ${response.status}`), { status: response.status });
        const book = await openEpub(await response.arrayBuffer());
        if (request.signal.aborted) return;
        resources = createResources(book);
        setState({ book, resources, failed: null });
      } catch (error) {
        if (request.signal.aborted) return;
        getLogger().warn('reader.book.failed', { url, error: error?.message });
        setState({ book: null, resources: null, failed: error?.status === 404 ? 'This book’s file is missing from the library.' : 'This book could not be opened.' });
      }
    })();
    return () => { request.abort(); resources?.release(); };
  }, [url]);
  return state;
}

/**
 * An ebook, one screen of text at a time, in one column or two. It takes the same reading commands as DocumentReader
 * (shared/contracts/media/reading.mjs); `zoom` is the size of the text. A page is a fixed length of text (epubBook.js),
 * so one screen may hold two, or a page may last two screens.
 *
 * Each chapter is drawn in a frame that may run nothing. The frame hears no keys or touches: they all land here.
 */
export default function BookReader({ contentId, url, title, cover, page: openPage, savedPage, clear, controlRef, onPlace }) {
  const { book, resources, failed } = useBook(url);
  const [stage, box, stageNode] = useBoxSize();
  const far = isFar(box);
  const [zoom, setZoom] = useState(savedSize);
  const [layout, setLayout] = useState('auto');
  // Where to go: a section, and in it a page, a named place, or an edge.
  const [goal, setGoal] = useState(null);
  const [chapter, setChapter] = useState(null); // { index, html, size }
  const [drawn, setDrawn] = useState(null); // { index, screens, pageScreens, geometry, screenOf }
  const [screen, setScreen] = useState(0);
  const [awake, setAwake] = useState(() => (window.navigator?.maxTouchPoints > 0 ? 'handy' : 'seen'));
  const [panel, setPanel] = useState(null); // 'contents' | 'keys' | null
  const frame = useRef(null);
  const sleep = useRef(null);
  const turned = useRef(false);
  const pointer = useRef(null);
  const now = useRef({});

  useEffect(() => {
    if (!book) return;
    const start = clamp(Math.round([openPage, savedPage, 1].find((p) => Number.isFinite(p) && p > 0)), 1, book.pageCount);
    const index = sectionOf(book, start);
    setGoal({ index, page: start - book.sections[index].firstPage });
  }, [book]); // eslint-disable-line react-hooks/exhaustive-deps

  // The chapter's page is made when it is turned to.
  const wantedIndex = goal?.index ?? null;
  useEffect(() => {
    if (!book || wantedIndex == null) return undefined;
    let current = true;
    setDrawn(null);
    sectionPage(book, resources, wantedIndex).then(
      ({ html, size }) => { if (current) setChapter({ index: wantedIndex, html, size }); },
      (error) => {
        getLogger().warn('reader.chapter.failed', { contentId, index: wantedIndex, error: error?.message });
        if (current) setChapter({ index: wantedIndex, html: '<!doctype html><body><p>This chapter could not be opened.</p></body>', size: null });
      },
    );
    return () => { current = false; };
  }, [book, resources, wantedIndex, contentId]);

  const geometry = useMemo(() => {
    if (!(box.width > 0 && box.height > 0)) return null;
    const { size } = chapter ?? {};
    if (!size) return flowGeometry(box, { zoom, layout, far });
    // A page drawn at a set size (a picture book) is fitted whole.
    return { scale: Math.min(box.width / size.width, box.height / size.height), columns: 1, column: size.width, gap: 0, width: size.width, height: size.height, set: true };
  }, [box, zoom, layout, far, chapter]);

  const screenFor = (target, measured) => {
    if (target.anchor) return measured.screenOf(frame.current?.contentDocument?.getElementById(target.anchor));
    if (target.edge) return target.edge === 'end' ? measured.screens - 1 : 0;
    return measured.pageScreens[clamp(target.page ?? 0, 0, measured.pageScreens.length - 1)];
  };

  const measure = useCallback(async () => {
    const doc = frame.current?.contentDocument;
    if (!doc?.body || !geometry || !chapter || !book) return;
    const { pages } = book.sections[chapter.index];
    const style = doc.getElementById('reader-style');
    if (style) style.textContent = geometry.set ? 'html,body{margin:0!important;overflow:hidden!important}' : readerStyle(geometry);
    await doc.fonts?.ready;
    if (frame.current?.contentDocument !== doc) return;
    const measured = geometry.set
      ? { screens: 1, pageScreens: Array(pages).fill(0), screenOf: () => 0 }
      : measureSection(doc, geometry, pages, book.rtl);
    // Laid out again (the window changed, the text grew): the page being read stays on screen.
    const { drawn: before, screen: at, goal: target } = now.current;
    const kept = before?.index === chapter.index ? { page: pagesOnScreen(before.pageScreens, at).first } : target;
    if (kept.index != null && kept.index !== chapter.index) return;
    setScreen(screenFor(kept, measured));
    setDrawn({ index: chapter.index, geometry, ...measured });
  }, [geometry, chapter, book]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadedFor = useRef(null);
  useEffect(() => { if (chapter && loadedFor.current === chapter) measure(); }, [measure, chapter]);

  now.current = { book, goal, drawn, screen, zoom, layout, clear, panel };

  const wake = useCallback((how = 'seen') => {
    setAwake((was) => (was === 'handy' ? was : how));
    clearTimeout(sleep.current);
    sleep.current = setTimeout(() => setAwake(null), AWAKE_MS);
  }, []);
  useEffect(() => { wake(); return () => clearTimeout(sleep.current); }, [wake]);

  /** Goes to a place in the book. In the chapter on screen it only moves the text. */
  const goTo = useCallback((target) => {
    const { book: open, drawn: shown } = now.current;
    if (!open?.sections[target.index]) return false;
    turned.current = true;
    setGoal(target);
    if (shown?.index === target.index) setScreen(screenFor(target, shown));
    return true;
  }, []);

  const goToPage = useCallback((wanted) => {
    const { book: open } = now.current;
    const target = clamp(Math.round(wanted), 1, open.pageCount);
    const index = sectionOf(open, target);
    return goTo({ index, page: target - open.sections[index].firstPage });
  }, [goTo]);

  const turn = useCallback((step) => {
    const { drawn: shown, screen: at } = now.current;
    if (!shown) return false;
    const next = at + step;
    if (next >= 0 && next < shown.screens) { turned.current = true; setScreen(next); return true; }
    return goTo({ index: shown.index + step, edge: step > 0 ? 'start' : 'end' });
  }, [goTo]);

  const control = useCallback((command) => {
    const { book: open, zoom: size, drawn: shown, clear: close } = now.current;
    if (!command) return false;
    if (command.action === 'close') { close?.(); return true; }
    if (!open || !shown) return false;
    wake();
    setPanel(null);
    switch (command.action) {
      case 'turn': return turn(command.to === 'prev' ? -1 : 1);
      case 'goTo': return Number.isFinite(command.page) ? goToPage(command.page) : false;
      case 'pan': {
        const forward = command.direction === 'down' || command.direction === (open.rtl ? 'left' : 'right');
        return turn(forward ? 1 : -1);
      }
      case 'zoom': {
        const next = command.to === 'reset' ? 1 : TEXT_SIZES[clamp(TEXT_SIZES.indexOf(size) + (command.to === 'in' ? 1 : -1), 0, TEXT_SIZES.length - 1)];
        setZoom(next);
        try { window.localStorage.setItem(SIZE_KEY, String(next)); } catch { /* kept for this book only */ }
        return true;
      }
      case 'layout': setLayout(['single', 'double'].includes(command.to) ? command.to : 'auto'); return true;
      default: return false;
    }
  }, [turn, goToPage, wake]);

  useEffect(() => {
    if (!controlRef) return undefined;
    controlRef.current = control;
    return () => { if (controlRef.current === control) controlRef.current = null; };
  }, [control, controlRef]);

  const section = drawn && book.sections[drawn.index];
  const shownPages = drawn && pagesOnScreen(drawn.pageScreens, screen);
  const ended = Boolean(drawn) && drawn.index === book.sections.length - 1 && screen === drawn.screens - 1;
  const last = section ? section.firstPage + shownPages.last : null;
  // The last screen of the book is its last page, so a book read to the end is finished.
  const first = section ? (ended ? last : section.firstPage + shownPages.first) : null;
  const columns = drawn?.geometry.columns ?? 1;
  const place = useMemo(() => (first == null ? null : {
    page: first, pages: Array.from({ length: last - first + 1 }, (_, i) => first + i), pageCount: book.pageCount, range: null,
    zoom, fit: 'page', layout: columns === 2 ? 'double' : 'single',
  }), [first, last, book, zoom, columns]);
  useEffect(() => { if (place) onPlace?.(place, turned.current); }, [place, onPlace]);

  const contents = book?.contents ?? [];
  // The chapter being read. Two may start on one page, so within a chapter's file the place on screen decides.
  const current = !drawn ? -1 : contents.findLastIndex((entry) => entry.section < drawn.index
    || (entry.section === drawn.index && (!entry.anchor || screenFor(entry, drawn) <= screen)));
  const bookTitle = book?.title || title || 'Book';
  useReadingActivity({
    workId: contentId, page: first ?? undefined, pageCount: book?.pageCount,
    open: place && {
      title: title || bookTitle, cover, to: last, label: contents[current]?.title, next: contents[current + 1]?.title, actions: ACTIONS,
      view: { zoom: place.zoom, fit: place.fit, layout: place.layout },
    },
  });
  now.current.current = current;

  const openEntry = useCallback((entry) => {
    setPanel(null);
    if (entry) goTo({ index: entry.section, ...(entry.anchor ? { anchor: entry.anchor } : { edge: 'start' }) });
  }, [goTo]);

  const closable = typeof clear === 'function';
  useEffect(() => {
    if (!book) return undefined;
    const onKey = (event) => {
      const { panel: open, layout: arranged, drawn: shown, current: at, book: { contents: entries, pageCount, rtl } } = now.current;
      if (event.defaultPrevented || open === 'contents' || event.altKey || event.ctrlKey || event.metaKey || isField(event.target)) return;
      if (event.target instanceof HTMLElement && event.target.closest('button') && (event.key === ' ' || event.key === 'Enter')) return;
      const contentsPanel = () => entries.length > 0 && setPanel('contents');
      const act = {
        ArrowRight: () => turn(rtl ? -1 : 1), ArrowLeft: () => turn(rtl ? 1 : -1), ArrowDown: () => turn(1), ArrowUp: () => turn(-1),
        PageDown: () => turn(1), PageUp: () => turn(-1), ' ': () => turn(event.shiftKey ? -1 : 1),
        Home: () => goToPage(1), End: () => goToPage(pageCount),
        '+': () => control({ action: 'zoom', to: 'in' }), '=': () => control({ action: 'zoom', to: 'in' }),
        '-': () => control({ action: 'zoom', to: 'out' }), 0: () => control({ action: 'zoom', to: 'reset' }),
        d: () => control({ action: 'layout', to: (arranged === 'auto' ? shown?.geometry.columns === 2 : arranged === 'double') ? 'single' : 'double' }),
        ']': () => openEntry(entries[at + 1]), '[': () => openEntry(entries[Math.max(0, at - 1)]),
        g: contentsPanel, t: contentsPanel, Enter: contentsPanel,
        '?': () => setPanel((was) => (was === 'keys' ? null : 'keys')),
        Escape: open === 'keys' ? () => setPanel(null) : closable ? () => control({ action: 'close' }) : null,
      }[readerKey(event)];
      if (!act) return;
      event.preventDefault();
      // Escape does one thing: the screen may not act on it too.
      if (event.key === 'Escape') event.stopImmediatePropagation();
      wake();
      act();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [book, control, turn, goToPage, openEntry, closable, wake]);

  const ownControls = Boolean(book) && closable && !far;
  useEffect(() => (ownControls ? holdOwnControls() : undefined), [ownControls]);

  /** A link in the book under a tap, followed when it leads somewhere in the book. */
  const followLink = (event) => {
    const doc = frame.current?.contentDocument;
    if (!doc || !drawn) return false;
    const at = frame.current.getBoundingClientRect();
    const { scale } = drawn.geometry;
    const href = doc.elementFromPoint((event.clientX - at.left) / scale, (event.clientY - at.top) / scale)?.closest?.('a[href]')?.getAttribute('href');
    const target = href && resolveHref(section.path, href);
    const index = target ? book.sections.findIndex((entry) => entry.path === target.path) : -1;
    return index >= 0 && goTo({ index, ...(target.anchor ? { anchor: target.anchor } : { edge: 'start' }) });
  };
  const onPointerDown = (event) => {
    if (event.pointerType === 'mouse') wake('handy');
    try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch { /* the pointer is already gone */ }
    pointer.current = pointer.current ? { pinched: true } : { x: event.clientX, y: event.clientY };
  };
  const onPointerUp = (event) => {
    const from = pointer.current;
    pointer.current = null;
    if (!from || from.pinched || event.type === 'pointercancel') return;
    const across = event.clientX - from.x;
    const down = event.clientY - from.y;
    if (Math.hypot(across, down) < TAP_PX) { if (!followLink(event)) wake('handy'); return; }
    if (Math.abs(across) >= SWIPE_PX && Math.abs(across) > Math.abs(down)) turn((across < 0) === !book.rtl ? 1 : -1);
  };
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
      const across = Math.abs(event.deltaX) > Math.abs(event.deltaY);
      const step = turns.turn(event, across ? event.deltaX : event.deltaY, event.timeStamp);
      if (step) { wake(); turn(across && now.current.book?.rtl ? -step : step); }
    };
    stageNode.addEventListener('wheel', onWheel, { passive: false });
    return () => stageNode.removeEventListener('wheel', onWheel);
  }, [stageNode, control, turn, wake]);

  if (failed) return <div className="paged-reader paged-reader--placeholder paged-reader--document"><p role="status">{failed}</p></div>;

  const shown = drawn?.geometry ?? geometry;
  const offset = drawn ? (screen * (shown.width + shown.gap) - (drawn.inset ?? 0)) * (book.rtl ? 1 : -1) : 0;
  const body = frame.current?.contentDocument?.body;
  if (drawn && body && !shown.set) body.style.setProperty('transform', `translateX(${offset}px)`, 'important');
  const button = (name, Icon, onClick, disabled = false) => <button type="button" aria-label={name} title={name} onClick={onClick} disabled={disabled}>
    <Icon size={24} stroke={1.75} aria-hidden="true" />
  </button>;
  const count = first == null ? null : <p className="document-reader__count" aria-hidden="true">{first === last ? first : `${first}–${last}`} / {book.pageCount}</p>;
  const className = ['document-reader', 'flow-reader', awake && 'document-reader--awake', awake === 'handy' && 'document-reader--handy', far && 'document-reader--far'].filter(Boolean).join(' ');
  return <section className={className} aria-label={bookTitle}>
    <div ref={stage} className="document-reader__stage" onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      onPointerMove={(event) => { if (event.pointerType === 'mouse') wake('handy'); }}>
      {!drawn && <div className="flow-reader__waiting"><DataSlot componentId="BookReader" regionId="content" name="chapter" outcome="loading"
        placeholder={BookReaderShape} role="status" aria-label="Loading chapter" /></div>}
      {chapter && shown && <div className="flow-reader__page" data-testid="flow-reader-page" data-ready={drawn ? 'true' : undefined}
        style={{ inlineSize: shown.width * shown.scale, blockSize: shown.height * shown.scale }}>
        <iframe ref={frame} title={contents[current]?.title ?? bookTitle} sandbox="allow-same-origin" srcDoc={chapter.html} tabIndex={-1}
          style={{ inlineSize: shown.width, blockSize: shown.height, transform: `scale(${shown.scale})` }}
          onLoad={() => { loadedFor.current = chapter; measure(); }} />
      </div>}
    </div>
    <footer className="flow-reader__foot">
      <p>{contents[current]?.title ?? bookTitle}</p>
      {count}
    </footer>
    {first != null && <output className="document-reader__said" role="status" aria-live="polite">Page {first} of {book.pageCount}</output>}
    {!far && <nav className="document-reader__controls" aria-label="Book controls" onPointerMove={() => wake('handy')}>
      {button('Previous page', IconChevronLeft, () => turn(-1), !drawn || (drawn.index === 0 && screen === 0))}
      {count}
      {button('Next page', IconChevronRight, () => turn(1), !drawn || ended)}
      {contents.length > 0 && button('Contents', IconList, () => setPanel('contents'))}
      {button('Smaller text', IconTextDecrease, () => control({ action: 'zoom', to: 'out' }), zoom === TEXT_SIZES[0])}
      {button('Larger text', IconTextIncrease, () => control({ action: 'zoom', to: 'in' }), zoom === TEXT_SIZES.at(-1))}
      {button('Shortcuts', IconKeyboard, () => setPanel('keys'))}
      {closable && button('Close', IconX, () => control({ action: 'close' }))}
    </nav>}
    {last != null && <div className="document-reader__progress" aria-hidden="true"><i style={{ inlineSize: `${(100 * last) / book.pageCount}%` }} /></div>}
    {panel === 'contents' && <BookContents title={bookTitle} contents={contents} current={current} onOpen={openEntry} onClose={() => setPanel(null)} />}
    {panel === 'keys' && <div className="document-reader__keys" role="dialog" aria-label="Shortcuts" onClick={() => setPanel(null)}>
      <table>
        <thead><tr><th>Keys</th><th>Number pad</th><th /></tr></thead>
        <tbody>{SHORTCUTS.map(([keys, pad, does]) => <tr key={does}><td>{keys}</td><td>{pad}</td><td>{does}</td></tr>)}</tbody>
      </table>
    </div>}
  </section>;
}

function BookReaderShape() {
  return <ArticleShape count={12} />;
}
