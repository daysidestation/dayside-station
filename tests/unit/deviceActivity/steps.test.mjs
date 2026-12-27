import { expect, it } from 'vitest';
import { validate } from '../../../shared/contracts/device-activity/registry.mjs';
import { DeviceActivityService } from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';

const at = { contentId: 'files:a.musicxml', unit: 'measure', from: 5, to: 8, count: 32, label: 'Bars 5–8, right hand', next: 'Left hand' };
const practice = steps => ({ id: 'p', schema: 'piano.practice', version: 1, label: 'Piano practice', primary: true, focused: true,
  payload: { instrument: 'Piano', performing: false, ...(steps && { steps }) } });
const playback = steps => ({ id: 'm', schema: 'media.playback', version: 1, label: 'Song', primary: true, focused: true,
  payload: { sessionId: 's', state: 'playing', position: 3, currentItem: { contentId: 'x:1', format: 'audio', title: 'Song' },
    queue: { items: [], currentIndex: -1, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', shader: null, volume: 50 },
    meta: { ownerId: 'den', updatedAt: new Date().toISOString() }, ...(steps && { steps }) } });

it.each([practice, playback])('steps are optional, whole, counted from 1 and in order', make => {
  expect(validate(make())).toBe(true);
  expect(validate(make(at))).toBe(true);
  expect(validate(make({ contentId: at.contentId, unit: 'page', from: 1, to: 1 }))).toBe(true);
  for (const bad of [{ ...at, from: 9 }, { ...at, from: 0 }, { ...at, to: 6.5 }, { ...at, count: 7 }, { ...at, unit: 'bar' },
    { contentId: at.contentId, from: 1, to: 2 }, { unit: 'page', from: 1, to: 2 }, { ...at, label: '' }, 'bar 4']) {
    expect(validate(make(bad)), JSON.stringify(bad)).toBe(false);
  }
});

const reader = (canView = () => true) => ({ policyRevision: 0, fullQueue: true, canView, canViewItem: () => true });
it.each([practice, playback])('a reader who may see the activity gets the steps and nothing else in it', make => {
  const service = new DeviceActivityService({ acceptsPublisher: () => true });
  const lease = service.open({ deviceId: 'den', connectionId: 'one', slot: 'browser', instanceId: 'page', generation: 1 });
  service.replace(lease, 1, { mode: 'full', observedAt: Date.now(), activities: [make({ ...at, mistakes: 3 })] });
  for (const page of [service.summary('den', reader()), service.page('den', reader(), 'detail')]) {
    expect(page.activities[0].payload.steps).toEqual(at);
  }
  expect(service.summary('den', reader(() => false)).activities).toEqual([]);
});

it.each([practice, playback])('a page from before the change keeps its activity and loses only the old field', make => {
  const old = make();
  old.payload.place = { contentId: at.contentId, from: 0, to: 3 };
  const service = new DeviceActivityService({ acceptsPublisher: () => true });
  const lease = service.open({ deviceId: 'den', connectionId: 'one', slot: 'browser', instanceId: 'page', generation: 1 });
  service.replace(lease, 1, { mode: 'full', observedAt: Date.now(), activities: [old] });
  for (const page of [service.summary('den', reader()), service.page('den', reader(), 'detail')]) {
    expect(page.activities).toHaveLength(1);
    expect(page.activities[0].payload).not.toHaveProperty('place');
    expect(page.activities[0].payload).not.toHaveProperty('steps');
  }
});
