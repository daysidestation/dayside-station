// The remote for something that is looked at instead of played: a magazine, a book of scanned pages, a photo.
//
// It shows the page that is on the screen, whole, with a frame around the part the screen shows. The frame is dragged
// to move around; a press goes closer at that spot; the pages below jump to any page. The screen follows
// (useScreenPlace.js). Commands: shared/contracts/media/reading.mjs, `goTo` and `view`.
import React, { useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { IconArrowAutofitWidth, IconArrowsMaximize, IconChevronLeft, IconChevronRight, IconPlayerPauseFilled, IconPlayerPlayFilled, IconX, IconZoomIn, IconZoomOut } from '@tabler/icons-react';
import { Text, Title } from '@mantine/core';
import { Button } from '@/lib/ui/Button.jsx';
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { useRetryRegion } from '@/lib/ui/useRetryRegion.js';
import { Skeleton, SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { useHotkey } from '@/lib/hooks/useHotkey.js';
import { aspectOf, columnsFor, groupOf, groupPages } from '../../../../../__capabilities/playback/browser/page-layout.mjs';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { screenIdFor } from '../house/houseApi.js';
import { useOpenDocument } from '../fleet/useOpenDocument.js';
import { readingRefusal } from '../peek/intentControls.js';
import { PlainButton } from '../shared/PlainButton.jsx';
import { useSessionController } from '../controller/useSessionController.js';
import { MAX_ZOOM, SCREEN_SHAPE, WHOLE, seenPart, stepView, viewOf, widthView } from './pageFrame.js';
import { Control, PageStage, StageFrame } from './PageStage.jsx';
import { useScreenPages } from './useScreenPages.js';
import { Refused, useReadAfterSignIn } from '../shared/ReadSlot.jsx';
import { refusalOf } from '../shared/refusal.js';
import { useScreenPlace } from './useScreenPlace.js';
import './PageRemote.scss';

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
  return <StageFrame title={title} said={said} where={children} onKeyDown={hotkeys ? undefined : key} data-photo={photo || undefined}
    place={where} line={article}
    stage={<PageStage pages={rtl ? [...open].reverse() : open} shape={shape} view={place} onView={see} onTurn={side} disabled={disabled}
      onSize={(index, width, height) => setSizes((was) => (Math.abs(aspectOf({ width, height }) - aspectOf(pages[index - 1])) < 0.01 ? was : { ...was, [index]: { width, height } }))} />}
    toolsLabel="View"
    tools={<>
      <Control label="Zoom in" icon={IconZoomIn} disabled={disabled || place.zoom >= MAX_ZOOM} onClick={() => see(stepView(shape, place, 1))} />
      <Control label="Zoom out" icon={IconZoomOut} disabled={disabled || place.zoom === 1} onClick={() => see(stepView(shape, place, -1))} />
      <Control label="Fit to width" icon={IconArrowAutofitWidth} aria-pressed={asWide} disabled={disabled || filled === WHOLE} onClick={() => see(filled)} />
      <Control label={photo ? 'Whole photo' : 'Whole page'} icon={IconArrowsMaximize} aria-pressed={place.zoom === 1} disabled={disabled} onClick={() => see(WHOLE)} />
      <Control label={`Close on ${name}`} icon={IconX} disabled={disabled} onClick={close} />
    </>}
    foot={turns && <>
      <Control label={rtl ? 'Next page' : photo ? 'Photo before' : 'Previous page'} icon={IconChevronLeft} disabled={disabled || !can[rtl ? 'next' : 'prev']} onClick={() => side('left')} />
      {rail && <Rail groups={groups} pages={pages} rtl={rtl} open={at} onOpen={go} disabled={disabled} />}
      {others && transport?.pause && <Control label={showing ? 'Pause the slideshow' : 'Go on with the slideshow'} icon={showing ? IconPlayerPauseFilled : IconPlayerPlayFilled} disabled={disabled} onClick={pace} />}
      <Control label={rtl ? 'Previous page' : photo ? 'Next photo' : 'Next page'} icon={IconChevronRight} disabled={disabled || !can[rtl ? 'prev' : 'next']} onClick={() => side('right')} />
    </>} />;
}

/** The frame before the pages are known: their place and their tools. */
export function PagesShape() {
  return (
    <div className="page-remote" aria-hidden="true">
      <div className="page-remote__head"><div className="page-remote__name">
        <Title order={2} component="div" size="h4"><SkeletonText width="9em" /></Title>
        <Text component="div" size="sm"><SkeletonText width="5em" /></Text>
      </div></div>
      <div className="page-remote__body"><Skeleton height="100%" /></div>
      <div className="page-remote__foot"><div className="page-remote__rail"><Skeleton height="3.5rem" width="100%" /></div></div>
    </div>
  );
}

/**
 * @param {Object} props
 * @param {string} props.deviceId
 * @param {string} props.name - the screen's name
 * @param {string} props.title
 * @param {boolean} [props.stale] - the screen has not answered for a while
 * @param {boolean} [props.hotkeys] - its keys work wherever the focus is, and not only inside it
 * @param {React.ReactNode} [props.children] - shown beside the title: the screen, and the way to another
 * @param {React.ReactNode} props.otherwise - the remote for something whose pages cannot be shown here
 */
export default function PageRemote({ deviceId, name, title, stale, hotkeys, children, otherwise }) {
  const { controller, snapshot, transport } = useSessionController({ deviceId });
  const item = snapshot?.currentItem ?? null;
  const [attempt, again] = useReducer((n) => n + 1, 0);
  const { pages: found, error } = useScreenPages(item?.contentId ?? '', item?.format, attempt);
  const { regionProps, retry } = useRetryRegion(again, found === undefined);
  const refusal = refusalOf(error);
  useReadAfterSignIn(refusal, again);
  // The words a screen takes, where it says them. One that takes no exact view has the buttons.
  const words = useContext(FleetContext)?.registry?.byId?.get?.(screenIdFor(deviceId))?.capabilities?.reading ?? null;
  const able = Boolean(controller?.reading?.view) && (!words || (words.includes('view') && words.includes('goTo')));
  if (!item || found === false || !able) return otherwise;
  // Pages that could not be read leave the ordinary remote, which works without them.
  if (!found) return <>
    <div {...regionProps} className="page-remote-wait">
      {found === undefined ? <DataSlot componentId="PageRemote" regionId="Pages" name="the pages" outcome="loading" placeholder={PagesShape} data-testid="pages-loading" />
        : <div className="ds-slot__stale" role="alert">{refusal ? <Refused refusal={refusal} name="the pages" />
          : <><span>Couldn’t load the pages</span><Button density="compact" variant="secondary" onClick={retry}>Retry</Button></>}</div>}
    </div>
    {found === null && otherwise}
  </>;
  return <OpenPages key={`${deviceId} ${item.contentId}`} deviceId={deviceId} name={name} title={title || item.title} item={item} found={found} snapshot={snapshot} commands={controller.reading} transport={transport} hotkeys={hotkeys} disabled={Boolean(stale)}>{children}</OpenPages>;
}
