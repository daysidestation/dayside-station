// @vitest-environment dayside-dom
import React from 'react';
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { DashboardGrid, preferenceKey } from './DashboardGrid.jsx';
import { resolveRows } from './geometry.js';

const tab = {
  id: 'reading',
  rows: [{ tiles: ['a', 'b'], widths: [2, 1], swapWidths: true }],
  tiles: { a: { type: 'book', collapsible: true }, b: { type: 'note' } },
};
const catalog = {
  tileTypes: Object.fromEntries(['book', 'note'].map(label => [label, { label, widths: [2, 4, 6], minWidth: 200 }])),
  canSwap: () => true,
};

afterEach(() => { cleanup(); sessionStorage.clear(); });

it('isolates preferences and respects compatible widths', () => {
  const key = preferenceKey('health-dashboard','alex',tab,'a')
  expect(JSON.parse(key).slice(0,4)).toEqual(['health-dashboard','alex',tab.id,'a'])
  expect(preferenceKey('study-dashboard','alex',tab,'a')).not.toBe(key)
  expect(preferenceKey('health-dashboard','sam',tab,'a')).not.toBe(key)
  expect(resolveRows(tab,960,catalog)[0].swappable).toBe(true)
  expect(resolveRows(tab,960,{...catalog,canSwap:()=>false})[0].swappable).toBe(false)
  expect(resolveRows(tab,360,catalog)).toHaveLength(2)
})

it('renders app-owned tiles and restores the collapse state for each namespace', () => {
  const grid = namespace => <DashboardGrid namespace={namespace} owner="alex" tab={tab}
    catalog={catalog} renderTile={id => <span>{id}</span>} />;
  const ui = render(grid('study-dashboard'), { wrapper: MantineProvider });
  fireEvent.click(screen.getByRole('button', { name: 'Collapse book' }));
  ui.rerender(grid('library-dashboard'));
  expect(screen.getByRole('button', { name: 'Collapse book' })).toBeTruthy();
  ui.rerender(grid('study-dashboard'));
  expect(screen.getByRole('button', { name: 'Expand book' })).toBeTruthy();
});
