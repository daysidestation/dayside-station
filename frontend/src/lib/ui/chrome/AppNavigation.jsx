import { useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router-dom';

export function AppNavigation({ tabs, activeTab, onTabChange }) {
  const activeRef = useRef(null);
  useLayoutEffect(() => {
    const active = activeRef.current;
    const nav = active?.parentElement;
    if (!nav?.closest('[data-navigation="tabs"]') || typeof ResizeObserver === 'undefined') return;

    const reveal = () => {
      const row = nav.getBoundingClientRect();
      const tab = active.getBoundingClientRect();
      if (tab.left < row.left) nav.scrollLeft += Math.floor(tab.left - row.left);
      if (tab.right > row.right) nav.scrollLeft += Math.ceil(tab.right - row.right);
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [activeTab]);

  return tabs.map(tab => {
    const active = tab.id === activeTab;
    const props = {
      ref: active ? activeRef : undefined,
      className: `ds-chrome__tab${active ? ' ds-chrome__tab--active' : ''}`,
      'aria-current': active ? 'page' : undefined,
    };
    const label = <>
      <span className="ds-chrome__tab-icon">{tab.icon}</span>
      <span className="ds-chrome__tab-label">{tab.label}</span>
    </>;
    return tab.href
      ? <Link key={tab.id} to={tab.href} state={tab.state} {...props}>{label}</Link>
      : <button key={tab.id} type="button" {...props} onClick={() => onTabChange(tab.id)}>{label}</button>;
  });
}
