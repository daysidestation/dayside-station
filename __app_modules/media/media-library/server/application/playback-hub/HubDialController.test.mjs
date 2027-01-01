import { expect, it, vi } from 'vitest';
import { HubControls } from '../../domain/playback-hub/value-objects/HubControls.mjs';
import { HubDialController } from './HubDialController.mjs';

it.each([['next', 'next'], ['toggle', 'pause']])('routes a button mapped to %s on its own speaker', async (mapping, expected) => {
  const controls = HubControls.parse({
    mqtt_topic: 'dial', default_content: 'plex:1', actions: { toggle: mapping },
  });
  const device = { controls, color: { value: 'blue' }, position: { value: 2 } };
  const gateway = {
    getStatus: vi.fn().mockResolvedValue([{ slot: 2, playing: true }]),
    playback: vi.fn().mockResolvedValue({ ok: true }),
  };
  const controller = new HubDialController({
    configRepository: { getConfig: async () => ({ devices: [device] }) },
    gateway, sendHubCommand: { execute: vi.fn() }, logger: {},
  });

  await controller.handleAction('dial', 'toggle');
  expect(gateway.playback).toHaveBeenCalledExactlyOnceWith(2, expected);
  if (mapping === 'next') expect(gateway.getStatus).not.toHaveBeenCalled();
});

function dial({ volume = 50, playback, getStatus, snapshot } = {}) {
  const controls = HubControls.parse({
    mqtt_topic: 'dial', default_content: 'plex:1',
    actions: { up: 'volume_up', down: 'volume_down', release: 'volume_stop', button: 'next' },
  });
  const device = {
    controls, color: { value: 'blue' }, position: { value: 2 },
    volumeBounds: { clamp: value => Math.max(0, Math.min(90, value)) },
  };
  const gateway = {
    getStatus: vi.fn(getStatus ?? (async () => [{ slot: 2, volume }])),
    playback: vi.fn(playback ?? (async () => ({ ok: true }))),
  };
  const controller = new HubDialController({
    configRepository: { getConfig: async () => ({ devices: [device] }) },
    gateway, sendHubCommand: { execute: vi.fn() }, logger: {}, getSnapshot: () => snapshot,
  });
  return { controller, gateway, send: action => controller.handleAction('dial', action) };
}

it('merges turns during a slow status read and honors release before the reply', async () => {
  vi.useFakeTimers();
  try {
    let resolve;
    const delayed = new Promise(done => { resolve = done; });
    const { send, gateway } = dial({ getStatus: () => delayed });
    const turns = ['up', 'up', 'down', 'up'].map(send);
    await send('release');
    await vi.advanceTimersByTimeAsync(1200);
    resolve([{ slot: 2, volume: 50 }]);
    await Promise.all(turns);
    await vi.advanceTimersByTimeAsync(3000);
    expect(gateway.getStatus).toHaveBeenCalledTimes(1);
    expect(gateway.playback).toHaveBeenCalledExactlyOnceWith(2, 'volume', { volume: 54 });
  } finally { vi.useRealTimers(); }
});

it('uses fresh snapshots, merges a burst behind a write and respects the ceiling', async () => {
  let resolve;
  const delayed = new Promise(done => { resolve = done; });
  const { send, gateway } = dial({
    snapshot: { fetchedAt: new Date(), devices: [{ position: 2, volume: 84 }] },
    playback: () => delayed,
  });
  const first = send('up');
  await send('release');
  expect(gateway.playback).toHaveBeenCalledTimes(1);
  const turns = Array.from({ length: 12 }, () => send('up'));
  await send('release');
  resolve({ ok: true });
  await Promise.all([first, ...turns]);
  expect(gateway.getStatus).not.toHaveBeenCalled();
  expect(gateway.playback.mock.calls.map(call => call[2].volume)).toEqual([86, 90]);
});

it('bounds a held turn if release is lost and stops on disconnect', async () => {
  vi.useFakeTimers();
  try {
    const { controller, send, gateway } = dial();
    await send('down');
    await vi.advanceTimersByTimeAsync(4000);
    expect(gateway.playback).toHaveBeenCalledTimes(8);
    expect(gateway.playback).toHaveBeenLastCalledWith(2, 'volume', { volume: 34 });
    await send('up');
    controller.disconnect();
    await vi.advanceTimersByTimeAsync(3000);
    expect(gateway.playback).toHaveBeenCalledTimes(9);
  } finally { vi.useRealTimers(); }
});

it('does nothing for a speaker with nothing playing, and cancels repeat on a failed command', async () => {
  const missing = dial({ volume: null });
  await expect(missing.send('up')).resolves.toBe(true); // nothing plays, so nothing to turn
  expect(missing.gateway.playback).not.toHaveBeenCalled();
  for (const slots of [[], [{ slot: 2, playing: true, volume: null }]]) { // unknown to the hub, or a player that did not answer
    await expect(dial({ getStatus: async () => slots }).send('up')).rejects.toThrow('No live volume');
  }
  const dark = dial({ getStatus: async () => { throw new Error('hub unreachable'); } });
  await expect(dark.send('up')).rejects.toThrow('hub unreachable');
  const failed = dial({ playback: async () => ({ ok: false, reason: 'not_playing' }) });
  await expect(failed.send('up')).rejects.toThrow('not_playing');
  await failed.controller.stop();
});

it('does not go on turning while held when nothing plays', async () => {
  vi.useFakeTimers();
  try {
    const { send, gateway } = dial({ volume: null });
    await send('up');
    await vi.advanceTimersByTimeAsync(3000);
    expect(gateway.getStatus).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

it('drops stale volume after a hub stall and never restarts the released dial', async () => {
  vi.useFakeTimers();
  try {
    let resolve;
    const delayed = new Promise(done => { resolve = done; });
    const { send, gateway } = dial({ getStatus: () => delayed });
    const turn = send('up');
    await send('release');
    await vi.advanceTimersByTimeAsync(3000);
    resolve([{ slot: 2, volume: 50 }]);
    await turn;
    expect(gateway.playback).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

it('stops the held turn on a button press and sends one next command', async () => {
  vi.useFakeTimers();
  try {
    const { send, gateway } = dial();
    await send('up');
    await send('button');
    await vi.advanceTimersByTimeAsync(2500);
    expect(gateway.playback.mock.calls).toEqual([[2, 'volume', { volume: 52 }], [2, 'next']]);
  } finally { vi.useRealTimers(); }
});
