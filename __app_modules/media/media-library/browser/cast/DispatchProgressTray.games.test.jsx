import React from 'react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const { retry, replace, removeDispatch } = vi.hoisted(() => ({ retry: vi.fn(), replace: vi.fn(), removeDispatch: vi.fn() }));
const dispatches = new Map();
const devices = [{ id: 'den-tv', name: 'Den TV', content_control: {} }, { id: 'office-tv', name: 'Office TV', content_control: {} }, { id: 'hall-tv', name: 'Hall TV', content_control: {} }];
const byId = new Map([['fleet:den-tv', { capabilities: { games: ['gb:web'] } }], ['fleet:office-tv', { capabilities: { games: ['gb:web'] } }]]);
vi.mock('./useDispatch.js', () => ({ useDispatch: () => ({ dispatches, retry, replace, removeDispatch, sendElsewhere: vi.fn() }) }));
vi.mock('../fleet/useDevice.js', () => ({ useDevice: (id) => ({ device: devices.find((d) => d.id === id) }) }));
vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => ({ push: vi.fn() }) }));
vi.mock('../fleet/useFleetContext.js', () => ({ useFleetContext: () => ({ devices, registry: { byId } }) }));

import { DispatchProgressTray } from './DispatchProgressTray.jsx';

const show = (more, props) => {
  dispatches.set('g', { attemptId: 'g', dispatchId: 'g', targetId: 'den-tv', deviceId: 'den-tv', distance: 'far', kind: 'play', contentId: 'retroarch:gb/sample-game',
    item: { contentId: 'retroarch:gb/sample-game', title: 'Sample Game' }, title: 'Sample Game', status: 'failed', steps: [], failedStep: 'load', ...more });
  render(<MantineProvider><DispatchProgressTray {...props} /></MantineProvider>);
};
beforeEach(() => { vi.clearAllMocks(); dispatches.clear(); });

describe('a game that was refused', () => {
  it('is said in the server’s words, not as a step', () => {
    show({ code: 'OUTSIDE_SCHEDULE', said: 'Games are not allowed on this screen right now' });
    expect(screen.getByText('Couldn\'t play Sample Game on Den TV')).toBeTruthy();
    expect(screen.getByText('Games are not allowed on this screen right now')).toBeTruthy();
    expect(screen.queryByText(/Stopped while/)).toBeNull();
  });

  it('asks before it replaces, with one button that does', () => {
    show({ code: 'SCREEN_BUSY', said: 'The screen is showing A film. Replace it?' });
    expect(screen.queryByTestId('dispatch-retry-g')).toBeNull();
    fireEvent.click(screen.getByTestId('dispatch-replace-g'));
    expect(replace).toHaveBeenCalledWith('g');
  });

  it('offers only the other screens that run games', () => {
    show({ code: 'OUTSIDE_SCHEDULE', said: 'No' });
    fireEvent.click(screen.getByTestId('dispatch-elsewhere-g'));
    expect(screen.getByTestId('dispatch-elsewhere-to-office-tv')).toBeTruthy();
    expect(screen.queryByTestId('dispatch-elsewhere-to-hall-tv')).toBeNull();
  });

  it.each(['UNSUPPORTED', 'PLAYER_UNKNOWN', 'PLAYER_NOT_YOURS', 'GAME_OWNED', 'BAD_START', 'CONTENT_NOT_FOUND', 'NO_COPY'])('%s: the same try gets the same answer, so there is no Retry', (code) => {
    show({ code, said: 'No' });
    expect(screen.queryByTestId('dispatch-retry-g')).toBeNull();
    expect(screen.getByTestId('dispatch-dismiss-g')).toBeTruthy();
  });

  it.each(['GAME_OPENING', 'SCHEDULE_UNREADABLE', 'CORE_FAILED', 'SAVE_UNREADABLE', 'PLAY_TIME_NEEDED', 'NOT_ELIGIBLE', 'OUTSIDE_SCHEDULE', 'ROM_REFUSED',
    'SUPERVISION_APPROVAL_REQUIRED', 'SUPERVISION_ENFORCEMENT_UNAVAILABLE', 'SUPERVISION_BLOCKED'])('%s can go better the next time: Retry', (code) => {
    show({ code, said: 'Try again in a moment' });
    fireEvent.click(screen.getByTestId('dispatch-retry-g'));
    expect(retry).toHaveBeenCalledWith('g');
  });

  it('a refusal about the player is the same on every screen, so no other screen is offered', () => {
    show({ code: 'PLAYER_NOT_YOURS', said: 'You can only start your own game, or your child\'s' });
    expect(screen.queryByTestId('dispatch-elsewhere-g')).toBeNull();
  });

  it('is also said on a page that covers the tray, alone and without a second announcement', () => {
    dispatches.set('other', { attemptId: 'other', targetId: 'office-tv', distance: 'far', kind: 'play', item: { title: 'A film' }, status: 'running', steps: [] });
    show({ code: 'OUTSIDE_SCHEDULE', said: 'No' }, { failedOnly: true });
    expect(screen.getByTestId('dispatch-row-g')).toBeTruthy();
    expect(screen.queryByTestId('dispatch-row-other')).toBeNull();
    expect(screen.queryByTestId('media-outcome-announcer')).toBeNull();
  });
});
