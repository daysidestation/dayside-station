import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

const link = vi.hoisted(() => ({ listeners: new Set(), say(connected) { for (const listener of link.listeners) listener({ connected }); } }));
vi.mock('../../services/WebSocketService.js', () => ({ wsService: { send: vi.fn(),
  onStatusChange: (listener) => { link.listeners.add(listener); listener({ connected: true }); return () => link.listeners.delete(listener); } } }));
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

  describe('when the library could not be read', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    const pass = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const games = () => beats().at(-1).capabilities.games;

    it('asks again, each time after a longer pause, until it knows', async () => {
      gameRuntimes.mockResolvedValue(null);
      render(<ScreenSessionPublishers wsConfig={wsConfig} />);
      await pass(100);
      expect(gameRuntimes).toHaveBeenCalledTimes(1);
      await pass(5_000);
      expect(gameRuntimes).toHaveBeenCalledTimes(2);
      await pass(5_000);
      expect(gameRuntimes).toHaveBeenCalledTimes(2);
      gameRuntimes.mockResolvedValue(['gb:web']);
      await pass(5_000);
      expect(gameRuntimes).toHaveBeenCalledTimes(3);
      expect(games()).toEqual(['gb:web']);
      await pass(3_600_000);
      expect(gameRuntimes).toHaveBeenCalledTimes(3);
      expect(sendKeptSaves).toHaveBeenCalledTimes(1);
    });

    it('never waits longer than five minutes', async () => {
      gameRuntimes.mockResolvedValue(null);
      render(<ScreenSessionPublishers wsConfig={wsConfig} />);
      await pass(3_600_000);
      const before = gameRuntimes.mock.calls.length;
      await pass(300_000);
      expect(gameRuntimes).toHaveBeenCalledTimes(before + 1);
    });

    it('asks at once when the connection comes back, and not when it only goes', async () => {
      gameRuntimes.mockResolvedValue(null);
      render(<ScreenSessionPublishers wsConfig={wsConfig} />);
      await pass(100);
      link.say(false);
      await pass(100);
      expect(gameRuntimes).toHaveBeenCalledTimes(1);
      gameRuntimes.mockResolvedValue(['gb:web']);
      link.say(true);
      await pass(100);
      expect(games()).toEqual(['gb:web']);
      link.say(false); link.say(true);
      await pass(3_600_000);
      expect(gameRuntimes).toHaveBeenCalledTimes(2);
    });

    it('stops with its page', async () => {
      gameRuntimes.mockResolvedValue(null);
      const view = render(<ScreenSessionPublishers wsConfig={wsConfig} />);
      await pass(100);
      view.unmount();
      await pass(3_600_000);
      expect(gameRuntimes).toHaveBeenCalledTimes(1);
      expect(link.listeners.size).toBe(0);
    });
  });

  it('asks nothing on a screen that takes no commands', async () => {
    render(<ScreenSessionPublishers wsConfig={{ publishState: true, guardrails: { device: 'den-tv' } }} />);
    await settled();
    expect(gameRuntimes).not.toHaveBeenCalled();
  });
});
