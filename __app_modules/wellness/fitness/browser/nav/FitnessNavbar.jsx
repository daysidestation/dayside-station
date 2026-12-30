import { AssignmentLauncher } from '@/lib/identity/AssignmentLauncher.jsx';
import { NavRailSkeletonItems } from './NavRailSkeleton.jsx';
import React, { useMemo, useEffect } from 'react';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import SidebarFooter from "./SidebarFooter.jsx";
import { sortNavItems, getNavItemClasses, isNavItemActive } from "../lib/navigationUtils.js";
import { getChildLogger } from '@/lib/logging/singleton.js';
import { useFitnessSelector } from "../context/FitnessContext.jsx";
import "./FitnessNavbar.scss";

const logger = getChildLogger({ component: 'FitnessNavbar' });

const FitnessNavbar = ({ 
  navItems = [],
  currentState = {},
  onNavigate 
}) => {
  // The household's own profiles: someone lifting without a strap is on no roster.
  const primary = useFitnessSelector(c => c?.usersConfigRaw?.primary);
  const people = useMemo(() => (Array.isArray(primary) ? primary : []).filter(person => person?.id && person.name), [primary]);
  const sortedItems = useMemo(() => sortNavItems(navItems), [navItems]);
  
  const activeItem = useMemo(() => 
    sortedItems.find(item => isNavItemActive(item, currentState)),
    [sortedItems, currentState]
  );

  useEffect(() => {
    logger.info('fitness-navbar-init', { 
      navItemCount: navItems.length,
      firstItem: sortedItems[0]?.name || null,
      firstItemType: sortedItems[0]?.type || null
    });
    // mount-only init log
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (activeItem) {
      logger.info('fitness-navbar-active-changed', {
        activeName: activeItem.name,
        activeType: activeItem.type,
        currentView: currentState.currentView,
        activeCollection: currentState.activeCollection,
        activeModule: currentState.activeModule?.id || null
      });
    }
    // narrowed to activeItem?.name — the currentState.* fields are log-payload context, not intended triggers
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeItem?.name]);
  
  const handleItemClick = (item) => {
    if (onNavigate) {
      onNavigate(item.type, item.target, item);
    }
  };

  return (
    <div className="fitness-navbar">
      <nav className="navbar-nav">
        {sortedItems.length === 0 ? (
          <NavRailSkeletonItems />
        ) : (
          sortedItems.map((item, index) => {
            const isActive = isNavItemActive(item, currentState);
            const classNames = getNavItemClasses(item, isActive);
            
            return (
              <button
                key={index}
                className={classNames}
                data-pad-activate="pointerdown"
                onPointerDown={() => handleItemClick(item)}
              >
                <div className="nav-icon">
                  <UiIcon
                    name="television"
                    assetName={item.icon}
                    size={24}
                  />
                </div>
                <span className="nav-label">{item.name}</span>
              </button>
            );
          })
        )}
        <AssignmentLauncher host="fitness" learners={people} />
      </nav>

      <SidebarFooter onContentSelect={onNavigate} />
    </div>
  );
};

export default FitnessNavbar;
