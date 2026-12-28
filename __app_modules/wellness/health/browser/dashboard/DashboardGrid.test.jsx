import { MantineProvider } from '@mantine/core';
import React, { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DashboardGrid } from './DashboardGrid.jsx';
import { resolveRows } from './geometry.js';
import { defaultLayout } from './defaultLayout.js';

const tab = defaultLayout.tabs[0];
const mounts = vi.fn();

function Tile({ id, wide, visible }) {
  useEffect(() => { mounts(id); }, [id]);
  return <input aria-label={id} data-wide={wide} data-visible={visible} />;
}

function mountGrid(width, options = {}) {
  let resize;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) {
      resize = size => act(() => callback([{ contentRect: { width: size } }]));
    }
    observe() { resize(width); }
    disconnect() {}
  });
  const props = {
    tab, owner: 'alice', ...options,
    renderTile: (id, tile, state) => <Tile id={id} {...state} />,
  };
  const ui = render(<DashboardGrid {...props} />, { wrapper: MantineProvider });
  const node = id => ui.container.querySelector('[data-tile-id="' + id + '"]');
  return {
    ...ui, resize, node,
    update: changes => ui.rerender(<DashboardGrid {...props} {...changes} />),
    ratio: (...ids) => ids.map(id => Number(node(id).style.gridColumn.split('span ')[1]) / 2),
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  mounts.mockClear();
  sessionStorage.clear();
});

it.each([
  [320, ['weight', 'deficit'], [3, 3]],
  [390, ['weight', 'deficit'], [3, 3]],
  [768, ['deficit', 'week'], [3, 3]],
  [959, ['deficit', 'week'], [3, 3]],
  [960, ['deficit', 'week', 'budget'], [2, 2, 2]],
  [1360, ['deficit', 'week', 'budget'], [2, 2, 2]],
])('arranges the default dashboard at %i pixels', (width, tiles, widths) => {
  const rows = resolveRows(tab, width);
  expect(rows.find(row => row.tiles.includes('deficit'))).toEqual({ tiles, widths, swappable: false });
  expect(rows.some(row => row.swappable)).toBe(width >= 960);
  if (width >= 768 && width < 960) {
    expect(rows.find(row => row.tiles.includes('activity')).tiles).toEqual(['activity']);
    expect(rows[1].tiles).toEqual(['budget']);
  }
});

it('stacks a narrow embedded chart pair and derives phone rows in order', () => {
  expect(resolveRows(tab, 255).every(row => row.widths[0] === 6)).toBe(true);
  expect(resolveRows({ ...tab, phone: undefined }, 390).map(row => row.tiles))
    .toEqual(tab.rows.flatMap(row => row.tiles.map(id => [id])));
});

it('reports the measured arrangement immediately and restores focus when the divider disappears', () => {
  const onVisibilityChange = vi.fn();
  const measure = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width: 960 });
  const ui = mountGrid(960, { onVisibilityChange });
  measure.mockRestore();
  expect(onVisibilityChange).toHaveBeenCalledTimes(1);
  screen.getByRole('button', { name: 'Expand exercise' }).focus();
  ui.resize(390);
  expect(document.activeElement).toBe(ui.node('weight'));
});

it('selects a wide chart only from 560 pixels and allows a 128 pixel phone half', () => {
  const ui = mountGrid(559);
  expect(ui.node('activity').dataset.wide).toBe('false');
  ui.resize(560);
  expect(ui.node('activity').dataset.wide).toBe('true');
  ui.resize(256);
  expect(ui.node('weight').dataset.compact).toBe('true');
  expect(ui.node('weight').style.gridRow).toBe(ui.node('deficit').style.gridRow);
});

