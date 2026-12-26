import { expect, it } from 'vitest';
import { validate } from '../../../shared/contracts/device-activity/registry.mjs';
import { DeviceActivityService } from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';

const at = { contentId: 'files:a.musicxml', from: 4, to: 7, label: 'Bars 5–8, right hand', next: 'Left hand' };
const practice = place => ({ id: 'p', schema: 'piano.practice', version: 1, label: 'Piano practice', primary: true, focused: true,
  payload: { instrument: 'Piano', performing: false, ...(place && { place }) } });
const playback = place => ({ id: 'm', schema: 'media.playback', version: 1, label: 'Song', primary: true, focused: true,
  payload: { sessionId: 's', state: 'playing', position: 3, currentItem: { contentId: 'x:1', format: 'audio', title: 'Song' },
    queue: { items: [], currentIndex: -1, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', shader: null, volume: 50 },
    meta: { ownerId: 'den', updatedAt: new Date().toISOString() }, ...(place && { place }) } });

it.each([practice, playback])('a place is optional, whole and in order', make => {
  expect(validate(make())).toBe(true);
  expect(validate(make(at))).toBe(true);
  expect(validate(make({ contentId: at.contentId, from: 0, to: 0 }))).toBe(true);
  for (const bad of [{ ...at, from: 8 }, { ...at, from: -1 }, { ...at, to: 1.5 }, { from: 0, to: 1 }, { ...at, label: '' }, 'bar 4']) {
    expect(validate(make(bad)), JSON.stringify(bad)).toBe(false);
  }
});

const reader = (canView = () => true) => ({ policyRevision: 0, fullQueue: true, canView, canViewItem: () => true });
it.each([practice, playback])('a reader who may see the activity gets the place and nothing else in it', make => {
  const service = new DeviceActivityService({ acceptsPublisher: () => true });
  const lease = service.open({ deviceId: 'den', connectionId: 'one', slot: 'browser', instanceId: 'page', generation: 1 });
  service.replace(lease, 1, { mode: 'full', observedAt: Date.now(), activities: [make({ ...at, mistakes: 3 })] });
  for (const page of [service.summary('den', reader()), service.page('den', reader(), 'detail')]) {
    expect(page.activities[0].payload.place).toEqual(at);
  }
  expect(service.summary('den', reader(() => false)).activities).toEqual([]);
});
