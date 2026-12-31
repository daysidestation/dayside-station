import { describe, it, expect, vi } from 'vitest';
import { HubStatusBroadcaster } from "../../../__app_modules/media/media-library/server/application/playback-hub/runtime/HubStatusBroadcaster.mjs";
import { SlotStatus } from "../../../__app_modules/media/media-library/server/domain/playback-hub/value-objects/SlotStatus.mjs";

const slot = new SlotStatus({ position: 5, color: 'grey', bt_connected: true, paused: false, now_playing: null,
  volume: 30, playlist_pos: 1, playlist_count: 3, armed_source: null,
  playing: true, title: 'Clair de Lune', label: 'Bedroom Bulb Speaker', positionSec: 12, durationSec: 300, playbackRate: 1.25 });

describe('HubStatusBroadcaster.refreshNow', () => {
  it('reads once and publishes the remote-control fields', async () => {
    const published = [];
    const gateway = { getStatus: vi.fn(async () => [slot]) };
    const b = new HubStatusBroadcaster({ gateway, eventPublisher: { publish: (p) => published.push(p) }, logger: { debug() {} }, sleepFn: async () => {} });
    const [a, c] = [b.refreshNow(), b.refreshNow()];
    expect(await a).toBe(true);
    expect(await c).toBe(true);
    expect(gateway.getStatus).toHaveBeenCalledTimes(1);
    expect(published[0].topic).toBe('playback-hub:status');
    expect(published[0].data.devices[0]).toMatchObject({ position: 5, playing: true, title: 'Clair de Lune',
      label: 'Bedroom Bulb Speaker', positionSec: 12, durationSec: 300, playbackRate: 1.25, trackId: null });
  });

  it('answers false and publishes nothing when the read fails', async () => {
    const published = [];
    const b = new HubStatusBroadcaster({ gateway: { getStatus: async () => { throw new Error('down'); } },
      eventPublisher: { publish: (p) => published.push(p) }, logger: { debug() {} }, sleepFn: async () => {} });
    expect(await b.refreshNow()).toBe(false);
    expect(published).toHaveLength(0);
  });
});

describe('HubStatusBroadcaster read ordering', () => {
  it('drops a read that started before one already published', async () => {
    const published = [];
    const pending = [];
    const gateway = { getStatus: () => new Promise((r) => pending.push(r)) };
    const b = new HubStatusBroadcaster({ gateway, eventPublisher: { publish: (p) => published.push(p) }, logger: { debug() {} }, sleepFn: () => new Promise(() => {}) });
    b.start();               // loop read #1 in flight
    const refresh = b.refreshNow(); // read #2
    const older = new SlotStatus({ position: 5, color: 'grey', bt_connected: true, paused: false, now_playing: null,
      volume: 10, playlist_pos: 0, playlist_count: 3, armed_source: null });
    pending[1]([slot]);       // #2 answers first
    await refresh;
    pending[0]([older]);      // then the older #1
    await new Promise((r) => setTimeout(r, 0));
    expect(published).toHaveLength(1);
    expect(published[0].data.devices[0].volume).toBe(30);
    expect(b.getLastSnapshot().devices[0].volume).toBe(30);
  });

  it('a change told while a read is under way is read again after it, once for all who asked', async () => {
    const answers = [];
    const logger = { info: vi.fn() };
    let at = 0;
    const gateway = { getStatus: vi.fn(() => new Promise((resolve) => answers.push(resolve))) };
    const broadcaster = new HubStatusBroadcaster({
      gateway, eventPublisher: { publish: vi.fn() }, sleepFn: () => new Promise(() => {}), logger, clock: { now: () => (at += 40) },
    });
    const under = broadcaster.refreshNow();
    const told = [broadcaster.hubChanged(), broadcaster.hubChanged()];
    expect(gateway.getStatus).toHaveBeenCalledTimes(1);
    answers.shift()([]);
    await under;
    await vi.waitFor(() => expect(gateway.getStatus).toHaveBeenCalledTimes(2));
    answers.shift()([]);
    await Promise.all(told);
    expect(gateway.getStatus).toHaveBeenCalledTimes(2);
    expect(logger.info).toHaveBeenCalledWith('playback-hub.change_shown', { ms: expect.any(Number) });
  });
});
