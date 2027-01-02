import React from 'react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

const { push, retry, removeDispatch, sendToScreen } = vi.hoisted(() => ({
  push: vi.fn(),
  retry: vi.fn(),
  removeDispatch: vi.fn(),
  sendToScreen: vi.fn(),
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
  useDispatch: () => ({ dispatches, retry, removeDispatch, sendToScreen }),
}));
vi.mock("../fleet/useDevice.js", () => ({
  useDevice: (id) => ({ device: { id, name: id === 'livingroom-tv' ? 'Living Room TV' : 'Office TV' } }),
}));
vi.mock("../shell/NavProvider.jsx", () => ({ useNav: () => ({ push }) }));
const api = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
vi.mock('../../../../../frontend/src/lib/api.mjs', async (original) => ({ ...(await original()), DaysideAPI: api }));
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

  it("offers the device's other screens when the one a send meant did not come on", () => {
    dispatches.clear();
    dispatches.set('d-wall', {
      dispatchId: 'd-wall', deviceId: 'office-tv', contentId: 'plex:3', title: 'Arrival', mode: 'fork', status: 'failed',
      steps: [], playback: null, error: 'Wall did not turn on', failedStep: 'power',
      screen: { id: 'wall', name: 'Wall' }, otherScreens: [{ id: 'desk', name: 'Desk' }],
    });
    render(<MantineProvider><DispatchProgressTray /></MantineProvider>);
    fireEvent.click(screen.getByTestId('dispatch-screen-d-wall-desk'));
    expect(screen.getByTestId('dispatch-screen-d-wall-desk')).toHaveTextContent('Play on Desk');
    expect(sendToScreen).toHaveBeenCalledWith('d-wall', 'desk');
    expect(removeDispatch).toHaveBeenCalledWith('d-wall');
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
  describe('what Stop all left on', () => {
    const run = (id, title) => ({ id, schema: 'game.session', version: 1, label: title, primary: true, payload: { gameId: `gb/${id}`, title },
      contexts: [{ schema: 'controls', version: 1, payload: { activityId: id, items: [{ id: 'save-and-stop', label: 'Save and stop', confirm: true, saves: true }] } }] });
    const on = (...activities) => ({ status: { reachable: true }, activities });
    const left = (id, name, activityId, title) => ({ id, deviceId: id, name, title, activityId, contentId: `gb/${activityId}` });
    const [A, B] = [left('office-tv', 'Office TV', 'a', 'Game A'), left('den-tv', 'Den TV', 'b', 'Game B')];
    const row = (...games) => dispatches.set('stop-1', { attemptId: 'stop-1', targetId: 'local', distance: 'here', kind: 'stopAll', phase: 'confirmed', item: {},
      command: { copy: { primary: 'Stopped 1 screen', secondary: 'Attic TV' }, left: games } });
    const tray = () => within(screen.getByTestId('dispatch-tray'));
    const draw = () => render(<MantineProvider><DispatchProgressTray /></MantineProvider>);
    const names = () => tray().getAllByRole('button').map((button) => button.getAttribute('aria-label'));
    beforeEach(() => { vi.useFakeTimers(); dispatches.clear(); });
    afterEach(() => { vi.useRealTimers(); Object.assign(house, { activities: new Map(), store: undefined }); });

    it('is named, each with its own way to end it, and the row stays while one is on', () => {
      house.activities = new Map([['office-tv', on(run('a', 'Game A'))]]);
      row(A);
      const view = draw();
      expect(tray().getByText('Left on: Game A on Office TV')).toBeTruthy();
      expect(names()).toEqual(['Dismiss', 'Save and stop: Game A on Office TV']);
      expect(screen.getByTestId('media-outcome-announcer').textContent).toContain('Left on: Game A on Office TV');
      vi.advanceTimersByTime(60_000);
      expect(removeDispatch).not.toHaveBeenCalled();
      house.activities = new Map([['office-tv', on()]]);
      view.rerender(<MantineProvider><DispatchProgressTray /></MantineProvider>);
      expect(tray().queryByText(/Left on/)).toBeNull();
      vi.advanceTimersByTime(10_000);
      expect(removeDispatch).toHaveBeenCalledWith('stop-1');
    });

    it('offers nothing for another game that has begun there since, though the row stays for the other one', async () => {
      house.activities = new Map([['office-tv', on(run('a', 'Game A'))], ['den-tv', on(run('b', 'Game B'))]]);
      row(A, B);
      const view = draw();
      // Asked, not yet answered: the question goes with its game.
      fireEvent.click(tray().getByRole('button', { name: 'Save and stop: Game A on Office TV' }));
      expect(tray().getByRole('button', { name: 'Yes, save and stop: Game A on Office TV' })).toBeTruthy();
      house.activities = new Map([['office-tv', on(run('c', 'Game C'))], ['den-tv', on(run('b', 'Game B'))]]);
      view.rerender(<MantineProvider><DispatchProgressTray /></MantineProvider>);
      expect(names()).toEqual(['Dismiss', 'Save and stop: Game B on Den TV']);
      expect(tray().queryByText(/Office TV/)).toBeNull();
      fireEvent.click(tray().getByRole('button', { name: 'Save and stop: Game B on Den TV' }));
      fireEvent.click(tray().getByRole('button', { name: 'Yes, save and stop: Game B on Den TV' }));
      expect(api).toHaveBeenCalledWith('api/v1/device/den-tv/activity-control', expect.objectContaining({ activityId: 'b', action: 'save-and-stop', confirmed: true }), 'POST');
      await vi.runAllTimersAsync();
    });

    it.each([['ended', { state: 'idle', currentItem: null }], ['given way to another', { state: 'playing', currentItem: { contentId: 'retroarch:gb/c', title: 'Game C' } }]])(
      'without a word of its activity, goes when the game has %s', (_what, next) => {
        let snapshot = { state: 'playing', currentItem: { contentId: 'retroarch:gb/a', title: 'Game A' } };
        house.store = { subscribeAll: () => () => {}, getAll: () => snapshot, getEntry: () => ({ snapshot }) };
        row({ ...A, activityId: null, contentId: 'retroarch:gb/a' });
        const view = draw();
        expect(tray().getByText('Left on: Game A on Office TV')).toBeTruthy();
        vi.advanceTimersByTime(60_000);
        expect(removeDispatch).not.toHaveBeenCalled();
        snapshot = next;
        view.rerender(<MantineProvider><DispatchProgressTray /></MantineProvider>);
        expect(tray().queryByText(/Left on/)).toBeNull();
        vi.advanceTimersByTime(10_000);
        expect(removeDispatch).toHaveBeenCalledWith('stop-1');
      });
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
    expect(push).toHaveBeenCalledWith('device', { deviceId: 'office-tv' });
    expect(removeDispatch).toHaveBeenCalledWith('confirmed-office');
    expect(push).toHaveBeenCalledTimes(1);
    expect(removeDispatch).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('dispatch-remote-confirmed-living')).toBeInTheDocument();
  });
});
