import { expect, it } from 'vitest';
import { validate } from '../../../shared/contracts/device-activity/registry.mjs';
import { DeviceActivityService } from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';

const bars = { key: 'bars', kind: 'sequence', unit: 'items', direction: 'up', noun: 'measure', current: 5, to: 8, total: 32, rate: 0, advancing: false,
  contentId: 'files:a.musicxml', label: 'Bars 5–8, right hand', next: 'Left hand' };
const practice = (extra = {}) => ({ id: 'p', schema: 'piano.practice', version: 1, label: 'Piano practice', primary: true, focused: true,
  payload: { instrument: 'Piano', performing: false }, progress: [bars], ...extra });
const reader = (over = {}) => ({ policyRevision: 0, fullQueue: true, canView: () => true, canViewItem: () => true, ...over });
const station = activity => {
  const service = new DeviceActivityService({ acceptsPublisher: () => true });
  const lease = service.open({ deviceId: 'den', connectionId: 'one', slot: 'browser', instanceId: 'page', generation: 1 });
  service.replace(lease, 1, { mode: 'full', observedAt: Date.now(), activities: [activity] });
  return service;
};

it('a reader gets the bars on screen, their score and the step, in the summary too', () => {
  expect(validate(practice())).toBe(true);
  const service = station(practice());
  for (const page of [service.summary('den', reader()), service.page('den', reader(), 'detail')]) {
    expect(page.activities[0].progress).toEqual([bars]);
  }
  expect(service.summary('den', reader({ canView: () => false })).activities).toEqual([]);
});

it('a page from before the change keeps its activity and loses only the old field', () => {
  const old = practice({ progress: undefined });
  delete old.progress;
  old.payload.place = { contentId: bars.contentId, from: 0, to: 3 };
  for (const page of [station(old).summary('den', reader()), station(old).page('den', reader(), 'detail')]) {
    expect(page.activities).toHaveLength(1);
    expect(page.activities[0].payload).toEqual({ instrument: 'Piano', performing: false });
  }
});
