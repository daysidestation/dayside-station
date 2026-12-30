// The remote for something that is looked at instead of played: a magazine, a book of scanned pages, a photo.
//
// It shows the page that is on the screen, whole, with a frame around the part the screen shows. The frame is dragged
// to move around; a press goes closer at that spot; the pages below jump to any page. The screen follows
// (useScreenPlace.js). Commands: shared/contracts/media/reading.mjs, `goTo` and `view`.
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActionIcon, Text, Title, Tooltip } from '@mantine/core';
import { IconArrowAutofitWidth, IconArrowsMaximize, IconChevronLeft, IconChevronRight, IconPlayerPauseFilled, IconPlayerPlayFilled, IconX, IconZoomIn, IconZoomOut } from '@tabler/icons-react';
import { useHotkey } from '@/lib/hooks/useHotkey.js';
import { aspectOf, columnsFor, groupOf, groupPages } from '../../../../../__capabilities/playback/browser/page-layout.mjs';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { screenIdFor } from '../house/houseApi.js';
import { useOpenDocument } from '../fleet/useOpenDocument.js';
import { readingRefusal } from '../peek/intentControls.js';
import { PlainButton } from '../shared/PlainButton.jsx';
import { useSessionController } from '../controller/useSessionController.js';
import { MAX_ZOOM, PRESS_ZOOM, SCREEN_SHAPE, WHOLE, seenPart, stepView, viewOf, widthView, zoomAt } from './pageFrame.js';
import { useScreenPages } from './useScreenPages.js';
import { useScreenPlace } from './useScreenPlace.js';
import './PageRemote.scss';

const DRAG_PX = 5;
const SWIPE_PX = 40;
const share = (part) => `${part * 100}%`;

function Control({ label, icon: Icon, ...props }) {
  return <Tooltip label={label} openDelay={500} withArrow><ActionIcon variant="subtle" size={40} aria-label={label} {...props}><Icon size={22} stroke={1.75} aria-hidden /></ActionIcon></Tooltip>;
}

