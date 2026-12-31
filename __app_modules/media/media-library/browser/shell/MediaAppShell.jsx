// frontend/src/modules/Media/shell/MediaAppShell.jsx
// The shell: persistent dock (top), primary nav (rail on tablet+/tabs on
// mobile), and a canvas showing exactly one view. Playback chrome (mini
// player, dispatch tray) docks between canvas and tab bar on mobile.
import { PlaybackFrame } from '@/lib/ui/AppFrame.jsx';
import { useHotkey } from '@/lib/hooks/useHotkey.js';
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NavProvider, useNav } from "./NavProvider.jsx";
import { DismissStackProvider } from "@/lib/ui/dismiss/DismissStackProvider.jsx";
import { Dock } from "./Dock.jsx";
import { NavRail, TabBar } from "./PrimaryNav.jsx";
import { Canvas } from "./Canvas.jsx";
import { PageName } from "./PageName.jsx";
import { MiniPlayer } from "./MiniPlayer.jsx";
import { ScreenHandle } from "./ScreenHandle.jsx";
import { DispatchProgressTray } from "../cast/DispatchProgressTray.jsx";
import { SearchMode } from "../search/SearchMode.jsx";
import { ReconnectingNote } from "./ReconnectingNote.jsx";
import { LocalPlaybackOutcomes } from "./LocalPlaybackOutcomes.jsx";
import { RemoteScreenProblems } from "./RemoteScreenProblems.jsx";
import { LocalStopFeedbackProvider, useLocalStopFeedbackCount } from "./LocalStopFeedbackContext.jsx";
import { DisplaysProvider } from "../browse/DisplaysProvider.jsx";
import { AimNotice } from '../cast/AimNotice.jsx';
import { PutOnDisplayHost, PutOnDisplayProvider } from '../browse/PutOnDisplay.jsx';
import { TitleMenuProvider } from '../household/TitleMenu.jsx';
import { SearchLauncherContext } from "./SearchLauncherContext.js";
import { PickForContext, makePick } from "../search/pickFor.js";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { useOpenRemoteOnSend } from '../cast/pagesSent.js';
import { SearchContext } from "../search/SearchProvider.jsx";
import { PlaybackQualityHost } from "../quality/PlaybackQualityProvider.jsx";
import mediaLog from "../logging/mediaLog.js";
import { useReturnFromSearchDetail } from "../search/useReturnFromSearchDetail.js";
import { useSpaceToggle } from "./useSpaceToggle.js";
import "./MediaShell.scss";

