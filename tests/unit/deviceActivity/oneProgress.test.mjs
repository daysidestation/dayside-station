import { describe, expect, it } from 'vitest';
import fixtures from '../../../shared/contracts/device-activity/fixtures.json' with { type: 'json' };
import { readSnapshot, validate } from '../../../shared/contracts/device-activity/registry.mjs';
import { progressOf } from '../../../shared/contracts/device-activity/contexts.mjs';
import { DeviceActivityService } from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';

const everyone = { policyRevision: 0, fullQueue: true, canView: () => true, canViewItem: () => true, canControl: () => true,
  canViewPerson: () => true, canViewMeasurements: () => true };
const workout = progress => {
  const row = structuredClone(fixtures.activities['fitness.workout'].valid);
  row.payload.participants.forEach(person => { person.sampledAt = Date.now() - 1; });
  return { ...row, ...(progress && { progress }) };
};
const clock = { key: 'clock', kind: 'elapsed', unit: 'seconds', direction: 'up', rate: 1, advancing: true, current: 40 };
const rings = { key: 'rings', kind: 'goals', unit: 'rings', direction: 'up', rate: 0, advancing: false, current: 12, total: 20 };
const pages = { key: 'page', kind: 'pages', unit: 'pages', direction: 'up', rate: 0, advancing: false, current: 4, total: 52 };
const view = { zoom: 1, fit: 'page', layout: 'single' };
const document = (look = view, progress = pages) => ({ id: 'doc', schema: 'reading.session', version: 1, label: 'Reading', primary: true, focused: true,
  payload: { workId: 'files:book', page: progress.current, title: 'A small book' }, progress: [progress],
  contexts: [{ schema: 'view', version: 1, payload: look }, { schema: 'controlTarget', version: 1, payload: { activityId: 'doc', actions: ['turn', 'zoom'] } }] });

function station(clockNow = Date) {
  const service = new DeviceActivityService({ clock: clockNow });
  const lease = service.open({ deviceId: 'den', connectionId: 'one', slot: 'browser', instanceId: 'page', generation: 1 });
  let revision = 0;
  return {
    service,
    show: (...activities) => service.replace(lease, ++revision, { mode: 'full', observedAt: clockNow.now(), activities }),
    detail: (principal = everyone) => service.page('den', principal, 'detail'),
  };
}

describe('J17-D one progress in each row', () => {
  it('sends one of a workout that reports several, and its vitals in the payload', () => {
    const den = station();
    den.show(workout([clock, { ...rings, preferred: true }]));
    const [row] = den.detail().activities;
    expect(row.progress).toEqual([expect.objectContaining({ kind: 'goals', current: 12 })]);
    expect(row.payload.participants.length).toBeGreaterThan(0);
  });

  it('keeps the total of the rings from a reader who may not see every rider', () => {
    const den = station();
    den.show(workout([clock, { ...rings, preferred: true }]));
    const some = { ...everyone, canViewMeasurements: id => id === 'rider-a' };
    const [partly] = den.detail(some).activities;
    expect(partly.progress ?? []).not.toContainEqual(expect.objectContaining({ unit: 'rings' }));
    expect(partly.payload.participants.map(person => person.personId)).toEqual(['rider-a']);
    expect(partly.payload).not.toHaveProperty('ringsTotal');
  });

  it('gives a reader without permission for people neither progress nor vitals', () => {
    const den = station();
    den.show(workout([clock, { ...rings, preferred: true }]));
    const [row] = den.detail({ ...everyone, canViewPerson: () => false, canViewMeasurements: () => false }).activities;
    expect(row).not.toHaveProperty('progress');
    expect(row.payload).toEqual({ sessionId: 'fitness.workout' });
  });

  it('does not move the page when only the zoom, fit or layout changes', () => {
    const den = station();
    den.show(document());
    const before = den.detail().activities[0];
    den.show(document({ zoom: 2.5, fit: 'width', layout: 'double' }));
    const after = den.detail().activities[0];
    expect(after.progress).toEqual(before.progress);
    expect(after.payload.page).toBe(before.payload.page);
    expect(after.contexts.find(c => c.schema === 'view').payload).toEqual({ zoom: 2.5, fit: 'width', layout: 'double' });
  });

  it('still accepts and reads a list of several from an older page or station', () => {
    const old = workout([clock, { ...rings, preferred: true }]);
    expect(validate(old)).toBe(true);
    const [read] = readSnapshot({ version: 1, deviceId: 'den', revision: 1, observedAt: 1, activities: [old] }).activities;
    expect(read.progress).toHaveLength(2);
    expect(progressOf(read)).toMatchObject({ key: 'rings' });
    expect(progressOf({ progress: [clock, rings] })).toBe(clock);
  });
});

describe('J14-E a v1 reader beside newer pages', () => {
  const v1 = { id: 'app', schema: 'app.running', version: 1, primary: false, label: 'App', payload: { appId: 'demo' } };
  const snapshot = (...activities) => ({ version: 1, deviceId: 'den', revision: 1, observedAt: 1, activities });

  it('drops only the part whose value it does not know, and keeps the v1 rows beside it', () => {
    const lifecycle = structuredClone(fixtures.contexts.lifecycle.valid);
    lifecycle.payload.state = 'hibernating';
    const newer = { ...v1, id: 'newer', progress: [clock, { key: 'x', kind: 'altitude', unit: 'metres', direction: 'up', current: 3, rate: 0, advancing: false }] };
    const strange = { ...v1, id: 'strange', contexts: [lifecycle] };
    const { activities } = readSnapshot(snapshot(v1, newer, strange));
    expect(activities.map(row => row.id)).toEqual(expect.arrayContaining(['app', 'newer']));
    expect(activities.find(row => row.id === 'newer').progress).toEqual([clock]);
    // A known context with a value outside its list makes that row invalid, never its neighbours.
    expect(activities.some(row => row.id === 'strange')).toBe(false);
  });

  it('keeps the label, progress and controls of a kind it has never seen, and none of its payload', () => {
    const future = { id: 'future', schema: 'garden.session', version: 3, label: 'Garden', payload: { secret: true }, progress: [clock],
      contexts: [{ schema: 'controlTarget', version: 1, payload: { activityId: 'future', actions: ['pause'] } }] };
    const row = readSnapshot(snapshot(v1, future)).activities.find(entry => entry.id === 'future');
    expect(row).toMatchObject({ label: 'Garden', payload: {}, progress: [clock], contexts: future.contexts });
  });

  it('forgets a newer page whose lease ran out, and keeps the v1 page that still reports', () => {
    let now = 1000;
    const time = { now: () => now };
    const { service, show } = station(time);
    const old = service.open({ deviceId: 'den', connectionId: 'two', slot: 'native', generation: 1 });
    show(document());
    service.replace(old, 1, { observedAt: now, activities: [v1] });
    now += 10000;
    service.replace(old, 2, { observedAt: now, activities: [v1] });
    now += 6000;
    const { activities } = readSnapshot(service.page('den', everyone, 'detail'));
    expect(activities.map(row => row.id)).toEqual(['app']);
    expect(activities[0].primary).toBe(true);
  });
});
