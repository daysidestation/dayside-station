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
import "../shared/SrOnly.scss";

const ICONS = Object.freeze({ today: IconSun, display: IconCarouselHorizontal, catalog: IconBooks, devices: IconDevices, history: IconHistory });

/**
 * What is on in the house, for the mark on the phone's Devices button. Pure.
 * A phone's header has no house indicator, so the mark says it: filled while
 * something is on now, hollow when all that is known is old.
 * @returns {{ state: 'playing'|'on'|'old', words: string }|null}
 */
export function houseMark({ playing = 0, paused = 0, onNow = 0, onBefore = 0 }) {
  const parts = [playing > 0 && `${playing} playing`, paused > 0 && `${paused} paused`].filter(Boolean);
  if (parts.length) return { state: playing > 0 ? 'playing' : 'on', words: parts.join(', ') };
  if (onNow > 0) return { state: 'on', words: `${onNow} in use` };
  return onBefore > 0 ? { state: 'old', words: `${onBefore} in use, out of date` } : null;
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