function ShellInner({ baseDismissRef }) {
  const searchInputRef = React.useRef(null);
  // A phone's one way into search: the bottom bar's Search button.
  const searchButtonRef = React.useRef(null);
  const destinationControlRef = useRef(null);
  const restoreSearchFocus = useCallback(() => {
    const target = searchInputRef.current?.getClientRects().length ? searchInputRef.current : searchButtonRef.current;
    target?.focus({ preventScroll: true });
  }, []);
  const { push, pop, depth, view, params } = useNav();
  const search = useContext(SearchContext);
  const setScopeKey = search?.setScopeKey ?? null;
  const [searchOpen, setSearchOpen] = useState(false);
  // Add to this queue: the one search, for one addition to one screen.
  const [searchAddTo, setSearchAddTo] = useState(null);
  // Search for one device, for one pick (search/pickFor.js).
  const [pickFor, setPickFor] = useState(null);
  const fleet = useContext(FleetContext);
  const { devices, registry, identity } = fleet ?? {};
  // `clear` ends its own pick only: an answer to an old send can come after a newer search was opened.
  const pick = useMemo(() => {
    const made = makePick(pickFor, { devices, screens: registry?.byId, localId: identity?.deviceId });
    return made && { ...made, clear: () => setPickFor((now) => (now === pickFor ? null : now)) };
  }, [pickFor, devices, registry?.byId, identity?.deviceId]);
  // True while the sheet is open because the person came back from an info
  // view it opened: the same search session, so its narrowing stays.
  const [searchReturned, setSearchReturned] = useState(false);
  const searchLauncher = React.useMemo(() => ({
    searchOpen,
    // The phone tab bar's Search: the one search, at the thumb (RELY.12a).
    openSearch: () => { setPickFor(null); setSearchAddTo(null); setSearchReturned(false); setSearchOpen(true); },
    // A start-page Find area: the one search, already narrowed to that scope.
    // The header's box when it is on screen, else the sheet (keeping the scope).
    openSearchIn: (scopeKey) => {
      // For the words typed next: it holds through clearing any words still in the box.
      if (typeof scopeKey === 'string' && scopeKey) setScopeKey?.(scopeKey, { forNextWords: true });
      setPickFor(null);
      const input = searchInputRef.current;
      if (input?.getClientRects().length) { input.focus(); return; }
      setSearchAddTo(null);
      setSearchReturned(true);
      setSearchOpen(true);
    },
    // A magnifier on Devices: the one search, for one pick on that device.
    openSearchFor: ({ deviceId, name = null, returnFocusRef = null }) => {
      if (typeof deviceId !== 'string' || !deviceId) return;
      mediaLog.pickForOpened({ deviceId });
      setPickFor({ deviceId, ...(name ? { name } : {}), returnFocusRef });
      const input = searchInputRef.current;
      if (input?.getClientRects().length) { input.focus(); return; }
      setSearchAddTo(null);
      setSearchReturned(false);
      setSearchOpen(true);
    },
    openAddToQueue: ({ deviceId, name = null }) => {
      if (typeof deviceId !== 'string' || !deviceId) return;
      mediaLog.addToQueueOpened({ deviceId });
      setPickFor(null);
      setSearchAddTo({ deviceId, name });
      setSearchReturned(false);
      setSearchOpen(true);
    },
  }), [searchOpen, setScopeKey]);
  // Back from an info view the phone search opened: the search comes back
  // with the same words (SearchMode restores them). On a wider screen the
  // dock's box refocuses instead (MediaContentSearch).
  useReturnFromSearchDetail(useCallback(({ contentId }) => {
    if (searchOpen || searchInputRef.current?.getClientRects().length) return;
    if (!searchButtonRef.current?.getClientRects().length) return;
    setSearchAddTo(null);
    setSearchReturned(true);
    setSearchOpen(true);
    mediaLog.searchReturned({ contentId, surface: 'sheet' });
  }, [searchOpen]));
  // The pick lasts through a page opened from its results (a film, a show's list) and back from it. Anywhere else ends it.
  const lastPlaceRef = useRef({ view, params, depth });
  useEffect(() => {
    const last = lastPlaceRef.current;
    lastPlaceRef.current = { view, params, depth };
    const opened = view === 'item' || (view === 'catalog' && !!params?.path);
    const backToSearch = last.view === 'item' && last.params?.from === 'search' && depth < last.depth;
    if (!opened && !backToSearch) setPickFor(null);
  }, [view, params, depth]);
  // Something to read was sent to a screen: this page is its remote now. An open search sheet is left, not returned to.
  useOpenRemoteOnSend((deviceId) => {
    if (view === 'device' && params?.deviceId === deviceId) return;
    if (searchOpen) { push('device', { deviceId }, { replaceEntry: true }); setSearchOpen(false); } else push('device', { deviceId });
  });
  const queueKeptCount = useLocalStopFeedbackCount();
  useLayoutEffect(() => {
    baseDismissRef.current = () => { if (depth > 1) pop(); };
  }, [baseDismissRef, depth, pop]);

  // Addendum item 8: Space = play/pause the current session, never a new start.
  useSpaceToggle();

  useHotkey('/', () => {
    if (searchOpen) return false;
    // Desktop uses the dock input. On phones the bottom bar's Search opens a sheet.
    const input = searchInputRef.current;
    if (input?.getClientRects().length) input.focus();
    else if (searchButtonRef.current?.getClientRects().length) searchLauncher.openSearch();
    else return false;
  });

  return (
    <SearchLauncherContext.Provider value={searchLauncher}>
    <PickForContext.Provider value={pick}>
    <TitleMenuProvider>
      <PlaybackFrame className="media-shell" data-testid="media-shell"
        header={<Dock searchInputRef={searchInputRef} destinationControlRef={destinationControlRef} />}
        controls={<>
          <ReconnectingNote />
          <LocalPlaybackOutcomes />
          <RemoteScreenProblems />
          {/* Outcome notices float over the canvas: a zero-height anchor sits
              directly above the mini player (or tab bar), so a row appearing
              never takes page space or moves anything, and never covers the
              handle's controls. Only the row's own buttons take pointer input. */}
          <div className="media-outcome-anchor" data-testid="media-outcome-anchor">
            <DispatchProgressTray handleOwnsPlays />
          </div>
          <ScreenHandle />
          <MiniPlayer />
          {queueKeptCount != null && (
            <div className="np-queue-kept" data-testid="np-queue-kept" role="status">
              Queue kept: {queueKeptCount} item{queueKeptCount === 1 ? '' : 's'}
            </div>
          )}
        </>}
        navigation={<TabBar searchButtonRef={searchButtonRef} />}
        overlays={<>
          <PlaybackQualityHost />
          <PutOnDisplayHost />
          <AimNotice />
          {searchOpen && <SearchMode restoreSearchFocus={restoreSearchFocus} addTo={searchAddTo} keepScope={searchReturned} onClose={({ navigated = false } = {}) => { setSearchOpen(false); setSearchAddTo(null); setSearchReturned(false); if (!navigated) setPickFor(null); }} />}
        </>}
      >
        <div className="media-shell-body ds-playback-body">
          <NavRail />
          <PageName />
          <Canvas destinationControlRef={destinationControlRef} />
        </div>
      </PlaybackFrame>
    </TitleMenuProvider>
    </PickForContext.Provider>
    </SearchLauncherContext.Provider>
  );
}

export function MediaAppShell() {
  // The dismiss stack is outside navigation: Back asks it for an open list first, and its own last step is Back.
  const baseDismissRef = useRef(null);
  return (
    <DismissStackProvider onBaseDismiss={() => baseDismissRef.current?.()}>
      <NavProvider>
        <LocalStopFeedbackProvider>
          <DisplaysProvider><PutOnDisplayProvider><ShellInner baseDismissRef={baseDismissRef} /></PutOnDisplayProvider></DisplaysProvider>
        </LocalStopFeedbackProvider>
      </NavProvider>
    </DismissStackProvider>
  );
}

export default MediaAppShell;
