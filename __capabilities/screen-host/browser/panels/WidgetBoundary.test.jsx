import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PanelRenderer } from './PanelRenderer.jsx';

const state = vi.hoisted(() => ({ broken: true, error: vi.fn() }));
vi.mock('../../../../frontend/src/lib/logging/Logger.js', () => {
  const logger = { error: state.error, warn() {}, info() {}, debug() {}, child: () => logger };
  return { default: () => logger, getLogger: () => logger };
});
vi.mock('../widgets/registry.js', () => {
  const widgets = {
    chart: () => { if (state.broken) throw new ReferenceError('unit is not defined'); return <p>Chart</p>; },
    clock: () => <p>Clock</p>,
  };
  return { getWidgetRegistry: () => ({ get: (name) => widgets[name], getMeta: () => ({ requires: [], optional: [] }) }) };
});

const node = { children: [{ children: [{ widget: 'chart', grow: 1 }, { widget: 'clock' }] }] };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  state.broken = true;
  state.error.mockClear();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('keeps the rest of the screen when one widget crashes, and names it in the log', () => {
  const { container } = render(<PanelRenderer node={node} />);
  expect(screen.getByText('Clock')).toBeTruthy();
  // The crashed widget keeps its place, so nothing else moves.
  expect(container.querySelectorAll('.screen-widget')).toHaveLength(2);
  expect(state.error).toHaveBeenCalledWith('screen.widget.crashed',
    expect.objectContaining({ widget: 'chart', message: 'unit is not defined' }));
});

it('tries the widget again after a minute', () => {
  render(<PanelRenderer node={node} />);
  state.broken = false;
  act(() => vi.advanceTimersByTime(60_000));
  expect(screen.getByText('Chart')).toBeTruthy();
});

it('stops trying when the screen is gone', () => {
  const { unmount } = render(<PanelRenderer node={node} />);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it('gives new content in the same place its chance at once', () => {
  const place = (child) => ({ children: [{ children: [{ id: 'same', ...child }] }] });
  const { rerender } = render(<PanelRenderer node={place({ widget: 'chart', props: { day: 1 } })} />);
  rerender(<PanelRenderer node={place({ widget: 'clock' })} />);
  expect(screen.getByText('Clock')).toBeTruthy();
  rerender(<PanelRenderer node={place({ widget: 'chart', props: { day: 1 } })} />);
  state.broken = false;
  rerender(<PanelRenderer node={place({ widget: 'chart', props: { day: 2 } })} />);
  expect(screen.getByText('Chart')).toBeTruthy();
});
