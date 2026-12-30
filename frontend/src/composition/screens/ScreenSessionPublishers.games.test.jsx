import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

vi.mock('../../services/WebSocketService.js', () => ({ wsService: { send: vi.fn() } }));
const gameRuntimes = vi.fn();
const sendKeptSaves = vi.fn();
vi.mock('../../../../__app_modules/games/emulator/browser/runtimes.mjs', () => ({ gameRuntimes: () => gameRuntimes(), sendKeptSaves: () => sendKeptSaves() }));

import { wsService } from '../../services/WebSocketService.js';
import { SCREEN_COMMAND_CAPABILITIES } from '../../../../__capabilities/screen-host/browser/commands/screenCapabilities.js';
import { getActionBus } from '../../../../__capabilities/screen-host/browser/input/ActionBus.js';
import { ScreenSessionPublishers } from './ScreenSessionPublishers.jsx';

const wsConfig = { commands: true, guardrails: { device: 'den-tv' } };
const beats = () => wsService.send.mock.calls.map(([frame]) => frame).filter((frame) => frame.topic === 'command-handler-presence:den-tv');
const settled = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });

beforeEach(() => { wsService.send.mockClear(); gameRuntimes.mockReset(); sendKeptSaves.mockReset(); });
afterEach(cleanup);

describe('the games a screen says it runs', () => {
  it('says none at first, then what the library answers, once, without going away in between', async () => {
    let answer;
    gameRuntimes.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const view = render(<ScreenSessionPublishers wsConfig={wsConfig} />);
    await settled();
    expect(beats().map(({ online, capabilities }) => [online, capabilities.games])).toEqual([[true, []]]);
    answer(['gb:web', 'gbc:web']);
    await settled();
    view.rerender(<ScreenSessionPublishers wsConfig={{ ...wsConfig }} />);
    await settled();
    expect(beats().map(({ online, capabilities }) => [online, capabilities.games])).toEqual([[true, []], [true, ['gb:web', 'gbc:web']]]);
    expect(beats()[1].capabilities).toEqual({ ...SCREEN_COMMAND_CAPABILITIES, games: ['gb:web', 'gbc:web'] });
    expect(gameRuntimes).toHaveBeenCalledTimes(1);
    // Saves this screen could not hand over before its page was loaded again.
    expect(sendKeptSaves).toHaveBeenCalledTimes(1);
  });

  it('answers a command that was under way when the words came', async () => {
    let answer;
    gameRuntimes.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    render(<ScreenSessionPublishers wsConfig={wsConfig} />);
    const op = { op: 'play-now', contentId: 'plex:1', commandId: 'c1' };
    getActionBus().emit('media:queue-op-applied', op);
    answer(['gb:web']);
    await settled();
    // A repeat is still known, so it is answered once.
    getActionBus().emit('media:queue-op-applied', op);
    expect(wsService.send.mock.calls.filter(([frame]) => frame.topic === 'device-ack')).toHaveLength(1);
  });

  it('says nothing more where no game runs', async () => {
    gameRuntimes.mockResolvedValue([]);
    render(<ScreenSessionPublishers wsConfig={wsConfig} />);
    await settled();
    expect(beats()).toHaveLength(1);
  });

  it('asks nothing on a screen that takes no commands', async () => {
    render(<ScreenSessionPublishers wsConfig={{ publishState: true, guardrails: { device: 'den-tv' } }} />);
    await settled();
    expect(gameRuntimes).not.toHaveBeenCalled();
  });
});
