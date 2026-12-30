import React from 'react';
import { render, renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../frontend/src/lib/logging/Logger.js', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { default: () => ({ child: () => log }) };
});
vi.mock('../publishers/DeviceStatePublisher.jsx', () => ({
  DeviceStatePublisher: ({ deviceId }) => <i data-testid="state-publisher" data-device={deviceId} />,
}));

import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { buildCommandEnvelope } from '@shared-contracts/media/envelopes.mjs';
import { HOMELINE_TOPIC, SCREEN_COMMAND_TOPIC } from '@shared-contracts/media/topics.mjs';
import { normalizeCapabilities } from '@shared-contracts/media/capabilities.mjs';
import { DeviceCommandReceiver, useDeviceCommandReceiver, deriveCapabilities, handlerFor, createAckSender } from './DeviceCommandReceiver.jsx';

const DEVICE = 'kiosk-1';
const onWire = (topic, command, targetDevice = DEVICE) => ({ timestamp: Date.now(), ...buildCommandEnvelope({ targetDevice, ...command }), topic });
const frames = (send, topic) => send.mock.calls.map(([frame]) => frame).filter((frame) => frame?.topic === topic);
const acks = (send) => frames(send, 'device-ack');
const transport = (commandId, action, extra = {}) => ({ command: 'transport', commandId, params: { action, ...extra } });

