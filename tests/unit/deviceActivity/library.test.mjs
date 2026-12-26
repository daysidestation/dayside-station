import { expect, it } from 'vitest';
import { DeviceActivityService } from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';

it('a reader is told which library an item is from, in summary and in detail', () => {
  const service = new DeviceActivityService({ acceptsPublisher: () => true });
  const lease = service.open({ deviceId: 'den', connectionId: 'one', slot: 'browser', instanceId: 'page', generation: 1 });
  service.replace(lease, 1, { mode: 'full', observedAt: Date.now(), activities: [{
    id: 'play', schema: 'media.playback', version: 1, label: 'Song', primary: true, focused: true,
    payload: { sessionId: 's', state: 'playing', position: 3,
      currentItem: { contentId: 'plex:1', format: 'audio', title: 'Song', library: 'Music' },
      queue: { items: [], currentIndex: -1, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', shader: null, volume: 50 },
      meta: { ownerId: 'den', updatedAt: new Date().toISOString() } },
  }] });
  const reader = { policyRevision: 0, fullQueue: true, canView: (_entry, definition) => definition.privacy === 'household', canViewItem: () => true };
  for (const page of [service.summary('den', reader), service.page('den', reader, 'detail')]) {
    expect(page.activities[0].payload.currentItem).toMatchObject({ title: 'Song', library: 'Music' });
  }
});