/** The open pages and the frame. Every gesture ends in `onView` or `onTurn`. */
function Stage({ pages, shape, view, onView, onTurn, onSize, disabled }) {
  const node = useRef(null);
  const fingers = useRef(new Map());
  const start = useRef(null);
  const [broken, setBroken] = useState(false);
  const part = seenPart(shape, view);
  const latest = useRef({}); latest.current = { view, shape, onView, disabled };
  useEffect(() => setBroken(false), [pages[0]?.index]);

  const spot = (event) => {
    const box = node.current.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  };
  const spread = () => { const [a, b] = [...fingers.current.values()]; return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); };

  const down = (event) => {
    if (disabled || event.button > 0) return;
    node.current.setPointerCapture?.(event.pointerId);
    fingers.current.set(event.pointerId, event);
    start.current = { clientX: event.clientX, clientY: event.clientY, at: spot(event), view, moved: fingers.current.size > 1,
      ...(fingers.current.size === 2 && { apart: spread() }) };
  };
  const drag = (event) => {
    const from = start.current;
    if (!from || !fingers.current.has(event.pointerId)) return;
    fingers.current.set(event.pointerId, event);
    if (from.apart) { if (fingers.current.size === 2) onView(viewOf(shape, { ...from.view, zoom: from.view.zoom * spread() / from.apart })); return; }
    if (!from.moved && Math.hypot(event.clientX - from.clientX, event.clientY - from.clientY) < DRAG_PX) return;
    from.moved = true;
    if (from.view.zoom === 1) return;
    const { x, y } = spot(event);
    onView(viewOf(shape, { zoom: from.view.zoom, x: from.view.x + x - from.at.x, y: from.view.y + y - from.at.y }));
  };
  const up = (event) => {
    const from = start.current;
    if (!fingers.current.delete(event.pointerId) || !from) return;
    if (fingers.current.size) return;
    start.current = null;
    if (event.type === 'pointercancel' || from.apart) return;
    const across = event.clientX - from.clientX;
    if (from.moved) { if (from.view.zoom === 1 && Math.abs(across) > SWIPE_PX && Math.abs(across) > Math.abs(event.clientY - from.clientY)) onTurn(across < 0 ? 'right' : 'left'); return; }
    // A press goes closer there. Closer already, it moves there; on what is shown now, it goes back to the whole page.
    const { x, y } = from.at;
    const inside = x >= part.left && x <= part.left + part.width && y >= part.top && y <= part.top + part.height;
    onView(from.view.zoom > 1 && inside ? WHOLE : viewOf(shape, { zoom: from.view.zoom > 1 ? from.view.zoom : PRESS_ZOOM, x, y }));
  };

  // The wheel zooms at the pointer; a pinch on a trackpad arrives as a wheel with Ctrl. React's own handler could not
  // keep the page from scrolling or zooming with it.
  useEffect(() => {
    const element = node.current;
    const wheel = (event) => {
      const { view: now, shape: of, onView: go, disabled: off } = latest.current;
      // Whole already, there is nothing further out: what is around this may scroll.
      if (off || !event.deltaY || (now.zoom === 1 && event.deltaY > 0 && !event.ctrlKey)) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const turned = event.deltaY * (event.deltaMode === 1 ? 33 : 1);
      go(zoomAt(of, now, Math.exp(-turned / (event.ctrlKey ? 100 : 300)), { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }));
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, []);

  return <div className="page-remote__stage" style={{ '--shape': shape }}>
    <div ref={node} className="page-remote__pages" data-near={view.zoom > 1 || undefined}
      onPointerDown={down} onPointerMove={drag} onPointerUp={up} onPointerCancel={up}>
      {broken ? <Text size="sm" c="dimmed" role="status">This page has no picture</Text>
        : pages.map((page) => <img key={page.index} src={page.picture} alt="" draggable={false} style={{ aspectRatio: aspectOf(page) }}
          onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => onSize(page.index, naturalWidth, naturalHeight)} onError={() => setBroken(true)} />)}
      {view.zoom > 1 && <span className="page-remote__frame" data-testid="page-frame"
        style={{ left: share(part.left), top: share(part.top), width: share(part.width), height: share(part.height) }} />}
    </div>
  </div>;
}

/** Every page, small, the open ones marked and in sight. */
function Rail({ groups, pages, rtl, open, onOpen, disabled }) {
  const row = useRef(null);
  useEffect(() => {
    const strip = row.current, at = strip?.querySelector('[aria-current]');
    // Only the strip moves, never the page around it.
    if (at) strip.scrollLeft = at.offsetLeft - (strip.clientWidth - at.offsetWidth) / 2;
  }, [open]);
  return <div ref={row} className="page-remote__rail" role="group" aria-label="All pages" dir={rtl ? 'rtl' : undefined}>
    {groups.map((group, index) => <PlainButton key={group[0]} disabled={disabled} aria-current={index === open ? 'page' : undefined}
      aria-label={group.length > 1 ? `Pages ${group.join(' and ')}` : `Page ${group[0]}`} onClick={() => onOpen(index)}>
      {group.map((number) => <img key={number} src={pages[number - 1].small} alt="" loading="lazy" draggable={false} style={{ aspectRatio: aspectOf(pages[number - 1]) }} />)}
    </PlainButton>)}
  </div>;
}

