/**
 * A speaker's prewarm end to end, over the memory wire: HubSpeakerLoad ->
 * SendHubCommand -> HttpPlaybackHubAdapter -> the body POST /api/prewarm gets.
 * Intent time (prepare: someone looked at an item) is cache only, `link: false`;
 * the cast's own prewarm, sent ahead of its play, leaves `link` out (it may page).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { listenWith } from '../../_lib/memory-http/playback-hub-memory-transport.mjs';
import { HubSpeakerLoad } from '../../../__backend/src/3_applications/devices/services/HubSpeakerLoad.mjs';
import { SendHubCommand } from '../../../__app_modules/media/media-library/server/application/playback-hub/usecases/SendHubCommand.mjs';
import { HttpPlaybackHubAdapter } from '../../../__app_modules/media/media-library/server/adapters/playback-hub/HttpPlaybackHubAdapter.mjs';
import { FakeHubConfigRepository } from '../../../__app_modules/media/media-library/server/application/playback-hub/test/FakeHubConfigRepository.mjs';
import { HubConfig } from '../../../__app_modules/media/media-library/server/domain/playback-hub/entities/HubConfig.mjs';
import { HubDevice } from '../../../__app_modules/media/media-library/server/domain/playback-hub/entities/HubDevice.mjs';
import { SlotPosition } from '../../../__app_modules/media/media-library/server/domain/playback-hub/value-objects/SlotPosition.mjs';
import { SlotColor } from '../../../__app_modules/media/media-library/server/domain/playback-hub/value-objects/SlotColor.mjs';
import { SlotClass } from '../../../__app_modules/media/media-library/server/domain/playback-hub/value-objects/SlotClass.mjs';
import { VolumeBounds } from '../../../__app_modules/media/media-library/server/domain/playback-hub/value-objects/VolumeBounds.mjs';

const DEVICE = { type: 'speaker' };
const DEVICE_ID = 'speaker-test-a';

async function rig() {
  const seen = [];
  const listening = await listenWith((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/features') {
        res.statusCode = 200;
        res.end(JSON.stringify({ features: ['start', 'prewarm'] }));
        return;
      }
      seen.push({ path: req.url, body: body ? JSON.parse(body) : null });
      res.statusCode = 200;
      res.end(JSON.stringify(req.url === '/api/prewarm'
        ? { ok: true, slot: 4, color: 'test-a', link: 'down', caching: true, deduped: false }
        : { ok: true, action: 'play', applied: ['test-a'], skipped: [] }));
    });
  });
  const adapter = new HttpPlaybackHubAdapter({ httpClient: listening.server.httpClient, baseUrl: 'http://hub', logger: { debug() {}, info() {}, warn() {} } });
  await adapter.refreshFeatures({ force: true });
  const repo = new FakeHubConfigRepository();
  repo.setConfig(new HubConfig({ devices: [new HubDevice({
    position: new SlotPosition(4), color: new SlotColor('test-a'), mac: 'mac-test-4',
    class: new SlotClass('public'), haEntityId: 'switch.test_a', volumeBounds: new VolumeBounds({}),
  })] }));
  const sendHubCommand = new SendHubCommand({ headsetHubGateway: adapter, hubConfigRepository: repo, logger: { info() {}, warn() {} } });
  const load = new HubSpeakerLoad({ sendHubCommand, clock: { now: () => Date.now() }, logger: { info() {}, warn() {} } });
  return { seen, load, server: listening.server };
}

let server = null;
afterEach(() => { server?.close(); server = null; });

describe('speaker prewarm, end to end', () => {
  it('prepare (intent time) posts {link: false}: cache only', async () => {
    const r = await rig(); server = r.server;
    const result = await r.load.prepare(DEVICE_ID, { contentId: 'plex:900' }, { device: DEVICE });
    expect(result).toMatchObject({ kind: 'prepared', status: 'ok', contentId: 'plex:900' });
    expect(r.seen).toEqual([{ path: '/api/prewarm', body: { slot: 4, content_id: '900', link: false } }]);
  });

  it("the cast's own prewarm leaves link out (it may page) and goes ahead of the play", async () => {
    const r = await rig(); server = r.server;
    const result = await r.load.load(DEVICE_ID, { queue: 'plex:555', startItem: 'plex:900' }, {
      device: DEVICE, dispatchId: 'd1', startTime: Date.now(), emit: vi.fn(),
    });
    await vi.waitFor(() => expect(r.seen.some((s) => s.path === '/api/prewarm')).toBe(true));
    expect(result.ok).toBe(true);
    const prewarm = r.seen.find((s) => s.path === '/api/prewarm');
    expect(prewarm.body).toEqual({ slot: 4, content_id: '900' });
  });
});