it('preserves the same inputs and focus through swaps and reflow', () => {
  const ui = mountGrid(1360);
  const weight = ui.node('weight');
  const divider = screen.getByRole('button', { name: 'Expand exercise' });
  divider.focus();
  fireEvent.click(divider);
  expect(ui.ratio('weight', 'activity')).toEqual([1, 2]);
  expect(document.activeElement).toBe(divider);
  expect(screen.getByLabelText('activity').dataset.wide).toBe('true');
  ui.resize(390);
  expect(screen.queryByRole('button', { name: 'Expand weight' })).toBeNull();
  expect(ui.node('weight')).toBe(weight);
  expect(weight.style.gridRow).toBe(ui.node('deficit').style.gridRow);
  expect([...ui.container.querySelectorAll('[data-tile-id]')].map(node => node.dataset.tileId))
    .toEqual(tab.phone.flatMap(row => row.tiles));
  expect(mounts.mock.calls.filter(([id]) => id === 'activity')).toHaveLength(1);
  ui.resize(960);
  expect(ui.ratio('weight', 'activity')).toEqual([1, 2]);
});

it('reports initial visibility, mounts on demand and protects active recordings', () => {
  const recordingTab = { ...tab, tiles: { ...tab.tiles, entry: { type: 'dayInput', collapsible: true } } };
  const onVisibilityChange = vi.fn();
  const ui = mountGrid(960, { tab: recordingTab, busyIds: new Set(['entry']), onVisibilityChange });
  expect(screen.getByRole('button', { name: 'Collapse day input' }).disabled).toBe(true);
  expect(onVisibilityChange).toHaveBeenCalledWith(['deficit', 'week', 'budget', 'weight', 'activity', 'entry', 'meals']);
  const composition = screen.getByRole('button', { name: 'Expand body composition' });
  expect(composition.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByLabelText('composition')).toBeNull();
  fireEvent.click(composition);
  const input = screen.getByLabelText('composition');
  fireEvent.change(input, { target: { value: 'draft' } });
  fireEvent.click(composition);
  expect(input.dataset.visible).toBe('false');
  expect(input.closest('[hidden]')).toBeTruthy();
  fireEvent.click(composition);
  expect(input.value).toBe('draft');
  expect(onVisibilityChange.mock.lastCall[0]).toContain('composition');
  ui.update({ busyIds: new Set() });
  expect(screen.getByRole('button', { name: 'Collapse day input' }).disabled).toBe(false);
});

it('scopes session preferences by owner and resets changed rows', () => {
  const ui = mountGrid(960);
  fireEvent.click(screen.getByRole('button', { name: 'Expand exercise' }));
  fireEvent.click(screen.getByRole('button', { name: 'Expand body composition' }));
  ui.unmount();
  const restored = mountGrid(960);
  expect(restored.ratio('weight', 'activity')).toEqual([1, 2]);
  expect(screen.getByLabelText('composition')).toBeTruthy();
  restored.update({ owner: 'bob' });
  expect(restored.ratio('weight', 'activity')).toEqual([2, 1]);
  expect(screen.queryByLabelText('composition')).toBeNull();
  const rows = tab.rows.map(row => row.swapWidths ? { ...row, widths: [1, 2] } : row);
  restored.update({ owner: 'alice', tab: { ...tab, rows } });
  expect(restored.ratio('weight', 'activity')).toEqual([1, 2]);
  expect(screen.getByLabelText('composition')).toBeTruthy();
});

it('distinguishes opening a collapsed exercise from widening its chart', () => {
  const onFramesChange = vi.fn();
  mountGrid(1360, { tab: { ...tab, tiles: { ...tab.tiles, activity: {
    type: 'exercise', collapsible: true, collapsed: true,
  } } }, onFramesChange });
  fireEvent.click(screen.getByRole('button', { name: 'Widen exercise' }));
  fireEvent.click(screen.getByRole('button', { name: 'Expand exercise' }));
  expect(onFramesChange.mock.calls.at(-1)[0].activity).toEqual({ wide: true, compact: false });
});

it('reads collapse state saved by the original Health grid', () => {
  const id = 'composition';
  const key = JSON.stringify(['health-dashboard', 'alice', tab.id, id,
    tab.rows.find(row => row.tiles.includes(id)), tab.phone?.find(row => row.tiles.includes(id)), tab.tiles[id]]);
  sessionStorage.setItem(key, 'true');
  mountGrid(960);
  expect(screen.getByLabelText(id)).toBeTruthy();
});
