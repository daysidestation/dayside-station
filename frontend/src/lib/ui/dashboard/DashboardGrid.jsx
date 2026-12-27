import { UnstyledButton } from "@mantine/core";
import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { IconChevronDown, IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import { resolveRows } from './geometry.js';
import './dashboard.scss';

function preferenceKey(namespace, owner, tab, id) {
  const desktop = tab.rows.find(row => row.tiles.includes(id));
  const phone = tab.phone?.find(row => row.tiles.includes(id));
  return JSON.stringify([namespace + '-dashboard', owner, tab.id, id, desktop, phone, tab.tiles[id]]);
}

function readPreference(key, fallback) {
  try {
    const value = sessionStorage.getItem(key);
    return value === null ? fallback : value === 'true';
  } catch {
    return fallback;
  }
}

function TileHost({ namespace, id, tile, label, visible, busy, toggle, divider, width, span, row, column, compact, renderTile }) {
  const contentId = useId();
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  const wide = span >= 4 && width >= 560;

  const content = <div id={contentId} hidden={!visible}>
    {mounted && renderTile(id, tile, { width, wide, visible, compact })}
  </div>;

  return <div className={namespace + '-dashboard-tile'} data-dashboard-tile tabIndex={-1} data-tile-id={id} data-tile-type={tile.type}
    data-wide={wide} data-compact={compact} data-visible={visible}
    style={{ gridRow: row, gridColumn: column + ' / span ' + span }}>
    {tile.collapsible ? <div className={namespace + '-dashboard-panel'} data-dashboard-panel>
      <UnstyledButton type="button" className={namespace + '-dashboard-summary'} data-dashboard-summary
        aria-expanded={visible} aria-controls={contentId} disabled={busy} onClick={toggle}
        aria-label={(visible ? 'Collapse ' : 'Expand ') + label.toLowerCase()}>
        {label}<IconChevronDown size={18} aria-hidden="true" />
      </UnstyledButton>
      {content}
    </div> : content}
    {divider}
  </div>;
}

function Grid({ namespace, catalog: tileTypes, canSwap, responsive = true, tab, owner, renderTile, busyIds, onVisibilityChange, onFramesChange }) {
  const container = useRef(null);
  const [viewport, setViewport] = useState(() => globalThis.innerWidth);
  useLayoutEffect(() => {
    if (!responsive) return;
    const resize = () => setViewport(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [responsive]);
  const [width, setWidth] = useState(null);
  const [preferences, setPreferences] = useState({});
  const reported = useRef(null);
  const frameReport = useRef(null);
  const focused = useRef(null);

  useLayoutEffect(() => {
    const grid = container.current;
    setWidth(grid.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(grid);
    return () => observer.disconnect();
  }, []);

  function save(key, value) {
    setPreferences(current => ({ ...current, [key]: value }));
    try {
      sessionStorage.setItem(key, String(value));
    } catch {
      // Storage can be unavailable in private browsing.
    }
  }

  const rows = width === null ? [] : resolveRows(tab, width, { catalog: tileTypes, canSwap, viewport: responsive ? viewport : undefined });
  const visibleIds = [];
  const frames = {};
  const tiles = rows.flatMap(({ tiles: ids, widths, swappable }, index) => {
    const swapKey = swappable && JSON.stringify(ids.map(id => preferenceKey(namespace, owner, tab, id)));
    const swapped = swappable && (preferences[swapKey] ?? readPreference(swapKey, false));
    const spans = swapped ? [...widths].reverse() : widths;
    const labels = ids.map(id => tab.tiles[id].title || tileTypes[tab.tiles[id].type].label);
    let column = 1;

    return ids.map((id, position) => {
      const tile = tab.tiles[id];
      const key = preferenceKey(namespace, owner, tab, id);
      const busy = busyIds?.has(id);
      const visible = busy || !tile.collapsible || (preferences[key] ?? readPreference(key, !tile.collapsed));
      if (visible) visibleIds.push(id);
      const span = spans[position];
      const target = spans[0] === 2 ? 0 : 1;
      const action = swappable && (tab.tiles[ids[target]].collapsible ? 'Widen ' : 'Expand ') + labels[target].toLowerCase();
      const Arrow = target === 0 ? IconChevronRight : IconChevronLeft;
      const divider = swappable && position === 0 && <UnstyledButton type="button" className={namespace + '-trend-divider'} data-dashboard-divider
        aria-label={action} title={action} onClick={() => save(swapKey, !swapped)}>
        <Arrow size={18} aria-hidden="true" />
      </UnstyledButton>;
      const tileWidth = width * span / 6;
      const compact = width < 768 && span === 3;
      if (visible) frames[id] = { wide: span >= 4 && tileWidth >= 560, compact };
      const host = <TileHost namespace={namespace} key={id} id={id} tile={tile} label={labels[position]} visible={visible}
        busy={busy} toggle={() => save(key, !visible)} divider={divider} renderTile={renderTile}
        width={tileWidth} span={span} row={index + 1} column={column}
        compact={compact} />;
      column += span;
      return host;
    });
  });

  useLayoutEffect(() => {
    if (width === null) return;
    const signature = visibleIds.join(',');
    if (reported.current !== signature) {
      reported.current = signature;
      onVisibilityChange?.(visibleIds);
    }
    const nextFrames = JSON.stringify(frames);
    if (frameReport.current !== nextFrames) {
      frameReport.current = nextFrames;
      onFramesChange?.(frames);
    }
    // Moving a focused tile to a different phone row can blur its controls.
    const { target, host } = focused.current ?? {};
    if (host?.isConnected && document.activeElement === document.body) {
      (target.isConnected ? target : host).focus({ preventScroll: true });
    }
  });

  return <div className={namespace + '-dashboard-grid'} data-dashboard-grid
    data-fit={responsive && !!tab.fit && viewport > 1000}
    ref={container}
    onFocusCapture={event => {
      focused.current = { target: event.target, host: event.target.closest('[data-tile-id]') };
    }}
    onBlurCapture={() => { focused.current = null; }}>
    {tiles}
  </div>;
}

export function DashboardGrid(props) {
  return <Grid key={JSON.stringify([props.namespace, props.owner, props.tab.id])} {...props} />;
}

export default DashboardGrid;