function OpenPages({ deviceId, name, title, item, found, snapshot, commands, transport, disabled, hotkeys, children }) {
  const { photo, rtl, contents } = found;
  const document = useOpenDocument(deviceId);
  const known = document?.contentId === item.contentId ? document : null;
  const [sizes, setSizes] = useState({});
  const pages = useMemo(() => found.pages.map((page) => (sizes[page.index] ? { ...page, ...sizes[page.index] } : page)), [found, sizes]);
  const [failure, setFailure] = useState(null);
  const queue = snapshot?.queue;
  const reported = photo ? { page: 1 }
    : known ? { page: known.pages.first, zoom: known.zoom, x: known.x, y: known.y }
      : { page: queue?.items?.[queue.currentIndex]?.page ?? 1 };
  const refused = (error) => setFailure(error && readingRefusal(error.code, name, `${name} did not follow. Press again.`));
  const { place, move } = useScreenPlace({ deviceId, contentId: item.contentId, reported, commands, onFailure: refused });
  const columns = known ? (known.layout === 'double' ? 2 : 1) : columnsFor({ width: SCREEN_SHAPE, height: 1 });
  const groups = useMemo(() => groupPages(pages, columns), [pages, columns]);
  const at = Math.max(0, groupOf(groups, place.page));
  const open = groups[at].map((number) => pages[number - 1]);
  const shape = open.reduce((sum, page) => sum + aspectOf(page), 0);

  // Several photos in a row are turned on the screen: which come next is its queue's to say.
  const others = photo && queue?.items?.length > 1;
  const can = { prev: photo ? others && queue.currentIndex > 0 : at > 0, next: photo ? others && queue.currentIndex < queue.items.length - 1 : at < groups.length - 1 };
  // Every page opens whole.
  const go = (index) => groups[index] && move({ page: groups[index][0], ...WHOLE });
  const turn = (to) => {
    if (disabled || !can[to]) return;
    if (!photo) return go(at + (to === 'next' ? 1 : -1));
    setFailure(null);
    Promise.resolve(commands.turn(to)).catch(refused);
  };
  const showing = snapshot?.state === 'playing';
  const pace = () => { setFailure(null); Promise.resolve(showing ? transport.pause() : transport.play()).catch(refused); };
  const side = (way) => turn((way === 'right') !== Boolean(rtl) ? 'next' : 'prev');
  const see = (view) => move(view);
  const close = () => { setFailure(null); Promise.resolve(commands.close()).catch(refused); };
  const filled = widthView(shape);
  const asWide = filled !== WHOLE && Math.abs(place.zoom - filled.zoom) < 0.02;
  const nudge = (x, y) => { const part = seenPart(shape, place); see(viewOf(shape, { zoom: place.zoom, x: place.x + x * part.width / 3, y: place.y + y * part.height / 3 })); };

  const key = (event) => {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return false;
    const near = place.zoom > 1;
    const act = {
      ArrowRight: () => (near ? nudge(1, 0) : side('right')), ArrowLeft: () => (near ? nudge(-1, 0) : side('left')),
      ...(near && { ArrowDown: () => nudge(0, 1), ArrowUp: () => nudge(0, -1) }),
      // Where this is one part of a page, these two scroll that page.
      ...(!hotkeys && { PageDown: () => turn('next'), PageUp: () => turn('prev') }),
      '+': () => see(stepView(shape, place, 1)), '=': () => see(stepView(shape, place, 1)), '-': () => see(stepView(shape, place, -1)), 0: () => see(WHOLE),
    }[event.key];
    if (!act) return false;
    event.preventDefault();
    act();
    return true;
  };
  useHotkey(() => hotkeys === true, key, { allowRepeat: true });

  const [first] = groups[at], last = groups[at].at(-1);
  const article = contents.filter((entry) => entry.page <= last).at(-1)?.title;
  const where = photo ? (others ? `${queue.currentIndex + 1} of ${queue.items.length}` : null) : `${first === last ? first : `${first}–${last}`} of ${pages.length}`;
  const said = disabled ? `${name} has not answered for a while` : failure;
  const rail = pages.length > 1;
  // Two arrows for one page that is all there is would say that there is more.
  const turns = rail || others;
  return <div className="page-remote" data-rail={rail || undefined} data-wide={shape > 1 || undefined} onKeyDown={hotkeys ? undefined : key}>
    <Stage pages={rtl ? [...open].reverse() : open} shape={shape} view={place} onView={see} onTurn={side} disabled={disabled}
      onSize={(index, width, height) => setSizes((was) => (Math.abs(aspectOf({ width, height }) - aspectOf(pages[index - 1])) < 0.01 ? was : { ...was, [index]: { width, height } }))} />
    <div className="page-remote__side">
      <div className="page-remote__name">
        <Title order={2} size="h4" lineClamp={2}>{title}</Title>
        {(said || article) && <Text size="sm" c={said ? undefined : 'dimmed'} lineClamp={said ? 2 : 1} role={said ? 'status' : undefined}>{said || article}</Text>}
      </div>
      {children && <div className="page-remote__where">{children}</div>}
      {turns && <div className="page-remote__turns">
        <Control label={rtl ? 'Next page' : photo ? 'Photo before' : 'Previous page'} icon={IconChevronLeft} disabled={disabled || !can[rtl ? 'next' : 'prev']} onClick={() => side('left')} />
        <Text size="sm" className="page-remote__place" role="status">{where}</Text>
        {others && transport?.pause && <Control label={showing ? 'Pause the slideshow' : 'Go on with the slideshow'} icon={showing ? IconPlayerPauseFilled : IconPlayerPlayFilled} disabled={disabled} onClick={pace} />}
        <Control label={rtl ? 'Previous page' : photo ? 'Next photo' : 'Next page'} icon={IconChevronRight} disabled={disabled || !can[rtl ? 'prev' : 'next']} onClick={() => side('right')} />
      </div>}
      <div className="page-remote__zoom" role="group" aria-label="View">
        <Control label="Zoom out" icon={IconZoomOut} disabled={disabled || place.zoom === 1} onClick={() => see(stepView(shape, place, -1))} />
        <Control label="Zoom in" icon={IconZoomIn} disabled={disabled || place.zoom >= MAX_ZOOM} onClick={() => see(stepView(shape, place, 1))} />
        <Control label="Fit to width" icon={IconArrowAutofitWidth} aria-pressed={asWide} disabled={disabled || filled === WHOLE} onClick={() => see(filled)} />
        <Control label={photo ? 'Whole photo' : 'Whole page'} icon={IconArrowsMaximize} aria-pressed={place.zoom === 1} disabled={disabled} onClick={() => see(WHOLE)} />
        <Control label={`Close on ${name}`} icon={IconX} disabled={disabled} onClick={close} />
      </div>
    </div>
    {rail && <Rail groups={groups} pages={pages} rtl={rtl} open={at} onOpen={go} disabled={disabled} />}
  </div>;
}

