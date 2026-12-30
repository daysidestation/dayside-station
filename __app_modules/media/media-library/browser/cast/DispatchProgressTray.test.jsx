import React from 'react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

const { push, retry, removeDispatch } = vi.hoisted(() => ({
  push: vi.fn(),
  retry: vi.fn(),
  removeDispatch: vi.fn(),
}));
const dispatches = new Map();

function addFailedDispatches() {
  dispatches.set('d-living', {
    dispatchId: 'd-living', deviceId: 'livingroom-tv', contentId: 'plex:1', title: 'Bluey',
    mode: 'transfer', status: 'failed', steps: [], playback: null, error: 'offline', failedStep: 'power',
  });
  dispatches.set('d-office', {
    dispatchId: 'd-office', deviceId: 'office-tv', contentId: 'plex:2', title: 'Nova',
    mode: 'fork', status: 'failed', steps: [], playback: null, error: 'timeout', failedStep: 'load',
  });
}

vi.mock("./useDispatch.js", () => ({
  useDispatch: () => ({ dispatches, retry, removeDispatch }),
}));
vi.mock("../fleet/useDevice.js", () => ({
  useDevice: (id) => ({ device: { id, name: id === 'livingroom-tv' ? 'Living Room TV' : 'Office TV' } }),
}));
vi.mock("../shell/NavProvider.jsx", () => ({ useNav: () => ({ push }) }));
const house = vi.hoisted(() => ({ devices: [], activities: new Map() }));
vi.mock("../fleet/useFleetContext.js", () => ({ useFleetContext: () => house }));

import { MantineProvider } from '@mantine/core';
import { DispatchProgressTray } from "./DispatchProgressTray.jsx";

describe('DispatchProgressTray', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dispatches.clear();
    addFailedDispatches();
  });

  it('renders a confirmed Add as added, never playing', () => {
    dispatches.set('add-1', {
      dispatchId: 'add-1', deviceId: 'office', contentId: 'plex:1', title: 'Arrival',
      operation: 'add', status: 'success', outcome: 'confirmed', steps: [],
      outcomeIdentity: { queueLength: 2, queueRevision: 7 },
    });
    render(<MantineProvider><DispatchProgressTray /></MantineProvider>);
    const tray = screen.getByTestId('dispatch-tray');
    expect(within(tray).getByText(/Added Arrival to/i)).toBeTruthy();
    expect(within(tray).getByText('2nd in queue')).toBeTruthy();
    expect(screen.queryByText(/Playing on/i)).toBeNull();
  });
  it('says that a game it sent is still starting', () => {
    dispatches.set('game-1', { dispatchId: 'game-1', deviceId: 'office', contentId: 'retroarch:gb/sample-game', title: 'Sample Game', status: 'success',
      steps: [{ step: 'load', status: 'done' }, { step: 'playback', status: 'running', detail: 'Still starting' }] });
    render(<MantineProvider><DispatchProgressTray /></MantineProvider>);
    expect(screen.getByText('Still starting…')).toBeTruthy();
  });
  it('names each game that Stop all left on, with its own way to end it, and stays while one is on', () => {
    vi.useFakeTimers();
    try {
      dispatches.clear();
      const controls = { schema: 'controls', version: 1, payload: { activityId: 'game-1', items: [{ id: 'save-and-stop', label: 'Save and stop', confirm: true, saves: true }] } };
      const on = { status: { reachable: true }, activities: [{ id: 'game-1', primary: true, contexts: [controls] }] };
      house.activities = new Map([['office-tv', on]]);
      dispatches.set('stop-1', { attemptId: 'stop-1', targetId: 'local', distance: 'here', kind: 'stopAll', phase: 'confirmed', item: {},
        command: { copy: { primary: 'Stopped 1 screen', secondary: 'Den TV' }, left: [{ id: 'office-tv', name: 'Office TV', title: 'Sample Game', activityId: 'game-1' }] } });
      const view = render(<MantineProvider><DispatchProgressTray /></MantineProvider>);
      const tray = within(screen.getByTestId('dispatch-tray'));
      expect(tray.getByText('Left on: Sample Game on Office TV')).toBeTruthy();
      expect(tray.getByRole('button', { name: 'Save and stop' })).toBeTruthy();
      expect(screen.getByRole('status', { hidden: true, name: '' }).textContent).toContain('Left on: Sample Game on Office TV');
      vi.advanceTimersByTime(60_000);
      expect(removeDispatch).not.toHaveBeenCalled();
      fireEvent.click(tray.getByRole('button', { name: 'Dismiss' }));
      expect(removeDispatch).toHaveBeenCalledWith('stop-1');
      removeDispatch.mockClear();
      house.activities = new Map([['office-tv', { ...on, activities: [] }]]);
      view.rerender(<MantineProvider><DispatchProgressTray /></MantineProvider>);
      expect(tray.queryByText(/Left on/)).toBeNull();
      vi.advanceTimersByTime(10_000);
      expect(removeDispatch).toHaveBeenCalledWith('stop-1');
    } finally { vi.useRealTimers(); house.activities = new Map(); }
  });
  it('RELY.6a each failed tray row retries its own dispatchId', () => {
    render(<MantineProvider><DispatchProgressTray /></MantineProvider>);

    fireEvent.click(screen.getByTestId('dispatch-retry-d-living'));
    fireEvent.click(screen.getByTestId('dispatch-retry-d-office'));

    expect(retry).toHaveBeenNthCalledWith(1, 'd-living');
    expect(retry).toHaveBeenNthCalledWith(2, 'd-office');
  });

  it('STEER.1c routes only the selected confirmed dispatch, not another screen', () => {
    dispatches.set('confirmed-office', {
      dispatchId: 'confirmed-office', deviceId: 'office-tv',
      contentId: 'plex:2', title: 'Nova', status: 'success',
      outcome: 'confirmed', steps: [],
    });
    dispatches.set('confirmed-living', {
      dispatchId: 'confirmed-living', deviceId: 'livingroom-tv',
      contentId: 'plex:3', title: 'Bluey', status: 'success',
      outcome: 'confirmed', steps: [],
    });
    render(<MantineProvider><DispatchProgressTray /></MantineProvider>);
    const control = screen.getByTestId('dispatch-remote-confirmed-office');
    expect(control).toHaveTextContent('Steer it');
    fireEvent.click(control);
    expect(push).toHaveBeenCalledWith('peek', { deviceId: 'office-tv' });
    expect(removeDispatch).toHaveBeenCalledWith('confirmed-office');
    expect(push).toHaveBeenCalledTimes(1);
    expect(removeDispatch).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('dispatch-remote-confirmed-living')).toBeInTheDocument();
  });
});
