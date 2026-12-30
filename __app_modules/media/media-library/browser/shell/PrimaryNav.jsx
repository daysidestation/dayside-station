// frontend/src/modules/Media/shell/PrimaryNav.jsx
// Primary navigation. Mobile: bottom tab bar. Tablet+: left rail (icons,
// labels at desktop width). Both are the same destinations; ownership
// comes from NavProvider so nested controls never lose their primary area.
import { UiIcon } from '../../../../../frontend/src/lib/ui/UiIcon.jsx';
import React from 'react';
import { PlainButton } from "../shared/PlainButton.jsx";
import { IconBooks, IconCarouselHorizontal, IconDevices, IconHistory, IconSun } from '@tabler/icons-react';
import { useNav } from "./NavProvider.jsx";
import { AREA_LABEL } from "./navContext.js";
import { useDisplaysVisit } from "../browse/DisplaysProvider.jsx";
import { useSearchLauncher } from "./SearchLauncherContext.js";
import { useFleetSummary } from "../fleet/useFleetSummary.js";
import { houseWords, UNKNOWN_WORDS } from "../fleet/houseNow.js";
import "../shared/SrOnly.scss";

const ICONS = Object.freeze({ today: IconSun, display: IconCarouselHorizontal, catalog: IconBooks, devices: IconDevices, history: IconHistory });

/**
 * The mark on the phone's Devices button: a phone's header has no house indicator, so this says what is on, from the same
 * summary. None while nothing is; out of touch with the house, a hollow one.
 * @returns {{ state: 'playing'|'on'|'unknown', words: string }|null}
 */
export function houseMark(house) {
  if (house.total) return { state: house.playing > 0 ? 'playing' : 'on', words: houseWords(house) };
  return house.unknown === 'lost' ? { state: 'unknown', words: UNKNOWN_WORDS.toLowerCase() } : null;
}

function navItems(area, goToArea, idPrefix, { onDisplay, mark = null }) {
  return Object.entries(ICONS).filter(([itemArea]) => itemArea !== 'display' || onDisplay).map(([itemArea, Icon]) => (
    <PlainButton
      key={itemArea}
      data-testid={`${idPrefix}-${itemArea}`}
      className={`media-nav-item ${area === itemArea ? 'media-nav-item--active' : ''}`}
      aria-current={area === itemArea ? 'page' : undefined}
      onClick={() => goToArea(itemArea)}
    >
      <span className="media-nav-icon-wrap"><Icon size={22} stroke={1.6} aria-hidden />
        {itemArea === 'devices' && mark && <span className="media-nav-mark" data-state={mark.state} data-testid={`${idPrefix}-devices-mark`} aria-hidden="true" />}
      </span>
      <span className="media-nav-label">
        {AREA_LABEL[itemArea]}{itemArea === 'devices' && mark && <span className="media-sr-only"> ({mark.words})</span>}
      </span>
    </PlainButton>
  ));
}

export function NavRail() {
  const { area, goToArea } = useNav();
  const { shown: onDisplay } = useDisplaysVisit();
  return (
    <nav className="media-nav-rail" data-testid="app-nav" aria-label="Primary">
      {navItems(area, goToArea, 'app-nav', { onDisplay })}
    </nav>
  );
}

export function TabBar({ searchButtonRef = null }) {
  const { area, goToArea } = useNav();
  const { shown: onDisplay } = useDisplaysVisit();
  const launcher = useSearchLauncher();
  const mark = houseMark(useFleetSummary());
  return (
    <nav className="media-tabbar" data-testid="app-tabbar" aria-label="Primary">
      {navItems(area, goToArea, 'app-tab', { onDisplay, mark })}
      {/* A phone's one way into search, in reach of the thumb (RELY.12a). Not a destination. */}
      {launcher?.openSearch && (
        <PlainButton ref={searchButtonRef} data-testid="app-tab-search" className="media-nav-item media-nav-item--search" aria-haspopup="dialog" aria-expanded={launcher.searchOpen === true} onClick={() => launcher.openSearch()}>
          <span className="media-nav-icon-wrap"><UiIcon name="search" size={22} stroke={1.6} /></span>
          <span className="media-nav-label">Search</span>
        </PlainButton>
      )}
    </nav>
  );
}

export default NavRail;
