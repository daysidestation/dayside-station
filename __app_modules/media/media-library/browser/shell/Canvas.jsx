// frontend/src/modules/Media/shell/Canvas.jsx
import React, { useLayoutEffect, useRef } from 'react';
import { useNav } from "./NavProvider.jsx";
import { TodayView } from "../today/TodayView.jsx";
import { SECTION_PAGE } from "../lib/routes.js";
import { HistoryView } from "../browse/HistoryView.jsx";
import { BrowseView } from "../browse/BrowseView.jsx";
import { CatalogView } from "../catalog/CatalogView.jsx";
import { FavouritesView } from "../catalog/FavouritesView.jsx";
import { DetailView } from "../browse/DetailView.jsx";
import { DisplaysView } from "../browse/DisplaysView.jsx";
import { DisplayView } from "../browse/DisplayView.jsx";
import { ArrangeView } from "../browse/ArrangeView.jsx";
import { ARRANGE, arrangePlace } from "../browse/arrangeAddress.js";
import { ReadView } from "../browse/ReadView.jsx";
import { PictureView } from "../browse/PictureView.jsx";
import { NowPlayingView } from "./NowPlayingView.jsx";
import { FleetView } from "./FleetView.jsx";
import { PeekPanel } from "./PeekPanel.jsx";
import { NotFoundView } from "./NotFoundView.jsx";
import { ScreenAdminView } from "../house/ScreenAdminView.jsx";
import { RoutineHistoryView } from "../house/RoutineHistoryView.jsx";
import { PhoneKeepsView } from "../house/PhoneKeepsView.jsx";

// A section's name in its address, and its own.
const SECTION_AT = Object.fromEntries(Object.entries(SECTION_PAGE).map(([id, { params }]) => [params.section, id]));

/** The Catalog itself, and not a page in it. */
const isCatalogTop = ({ shelf, path }) => !shelf && !path?.replaceAll('/', '');

function renderView(view, params, destinationControlRef) {
  switch (view) {
    case 'today': return <TodayView />;
    case 'history': return <HistoryView />;
    case 'today-section': return <TodayView key={params.section} section={SECTION_AT[params.section] ?? null} />;
    case 'favourites': return <FavouritesView />;
    case 'displays': return <DisplaysView tab={params.tab ?? null} />;
    case 'display': return <DisplayView key={params.display} display={params.display} />;
    case ARRANGE: return <ArrangeView {...arrangePlace(params)} />;
    case 'catalog': return isCatalogTop(params) ? <CatalogView focusedId={params.focusedId ?? null} /> : <BrowseView path={params.path ?? ''} shelf={params.shelf ?? null} panel={params.panel ?? null} label={params.label} containerItem={params.containerItem ?? null}
      breadcrumbs={params.breadcrumbs ?? []} scrollTop={params.scrollTop ?? 0} focusedId={params.focusedId ?? null} focusedAt={params.focusedAt ?? null}
      loadedCount={params.loadedCount ?? 0} />;
    case 'item': return <DetailView key={params.contentId} contentId={params.contentId} focusPlay={params.focusPlay === true} />;
    case 'read': return <ReadView key={params.contentId} contentId={params.contentId} />;
    case 'picture': return <PictureView key={params.contentId} contentId={params.contentId} label={params.label ?? null} thumbnail={params.thumbnail ?? null} />;
    case 'now-playing': return <NowPlayingView destinationControlRef={destinationControlRef} />;
    case 'devices': return <FleetView />;
    case 'device': return <PeekPanel deviceId={params.deviceId} />;
    case 'house-devices': return <ScreenAdminView />;
    case 'started-by-itself': return <RoutineHistoryView />;
    case 'kept': return <PhoneKeepsView key={params.deviceId} deviceId={params.deviceId} />;
    default: return <NotFoundView />;
  }
}

// How long a page reached by Back may still be loading toward the height it was left at.
const RESTORE_MS = 3000;

/** Puts the scroller where the page was left, waiting for the page to be tall enough. Any touch of the page ends it. */
function restoreScroll(host, top) {
  host.scrollTop = top;
  if (host.scrollTop >= top || typeof ResizeObserver === 'undefined') return undefined;
  const ends = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
  let timer = 0;
  const stop = () => {
    clearTimeout(timer);
    observer.disconnect();
    ends.forEach((name) => window.removeEventListener(name, stop, true));
  };
  const observer = new ResizeObserver(() => {
    host.scrollTop = top;
    if (host.scrollTop >= top) stop();
  });
  if (host.firstElementChild) observer.observe(host.firstElementChild);
  timer = setTimeout(stop, RESTORE_MS);
  ends.forEach((name) => window.addEventListener(name, stop, true));
  return stop;
}

/** One scroller holds every page: a fresh page starts at its top, and Back puts a page where it was left. */
function usePageScroll({ view, params, depth, arrival }) {
  const hostRef = useRef(null);
  const leftAt = useRef(new Map()); // by depth on the trail
  const seen = useRef(arrival);
  useLayoutEffect(() => {
    if (seen.current === arrival) return undefined; // the first page: a reload restores itself
    seen.current = arrival;
    const host = hostRef.current;
    if (arrival.how === 'fresh') {
      leftAt.current.set(depth, 0);
      host.scrollTop = 0;
      return undefined;
    }
    // A page in the Catalog keeps its place in its own history entry.
    if (arrival.how !== 'back' || (view === 'catalog' && !isCatalogTop(params))) return undefined;
    return restoreScroll(host, leftAt.current.get(depth) ?? 0);
  }, [arrival, depth, view, params]);
  return { ref: hostRef, onScroll: (event) => leftAt.current.set(depth, event.currentTarget.scrollTop) };
}

export function Canvas({ destinationControlRef }) {
  const { view, params, depth, arrival } = useNav();
  const scroll = usePageScroll({ view, params, depth, arrival });
  return (
    <main data-testid="media-canvas" className="media-canvas" {...scroll}>
      {renderView(view, params, destinationControlRef)}
    </main>
  );
}

export default Canvas;
