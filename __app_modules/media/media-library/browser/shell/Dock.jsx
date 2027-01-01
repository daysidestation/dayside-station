// frontend/src/modules/Media/shell/Dock.jsx
// The header, one row at every width. Tablet+: the search box, then beside it
// (outside its border) where ▶ plays, "Plays on Office Screen"
// (search/DestinationControl.jsx: a press opens the destination list), the
// house indicator, settings. Phone: brand, where ▶ plays (stacked), settings.
// Its search is the bottom bar's Search button and what is on in the house is
// a mark on the bottom bar's Devices (both PrimaryNav.jsx).
import { useNav } from './NavProvider.jsx';
import { contentIdFromPath } from '../browse/browseHeaderModel.js';
import { useContentInfo } from '../browse/useContentInfo.js';
import { PlaybackHeader } from '@/lib/ui/AppChrome.jsx';
import React, { useState, useCallback, useMemo } from 'react';
import { useCompactViewport } from '@/lib/ui/useCompactViewport.js';
import { MediaContentSearch } from "../search/MediaContentSearch.jsx";
import { FleetIndicator } from "./FleetIndicator.jsx";
import { SettingsMenu } from "./SettingsMenu.jsx";
import { StartFreshDialog } from "./StartFreshDialog.jsx";
import { DestinationControl } from "../search/DestinationControl.jsx";
import { NameDeviceLine } from "../identity/NameDevice.jsx";
import { DestinationInteractionContext } from "../cast/destinationInteraction.js";

export function Dock({ searchInputRef, destinationControlRef }) {
  const [startFreshOpen, setStartFreshOpen] = useState(false);
  const openStartFresh = useCallback(() => setStartFreshOpen(true), []);
  // Set while the destination control is being used, so an open search stays open.
  const [destinationActive, setDestinationActive] = useState(false);
  // The header destination list's state, so the search box can open it (Alt+↓).
  // Opened from the box, focus goes back to the box on close; else to the control.
  const [destListOpen, setDestListOpenRaw] = useState(false);
  const [openedFromBox, setOpenedFromBox] = useState(false);
  const setDestListOpen = useCallback((open) => { if (!open) setOpenedFromBox(false); setDestListOpenRaw(open); }, []);
  const openList = useCallback(() => { setDestinationActive(true); setOpenedFromBox(true); setDestListOpenRaw(true); }, []);
  const { view, params } = useNav();
  const pageId = view === 'item' ? params?.contentId : view === 'catalog' ? contentIdFromPath(params?.path) : null;
  const { info } = useContentInfo(destListOpen ? pageId : null);
  const pageItem = pageId ? info ?? params?.containerItem : null;
  const destinationInteraction = useMemo(
    () => ({ active: destinationActive, setActive: setDestinationActive, openList }),
    [destinationActive, openList],
  );
  const isPhone = useCompactViewport();

  return (
    <DestinationInteractionContext.Provider value={destinationInteraction}>
    <PlaybackHeader app="Library" className="media-dock" data-testid="media-dock">
      {/* No wrapper div: MediaContentSearch's own root, `.media-search-bar`,
          must stay a DIRECT flex child of `.media-dock` — it carries
          `flex: 1` itself (MediaShell.scss), and a wrapper wraps it in an
          unstyled block box instead, orphaning that `flex: 1` and collapsing
          the bar to its content width on desktop (measured 560px -> 205px
          at 1200px before this fix). Mobile hides `.media-search-bar`
          directly by its own class (mobile-only rule below), not via a
          wrapper. */}
      <MediaContentSearch inputRef={searchInputRef} />
      {/* Beside the search box, outside its border: where ▶ plays. */}
      <span className="media-destination-anchor">
        <DestinationControl pageItem={pageItem} stacked={isPhone} controlRef={destinationControlRef} open={destListOpen} onOpenChange={setDestListOpen}
          returnFocusRef={openedFromBox ? searchInputRef : null} />
      </span>
      <NameDeviceLine place="header" />
      {!isPhone && <FleetIndicator />}
      <SettingsMenu onResetSession={openStartFresh} />
      <StartFreshDialog open={startFreshOpen} onClose={() => setStartFreshOpen(false)} />
    </PlaybackHeader>
    </DestinationInteractionContext.Provider>
  );
}

export default Dock;
