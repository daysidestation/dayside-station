import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import { useMergedRef } from '@mantine/hooks';
import './ds.scss';

const AppMainContext = createContext(null);
const ViewOverlaysContext = createContext(true);

/** Get the nearest AppFrame's ref. Read its current element in an event or effect. */
export function useAppMainRef() {
  return useContext(AppMainContext);
}

export function useViewOverlaysActive() {
  return useContext(ViewOverlaysContext);
}

/** Keep sheets and menus mounted but out of sight while what they belong to is not shown. */
export function ViewOverlays({ active, children }) {
  const parentOverlaysActive = useViewOverlaysActive();
  return <ViewOverlaysContext.Provider value={parentOverlaysActive && active}>{children}</ViewOverlaysContext.Provider>;
}

// Keep a view mounted while its route is inactive so drafts can be resumed.
export function AppView({ active, suspendOverlays = false, children }) {
  return <ViewOverlays active={active && !suspendOverlays}><div hidden={!active}>{children}</div></ViewOverlays>;
}

/** A new `mainKey` starts the main area afresh, scrolled to its top, inside the same frame. */
export function AppFrame({ className = '', layout, header, navigation, hideNavigation = false, context, notices, footer, mainRef, mainKey, expandedContext = false, onKeyDown, children }) {
  const headerTabs = header && layout?.navigation === 'tabs' && navigation && !context;
  const headerRef = useRef(null);
  useLayoutEffect(() => {
    if (!headerTabs || typeof ResizeObserver === 'undefined') return;
    const element = headerRef.current;
    const bar = element.querySelector('.ds-chrome__bar');
    const nav = element.querySelector('.ds-chrome__nav');
    const controls = [...bar.children];
    const tabs = [...nav.children];
    const measure = () => {
      const style = getComputedStyle(element);
      const available = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const width = item => item.getBoundingClientRect().width;
      const required = [...controls, ...tabs].reduce((sum, item) => sum + width(item), 0)
        + controls.length * (parseFloat(style.columnGap) || 0)
        + (tabs.length - 1) * (parseFloat(getComputedStyle(nav).columnGap) || 0);
      element.toggleAttribute('data-inline-tabs', available >= required);
    };
    const observer = new ResizeObserver(measure);
    for (const item of [element, ...controls, ...tabs]) observer.observe(item);
    measure();
    return () => observer.disconnect();
  }, [headerTabs, navigation, header]);

  const primary = (navigation || context) && (
    <nav className="ds-chrome__nav" aria-label="Primary" hidden={hideNavigation} style={hideNavigation ? { display: 'none' } : undefined}>
      {navigation}
      {context}
    </nav>
  );
  const scrollRef = useRef(null);
  const setMainRef = useMergedRef(scrollRef, mainRef);
  return (
    <div
      data-width={layout?.width}
      data-navigation={layout?.navigation}
      data-mobile-navigation={layout?.mobileNavigation}
      className={['ds-chrome', expandedContext && 'ds-chrome--context', className].filter(Boolean).join(' ')} onKeyDown={onKeyDown}>
      {header && <header ref={headerRef} className="ds-chrome__header">
        {headerTabs ? <><div className="ds-chrome__bar">{header}</div>{primary}</> : header}
      </header>}
      {!headerTabs && primary}
      {notices && <div className="ds-chrome__notices">{notices}</div>}
      <main key={mainKey} ref={setMainRef} className="ds-chrome__main">
        <AppMainContext.Provider value={scrollRef}>{children}</AppMainContext.Provider>
      </main>
      {footer && <div className="ds-chrome__footer">{footer}</div>}
    </div>
  );
}

// Playback surfaces supply their own main landmark and scrolling content. The
// session engine and overlays keep their identities while that content changes.
export function PlaybackFrame({ className, width, header, controls, navigation, overlays, player, children, ...rootProps }) {
  return (
    <div {...rootProps} data-width={width} className={`ds-playback-frame ${className || ''}`.trim()}>
      {header}
      {children}
      {controls}
      {navigation}
      {overlays}
      {player}
    </div>
  );
}