/**
 * @param {Object} props
 * @param {string} props.deviceId
 * @param {string} props.name - the screen's name
 * @param {string} props.title
 * @param {boolean} [props.stale] - the screen has not answered for a while
 * @param {boolean} [props.hotkeys] - its keys work wherever the focus is, and not only inside it
 * @param {React.ReactNode} [props.children] - shown under the title: the screen, and the way to another
 * @param {React.ReactNode} props.otherwise - the remote for something whose pages cannot be shown here
 */
export default function PageRemote({ deviceId, name, title, stale, hotkeys, children, otherwise }) {
  const { controller, snapshot, transport } = useSessionController({ deviceId });
  const item = snapshot?.currentItem ?? null;
  const found = useScreenPages(item?.contentId ?? '', item?.format);
  // The words a screen takes, where it says them. One that takes no exact view has the buttons.
  const words = useContext(FleetContext)?.registry?.byId?.get?.(screenIdFor(deviceId))?.capabilities?.reading ?? null;
  const able = Boolean(controller?.reading?.view) && (!words || (words.includes('view') && words.includes('goTo')));
  if (!item || found === null || !able) return otherwise;
  if (!found) return <div className="page-remote page-remote--empty" role="status" aria-label="Loading the pages" />;
  return <OpenPages key={`${deviceId} ${item.contentId}`} deviceId={deviceId} name={name} title={title || item.title} item={item} found={found} snapshot={snapshot} commands={controller.reading} transport={transport} hotkeys={hotkeys} disabled={Boolean(stale)}>{children}</OpenPages>;
}
