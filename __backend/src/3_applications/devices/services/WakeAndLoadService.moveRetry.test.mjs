// A move's retry (same moveId) is answered from the first load only while the
// target is on the item the move started: when the target reports another
// item, the first load never landed and the retry is sent again.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { contentRequiresCamera } from '../../../5_composition/policies/contentRequiresCamera.mjs';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { testApplicationRuntime } from '../../../../../tests/_lib/applicationRuntime.mjs';

const MOVE = '7d351f79-6ee9-43e9-a8a4-3a497c680792';
const QUERY = { queue: 'plex:617243', startItem: 'plex:617794', startSeconds: '12', moveId: MOVE };

describe('WakeAndLoadService: a move retry and the target\'s current item', () => {
  let svc; let load; let lastSnapshot; let log;
  beforeEach(() => {
    log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    lastSnapshot = null;
    let n = 0;
    load = vi.fn(async (deviceId, _query, { dispatchId }) => ({ ok: true, deviceId, dispatchId, hubAck: 'timeout', n: ++n }));
    svc = new WakeAndLoadService({ contentRequiresCamera,
      ...testApplicationRuntime(),
      deviceService: { get: vi.fn().mockReturnValue({ id: 'speaker-test', type: 'speaker' }) },
      readinessPolicy: { isReady: vi.fn().mockResolvedValue({ ready: true }) },
      hubSpeakerLoad: { owns: () => true, load },
      deviceLivenessService: { getLastSnapshot: () => lastSnapshot },
      logger: log,
    });
  });
  const reports = (contentId, online = true) => {
    lastSnapshot = { online, snapshot: { state: 'playing', currentItem: { contentId } } };
  };

  it('sends the retry again when the target is on another item', async () => {
    await svc.execute('speaker-test', QUERY, { dispatchId: 'a' });
    reports('plex:999');
    const retry = await svc.execute('speaker-test', QUERY, { dispatchId: 'b' });
    expect(load).toHaveBeenCalledTimes(2);
    expect(retry.repeated).toBeUndefined();
    expect(log.info).toHaveBeenCalledWith('wake-and-load.move-resent', expect.objectContaining({
      deviceId: 'speaker-test', moveId: MOVE, startItem: 'plex:617794', currentItem: 'plex:999',
    }));
  });

  it('answers the retry from the first load when the target is on the move\'s start item', async () => {
    const first = await svc.execute('speaker-test', QUERY, { dispatchId: 'a' });
    reports('plex:617794');
    const retry = await svc.execute('speaker-test', QUERY, { dispatchId: 'b' });
    expect(load).toHaveBeenCalledTimes(1);
    expect(retry).toMatchObject({ ok: true, repeated: true, dispatchId: first.dispatchId });
  });

  it('keeps answering from the first load when the target\'s item is not known', async () => {
    await svc.execute('speaker-test', QUERY, { dispatchId: 'a' });
    reports('plex:999', false);
    const retry = await svc.execute('speaker-test', QUERY, { dispatchId: 'b' });
    expect(load).toHaveBeenCalledTimes(1);
    expect(retry.repeated).toBe(true);
  });

  it('a move that names no start item keeps answering from the first load', async () => {
    const query = { play: 'plex:775444', moveId: MOVE };
    await svc.execute('speaker-test', query, { dispatchId: 'a' });
    reports('plex:999');
    const retry = await svc.execute('speaker-test', query, { dispatchId: 'b' });
    expect(load).toHaveBeenCalledTimes(1);
    expect(retry.repeated).toBe(true);
  });
});
