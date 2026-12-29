// frontend/src/modules/Media/shell/PrimaryNav.jsx
// Primary navigation. Mobile: bottom tab bar. Tablet+: left rail (icons,
// labels at desktop width). Both are the same three destinations; ownership
// comes from NavProvider so nested controls never lose their primary area.
import { UiIcon } from '../../../../../frontend/src/lib/ui/UiIcon.jsx';
import React from 'react';
import { PlainButton } from "../shared/PlainButton.jsx";
import { IconHome, IconLayoutGrid, IconDevices } from '@tabler/icons-react';
import { useNav } from "./NavProvider.jsx";
import { useSearchLauncher } from "./SearchLauncherContext.js";
import { useFleetSummary } from "../fleet/useFleetSummary.js";
import "../shared/SrOnly.scss";

const ITEMS = [
  { area: 'home', label: 'Home', Icon: IconHome },
  { area: 'browse', label: 'Browse', Icon: IconLayoutGrid },
  { area: 'fleet', label: 'Devices', Icon: IconDevices },
];

/**
 * What is on in the house, for the mark on the phone's Devices button. Pure.
 * A phone's header has no house indicator, so the mark says it: filled while
 * something is on now, hollow when all that is known is old.
 * @returns {{ state: 'playing'|'on'|'old', words: string }|null}
 */
export function houseMark({ playing = 0, paused = 0, live = [], old = 0 }) {
  const parts = [playing > 0 && `${playing} playing`, paused > 0 && `${paused} paused`].filter(Boolean);
  if (parts.length) return { state: playing > 0 ? 'playing' : 'on', words: parts.join(', ') };
  const fresh = live.length - old;
  if (fresh > 0) return { state: 'on', words: `${fresh} in use` };
  return old > 0 ? { state: 'old', words: `${old} in use, out of date` } : null;
}

function navItems(area, goToArea, idPrefix, mark = null) {
  return ITEMS.map(({ area: itemArea, label, Icon }) => (
    <PlainButton
      key={itemArea}
      data-testid={`${idPrefix}-${itemArea}`}
      className={`media-nav-item ${area === itemArea ? 'media-nav-item--active' : ''}`}
      aria-current={area === itemArea ? 'page' : undefined}
      onClick={() => goToArea(itemArea)}
    >
      <span className="media-nav-icon-wrap"><Icon size={22} stroke={1.6} aria-hidden />
        {itemArea === 'fleet' && mark && <span className="media-nav-mark" data-state={mark.state} data-testid={`${idPrefix}-fleet-mark`} aria-hidden="true" />}
      </span>
      <span className="media-nav-label">
        {label}{itemArea === 'fleet' && mark && <span className="media-sr-only"> ({mark.words})</span>}
      </span>
    </PlainButton>
  ));
}

export function NavRail() {
  const { area, goToArea } = useNav();
  return (
    <nav className="media-nav-rail" data-testid="app-nav" aria-label="Primary">
      {navItems(area, goToArea, 'app-nav')}
    </nav>
  );
}

export function TabBar({ searchButtonRef = null }) {
  const { area, goToArea } = useNav();
  const launcher = useSearchLauncher();
  const mark = houseMark(useFleetSummary());
  return (
    <nav className="media-tabbar" data-testid="app-tabbar" aria-label="Primary">
      {navItems(area, goToArea, 'app-tab', mark)}
      {/* A phone's one way into search, in reach of the thumb (RELY.12a). Not a destination. */}
      {launcher?.openSearch && (
        <PlainButton ref={searchButtonRef} data-testid="app-tab-search" className="media-nav-item" onClick={() => launcher.openSearch()}>
          <span className="media-nav-icon-wrap"><UiIcon name="search" size={22} stroke={1.6} /></span>
          <span className="media-nav-label">Search</span>
        </PlainButton>
      )}
    </nav>
  );
}

export default NavRail;
