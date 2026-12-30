// browse/DisplayTabs.jsx
// The head of On display: its name and the row of tabs. On a phone the row takes
// the place of the name, stays at the top and scrolls sideways; with one tab there is
// no row. Words on a line, no icons and no accent, so it never reads as the menu.
import React, { useLayoutEffect, useRef } from 'react';
import { Tabs } from '@mantine/core';
import { IconPencil } from '@tabler/icons-react';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { PlainButton } from '../shared/PlainButton.jsx';
import { AREA_LABEL } from '../shell/navContext.js';

const EDGE_PX = 4;

/** Which ends of the row have more behind them: those fade. */
function markEdges(row) {
  row.toggleAttribute('data-more-before', row.scrollLeft > EDGE_PX);
  row.toggleAttribute('data-more-after', row.scrollLeft < row.scrollWidth - row.clientWidth - EDGE_PX);
}

/** The way to Arrange, for who may. */
export function ArrangeButton({ onClick }) {
  return (
    <PlainButton className="display-arrange" data-testid="display-arrange" aria-label="Arrange" onClick={onClick}>
      <IconPencil size={20} stroke={1.6} aria-hidden /><span aria-hidden="true">Arrange</span>
    </PlainButton>
  );
}

/**
 * The row of tabs alone, which a shelf of the Catalog has too. Stands inside a Mantine `Tabs`.
 * @param {{tabs: Array<{id: string, name: string, count?: string}>, open: string|null, label: string, testId?: string, onReach?: (id: string) => void}} props
 */
export function TabRow({ tabs, open, label, testId = 'display-tab', onReach }) {
  const row = useRef(null);
  // What the row says, not the array: a refresh brings a new one, and must not move a row being swiped.
  const words = tabs.map(({ id, name }) => `${id} ${name}`).join('|');
  useLayoutEffect(() => {
    const list = row.current;
    if (!list) return undefined;
    const settle = () => {
      const current = list.querySelector('[aria-selected="true"]');
      // In the middle of the row when it can be.
      if (current) list.scrollLeft = current.offsetLeft - list.offsetLeft - (list.clientWidth - current.offsetWidth) / 2;
      markEdges(list);
    };
    settle();
    if (typeof ResizeObserver === 'undefined') return undefined;
    // Also when the heading typeface arrives and the words take their width.
    const observer = new ResizeObserver(settle);
    observer.observe(list);
    for (const tab of list.children) observer.observe(tab);
    return () => observer.disconnect();
  }, [open, words]);

  return (
    <Tabs.List ref={row} className="display-tabs" aria-label={label} data-testid={`${testId}s`} onScroll={(event) => markEdges(event.currentTarget)}>
      {tabs.map(({ id, name, count }) => (
        <Tabs.Tab key={id} value={id} className="display-tab" data-testid={`${testId}-${id}`}
          onPointerEnter={() => onReach?.(id)} onPointerDown={() => onReach?.(id)} onFocus={() => onReach?.(id)}>
          {name}{count && <> <span className="display-tab__count">{count}</span></>}
        </Tabs.Tab>
      ))}
    </Tabs.List>
  );
}

/** The row before the tabs are known. */
export function TabRowShape({ count }) {
  return (
    <div className="display-tabs" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => <span key={i} className="display-tab"><SkeletonText width="5em" /></span>)}
    </div>
  );
}

/**
 * @param {{tabs: Array<{id: string, name: string}>, open: string|null, expected?: number, onReach?: (id: string) => void, onArrange?: (() => void)|null}} props
 *   `expected`: how many tabs there were last time, while they are not known.
 */
export function DisplayTabs({ tabs, open, expected = 0, onReach, onArrange = null }) {
  const waiting = !tabs.length && expected > 1;
  const many = tabs.length > 1;
  return (
    <div className="display-head" data-row={many || waiting ? '' : undefined}>
      <h1 className="display-head__title">{AREA_LABEL.display}</h1>
      {many && <TabRow tabs={tabs} open={open} label={AREA_LABEL.display} onReach={onReach} />}
      {waiting && <TabRowShape count={expected} />}
      {onArrange && <ArrangeButton onClick={onArrange} />}
    </div>
  );
}

export default DisplayTabs;