describe('DeviceCommandReceiver', () => {
  let send;
  beforeEach(() => {
    vi.spyOn(wsService, 'connect').mockImplementation(() => {});
    send = vi.spyOn(wsService, 'send').mockImplementation(() => true);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  const mount = (handlers, options = {}) => renderHook(() => useDeviceCommandReceiver({ deviceId: DEVICE, handlers, ...options }));

  describe('what it advertises is what it handles', () => {
    it('derives one list per group from the keys of the handler table', () => {
      const play = vi.fn();
      expect(deriveCapabilities({
        transport: { play, pause: play }, config: { volume: play }, input: { home: play }, load: { 'play-now': play },
        other: { system: play }, queue: { remove: 'not a function' },
      })).toEqual({ transport: ['play', 'pause'], queue: [], config: ['volume'], input: ['home'], load: ['play-now'], reading: [], games: [] });
      expect(deriveCapabilities({ reading: { turn: play, zoom: play, fit: 'not a function' } }).reading).toEqual(['turn', 'zoom']);
      expect(handlerFor(['a', 'b'], play)).toEqual({ a: play, b: play });
    });

    it('sends the derived list on every beat, as the table is then, and nothing on the offline frame', () => {
      vi.useFakeTimers();
      const play = vi.fn();
      const table = { transport: { play } };
      const { unmount, rerender } = renderHook(({ handlers }) => useDeviceCommandReceiver({ deviceId: DEVICE, handlers }), { initialProps: { handlers: table } });
      const beacons = () => frames(send, `command-handler-presence:${DEVICE}`);
      expect(beacons()[0]).toMatchObject({ online: true, capabilities: { transport: ['play'], queue: [], config: [], input: [], load: [] } });
      rerender({ handlers: { transport: { play, pause: play }, input: { home: play } } });
      vi.advanceTimersByTime(10_000);
      expect(beacons()[1].capabilities).toEqual({ transport: ['play', 'pause'], queue: [], config: [], input: ['home'], load: [], reading: [], games: [] });
      expect(normalizeCapabilities(beacons()[1].capabilities)).toEqual(beacons()[1].capabilities);
      unmount();
      expect(beacons().at(-1).online).toBe(false);
      expect(beacons().at(-1)).not.toHaveProperty('capabilities');
      vi.useRealTimers();
    });

    it('a table with no words says none (unknown), never an empty set', () => {
      const { unmount } = mount({});
      expect(frames(send, `command-handler-presence:${DEVICE}`)[0]).not.toHaveProperty('capabilities');
      unmount();
    });
  });

  describe('what it hears', () => {
    it('asks the server for the exact topics screen:<id> and (the shim) homeline:<id>, and nothing wider', () => {
      const sent = [];
      vi.spyOn(wsService, 'sendEphemeral').mockImplementation((frame) => { sent.push(frame); return true; });
      const was = { connected: wsService.connected, ws: wsService.ws, synced: wsService._syncedTopics };
      wsService.connected = true; wsService.ws = { readyState: WebSocket.OPEN }; wsService._syncedTopics = new Set();
      try {
        const { unmount } = mount({ transport: { play: vi.fn() } });
        const topics = sent.filter((f) => f.action === 'subscribe').flatMap((f) => f.topics);
        expect(topics.sort()).toEqual([HOMELINE_TOPIC(DEVICE), SCREEN_COMMAND_TOPIC(DEVICE)].sort());
        expect(topics).not.toContain('*');
        unmount();
      } finally {
        wsService.connected = was.connected; wsService.ws = was.ws; wsService._syncedTopics = was.synced;
      }
    });

    it('hears screen:<id>, the homeline shim and any extra topic it is given, and nothing else', () => {
      const play = vi.fn();
      const { unmount } = mount({ transport: { play } }, { topics: [HOMELINE_TOPIC(DEVICE)] });
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), transport('a', 'play')));
      wsService._dispatch(onWire(HOMELINE_TOPIC(DEVICE), transport('b', 'play')));
      wsService._dispatch(onWire('screen:other', transport('c', 'play')));
      wsService._dispatch(onWire('office', transport('d', 'play')));
      expect(play.mock.calls.map(([env]) => env.commandId)).toEqual(['a', 'b']);
      unmount();
    });

    it('hears the configured topics it is given, and no other', () => {
      const play = vi.fn();
      const { unmount } = mount({ transport: { play } }, { topics: ['screen-topic-x'] });
      wsService._dispatch(onWire('screen-topic-x', transport('w', 'play')));
      wsService._dispatch(onWire('other-topic', transport('v', 'play')));
      expect(play.mock.calls.map(([env]) => env.commandId)).toEqual(['w']);
      unmount();
    });

    it('hears nothing when disabled, nothing from another device, nothing that is not an envelope', () => {
      const play = vi.fn();
      const off = mount({ transport: { play } }, { enabled: false });
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), transport('x', 'play')));
      off.unmount();
      const { unmount } = mount({ transport: { play } });
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), transport('y', 'play'), 'someone-else'));
      wsService._dispatch({ topic: SCREEN_COMMAND_TOPIC(DEVICE), type: 'progress' });
      wsService._dispatch({ topic: SCREEN_COMMAND_TOPIC(DEVICE), type: 'command', command: 'transport', params: { action: 'play' } });
      expect(play).not.toHaveBeenCalled();
      expect(frames(send, `command-handler-presence:${DEVICE}`).filter((f) => f.online)).toHaveLength(1);
      unmount();
    });

    it('a surface\'s own addressing rule replaces the default', () => {
      const play = vi.fn();
      const { unmount } = mount({ transport: { play } }, { accept: (env) => env.targetDevice === 'alias' });
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), transport('p', 'play'), 'alias'));
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), transport('q', 'play')));
      expect(play).toHaveBeenCalledTimes(1);
      unmount();
    });
  });

  describe('what it does with a command', () => {
    it('runs a command once per commandId, however many topics it came on', () => {
      const play = vi.fn();
      const { unmount } = mount({ transport: { play } }, { topics: [HOMELINE_TOPIC(DEVICE)] });
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), transport('same', 'play')));
      wsService._dispatch(onWire(HOMELINE_TOPIC(DEVICE), transport('same', 'play')));
      expect(play).toHaveBeenCalledTimes(1);
      unmount();
    });

    it('refuses a command outside its table at once with UNSUPPORTED, running nothing', () => {
      const play = vi.fn();
      const { unmount } = mount({ transport: { play } });
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), transport('r-1', 'skipNext')));
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'queue', commandId: 'r-2', params: { op: 'clear' } }));
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'system', commandId: 'r-3', params: { action: 'reload' } }));
      expect(play).not.toHaveBeenCalled();
      expect(acks(send).map((a) => [a.commandId, a.ok, a.code, a.deviceId])).toEqual([
        ['r-1', false, 'UNSUPPORTED', DEVICE], ['r-2', false, 'UNSUPPORTED', DEVICE], ['r-3', false, 'UNSUPPORTED', DEVICE],
      ]);
      expect(acks(send)[2].error).toContain('"system"');
      unmount();
    });

    it('a surface may word its refusals, and is told of each', () => {
      const onRefused = vi.fn();
      const { unmount } = mount({}, { refusal: () => ({ code: 'UNSUPPORTED', error: 'not here' }), onRefused });
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), transport('r-4', 'play')));
      expect(acks(send)).toEqual([expect.objectContaining({ commandId: 'r-4', error: 'not here' })]);
      expect(onRefused).toHaveBeenCalledWith(expect.objectContaining({ commandId: 'r-4' }), { code: 'UNSUPPORTED', error: 'not here' });
      unmount();
    });

    it('routes the commands the contract does not list to the other table', () => {
      const system = vi.fn();
      const { unmount } = mount({ other: { system } });
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'system', commandId: 's-1', params: { action: 'sleep' } }));
      expect(system).toHaveBeenCalledWith(expect.objectContaining({ commandId: 's-1' }), expect.objectContaining({ group: null, word: 'system' }));
      expect(acks(send)).toEqual([]);
      unmount();
    });

    it('a handler answers through ctx.ack, by receipt or by outcome', () => {
      const { unmount } = mount({ transport: { play: (_env, ctx) => ctx.ack({ ok: true, appliedAs: 'x' }) } });
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), transport('k-1', 'play')));
      expect(acks(send)).toEqual([expect.objectContaining({ commandId: 'k-1', ok: true, appliedAs: 'x' })]);
      unmount();
    });

    it('acks what a handler returns, or what its promise resolves to, unless it already answered', async () => {
      const { unmount } = mount({ transport: {
        play: () => ({ ok: false, code: 'GOVERNED', error: 'locked' }),
        pause: () => Promise.resolve({ ok: true }),
        stop: (_env, ctx) => { ctx.ack({ ok: true }); return { ok: false, code: 'LATE' }; },
        rate: () => undefined,
      } });
      for (const [id, action] of [['v-1', 'play'], ['v-2', 'pause'], ['v-3', 'stop'], ['v-4', 'rate']]) {
        wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), transport(id, action, action === 'rate' ? { value: 1.5 } : {})));
      }
      await waitFor(() => expect(acks(send)).toHaveLength(3));
      expect(acks(send).map((a) => [a.commandId, a.ok, a.code])).toEqual([['v-1', false, 'GOVERNED'], ['v-3', true, undefined], ['v-2', true, undefined]]);
    });

    it('a handler that throws, or whose promise rejects, still answers COMMAND_FAILED, once', async () => {
      const { unmount } = mount({ transport: { play: () => { throw new Error('boom'); }, pause: () => Promise.reject(new Error('later')) } },
        { failureMessage: (e) => `kiosk said: ${e}` });
      expect(() => wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), transport('f-1', 'play')))).not.toThrow();
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), transport('f-2', 'pause')));
      await waitFor(() => expect(acks(send)).toHaveLength(2));
      expect(acks(send).map((a) => [a.commandId, a.code, a.error])).toEqual([['f-1', 'COMMAND_FAILED', 'kiosk said: boom'], ['f-2', 'COMMAND_FAILED', 'kiosk said: later']]);
      unmount();
    });

    it('a handler that throws after answering is not answered twice', () => {
      const { unmount } = mount({ transport: { play: (_env, ctx) => { ctx.ack({ ok: true }); throw new Error('after'); } } });
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), transport('t-1', 'play')));
      expect(acks(send)).toHaveLength(1);
      unmount();
    });

    it('with no identity it answers nothing and announces nothing, and hears nothing (a screen without a device id)', () => {
      const play = vi.fn();
      const { unmount } = renderHook(() => useDeviceCommandReceiver({ deviceId: null, handlers: { transport: { play } } }));
      const { targetDevice: _none, ...untargeted } = onWire('office', transport('n-1', 'play'));
      wsService._dispatch(untargeted);
      expect(play).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      unmount();
    });
  });

  describe('createAckSender', () => {
    it('answers a command id once inside the window and again after it', () => {
      let now = 0;
      const out = [];
      const sender = createAckSender({ deviceId: DEVICE, send: (f) => out.push(f), ttlMs: 1000, now: () => now });
      expect(sender.ack('a', { ok: true })).toBe(true);
      expect(sender.ack('a', { ok: true })).toBe(false);
      now = 1500;
      expect(sender.ack('a', { ok: true })).toBe(true);
      expect(sender.ack('', { ok: true })).toBe(false);
      expect(out).toHaveLength(2);
    });
  });

  describe('mounted with the state publisher', () => {
    it('the component mounts the receiver and the state publisher for the same device', () => {
      const play = vi.fn();
      const { getByTestId, unmount } = render(<DeviceCommandReceiver deviceId={DEVICE} handlers={{ transport: { play } }} />);
      expect(getByTestId('state-publisher').dataset.device).toBe(DEVICE);
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), transport('m-1', 'play')));
      expect(play).toHaveBeenCalledTimes(1);
      expect(frames(send, `command-handler-presence:${DEVICE}`)[0].online).toBe(true);
      unmount();
    });

    it('takes the surface\'s own publisher, or none', () => {
      const own = render(<DeviceCommandReceiver deviceId={DEVICE} handlers={{}} state={<b data-testid="own" />} />);
      expect(own.getByTestId('own')).toBeTruthy();
      expect(own.queryByTestId('state-publisher')).toBeNull();
      own.unmount();
      const none = render(<DeviceCommandReceiver deviceId={DEVICE} handlers={{}} state={false} />);
      expect(none.queryByTestId('state-publisher')).toBeNull();
      none.unmount();
    });

    it('with no deviceId it mounts neither', () => {
      const none = render(<DeviceCommandReceiver deviceId={null} handlers={{}} />);
      expect(none.queryByTestId('state-publisher')).toBeNull();
      none.unmount();
    });
  });

  // Protocol step 6: every command goes on screen:<id>. Receivers still take a command on homeline:<id> for ONE release
  // (a screen can reload onto this bundle before the server is replaced, or after a rollback), and ignore the
  // wake-progress frames that topic carries now. Removing the shim means deleting LEGACY_COMMAND_TOPIC; this block goes with it.
  describe('compatibility shim: the old command topic (remove next release)', () => {
    it('takes a load on homeline:<id> exactly as on screen:<id>, and answers it once', () => {
      const load = vi.fn(() => ({ ok: true }));
      const { unmount } = mount({ load: { 'play-now': load } });
      const queue = (commandId) => ({ command: 'queue', commandId, params: { op: 'play-now', contentId: 'plex:1' } });
      wsService._dispatch(onWire(HOMELINE_TOPIC(DEVICE), queue('old')));
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), queue('new')));
      expect(load.mock.calls.map(([env]) => env.commandId)).toEqual(['old', 'new']);
      expect(acks(send).map((a) => [a.commandId, a.ok])).toEqual([['old', true], ['new', true]]);
      unmount();
    });

    it('a command seen on both topics runs once', () => {
      const load = vi.fn(() => ({ ok: true }));
      const { unmount } = mount({ load: { 'play-now': load } });
      const queue = { command: 'queue', commandId: 'both', params: { op: 'play-now', contentId: 'plex:1' } };
      wsService._dispatch(onWire(HOMELINE_TOPIC(DEVICE), queue));
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), queue));
      expect(load).toHaveBeenCalledTimes(1);
      unmount();
    });

    it('ignores wake-progress on homeline:<id>: not a command, nothing runs, nothing is answered', () => {
      const handler = vi.fn(() => ({ ok: true }));
      const { unmount } = mount({ load: { 'play-now': handler }, transport: { play: handler } });
      wsService._dispatch({ topic: HOMELINE_TOPIC(DEVICE), type: 'wake-progress', deviceId: DEVICE, dispatchId: 'd-1', step: 'load', status: 'done' });
      expect(handler).not.toHaveBeenCalled();
      expect(acks(send)).toHaveLength(0);
      unmount();
    });
  });

});
