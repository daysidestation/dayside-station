import { expect, it } from 'vitest';
import { readSnapshot, validate } from '../../../shared/contracts/device-activity/registry.mjs';
import { compactPlayback } from '../../../shared/contracts/device-activity/merge.mjs';
import { DeviceActivityService } from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';

const pages = { key: 'page', kind: 'pages', direction: 'up', unit: 'pages', current: 90, to: 91, total: 128, rate: 0, advancing: false,
  contentId: 'komga:book', label: 'Kaziranga', next: 'Lost Giants' };
const view = { zoom: 1.5, fit: 'page', layout: 'double' };
const actions = ['turn', 'goTo', 'zoom', 'fit', 'pan', 'layout', 'close', 'move'];
const ctx = (schema, payload) => ({ schema, version: 1, payload });
const open = ({ progress = pages, look = view, title = 'August 2010' } = {}) => ({ id: 'r', schema: 'reading.session', version: 1, label: 'Reading',
  primary: true, focused: true, payload: { workId: 'komga:book', page: 90, title }, progress: [progress],
  contexts: [ctx('view', look), ctx('controlTarget', { activityId: 'r', actions: [...actions, 'format-disk'] })] });

it('progress takes the end of what shows, its document and the next step', () => {
  expect(validate(open())).toBe(true);
  expect(validate(open({ progress: { ...pages, to: 90 } }))).toBe(true);
  for (const bad of [{ to: 89 }, { to: 129 }, { to: 90.5 }, { contentId: '' }, { next: 4 }, { noun: 'bar' }]) {
    expect(validate(open({ progress: { ...pages, ...bad } })), JSON.stringify(bad)).toBe(false);
  }
});

it('a view has a zoom, a fit and a layout, and nothing made up', () => {
  for (const bad of [{ ...view, zoom: 0 }, { ...view, fit: 'tall' }, { ...view, layout: 'triple' }, {}]) {
    expect(validate(open({ look: bad })), JSON.stringify(bad)).toBe(false);
  }
});

const reader = (over = {}) => ({ policyRevision: 0, fullQueue: true, canView: () => true, canViewItem: () => true, canControl: () => true, ...over });
const station = (activity = open()) => {
  const service = new DeviceActivityService({ acceptsPublisher: () => true });
  const lease = service.open({ deviceId: 'den', connectionId: 'one', slot: 'browser', instanceId: 'page', generation: 1 });
  service.replace(lease, 1, { mode: 'full', observedAt: Date.now(), activities: [activity] });
  return (principal, detail = true) => (detail ? service.page('den', principal, 'detail') : service.summary('den', principal)).activities[0];
};
const of = (entry, schema) => entry.contexts?.find(c => c.schema === schema)?.payload;

it('a reader gets the title, the pages and the view, in the summary too', () => {
  const read = station();
  for (const entry of [read(reader()), read(reader(), false)]) {
    expect(entry.payload).toEqual({ workId: 'komga:book', page: 90, title: 'August 2010' });
    expect(entry.progress).toEqual([pages]);
    expect(of(entry, 'view')).toEqual(view);
  }
});

it('only who may control the device gets the actions, and only known ones', () => {
  const read = station();
  expect(of(read(reader()), 'controlTarget')).toEqual({ activityId: 'r', deviceId: 'den', actions });
  expect(of(read(reader({ canControl: () => false })), 'controlTarget')).toBeUndefined();
});

it('a document that may not be seen is not there, nor is what another one is measured in', () => {
  expect(station()(reader({ canViewItem: () => false }))).toBeUndefined();
  const other = station(open({ progress: { ...pages, contentId: 'komga:other' } }));
  const [progress] = other(reader({ canViewItem: ({ contentId }) => contentId === 'komga:book' })).progress;
  expect(Object.keys(progress).filter(key => ['contentId', 'label', 'next'].includes(key))).toEqual([]);
});

it('a page that does not know a context keeps the activity', () => {
  const snapshot = { version: 1, deviceId: 'den', revision: 1, observedAt: 1, activities: [{ ...open(), contexts: [...open().contexts, ctx('later', { x: 1 })] }] };
  expect(readSnapshot(snapshot).activities[0].contexts.map(c => c.schema)).toEqual(['view', 'controlTarget']);
});

it('one progress reaches a reader: the preferred one, else the first', () => {
  const clock = { key: 'audio', kind: 'elapsed', direction: 'up', unit: 'seconds', current: 3, rate: 1, advancing: true };
  expect(station({ ...open(), progress: [pages, clock] })(reader()).progress).toEqual([pages]);
  expect(station({ ...open(), progress: [pages, { ...clock, preferred: true }] })(reader()).progress).toEqual([{ ...clock, preferred: true }]);
  expect(station({ ...open(), progress: [] })(reader()).progress).toEqual([]);
});

it('after the station restarts, a document still stands before the player that holds it', () => {
  const player = (id) => ({ id, schema: 'media.playback', version: 1, label: 'Playback', primary: false, foreground: true, payload: { sessionId: 's', state: 'paused',
    position: 0, currentItem: { contentId: 'komga:book', format: 'readable_paged', title: 'August 2010' }, queue: { items: [], currentIndex: -1, upNextCount: 0 },
    config: { shuffle: false, repeat: 'off', shader: null, volume: 30, playbackRate: 1 }, meta: { ownerId: 'den', updatedAt: new Date().toISOString() } } });
  // The first report after a restart starts both at the same moment, so their IDs must not decide.
  for (const id of ['a', 'z']) {
    const service = new DeviceActivityService({ acceptsPublisher: () => true });
    const lease = service.open({ deviceId: 'den', connectionId: 'one', slot: 'browser', instanceId: 'page', generation: 1 });
    service.replace(lease, 1, { mode: 'full', observedAt: Date.now(), activities: [player(id), { ...open(), primary: false }] });
    const [main] = service.summary('den', reader()).activities;
    expect([id, main.schema, main.progress]).toEqual([id, 'reading.session', [pages]]);
  }
});

it('a document shows its own cover, else the one its player has, and none that may not be seen', () => {
  const read = (cover, over) => {
    const service = new DeviceActivityService({ acceptsPublisher: () => true });
    const lease = service.open({ deviceId: 'den', connectionId: 'one', slot: 'browser', instanceId: 'page', generation: 1 });
    const document = open();
    if (cover) document.payload.cover = cover;
    service.replace(lease, 1, { mode: 'full', observedAt: Date.now(), activities: [document, { id: 'p', schema: 'media.playback', version: 1, label: 'Book', primary: false,
      payload: { sessionId: 's', state: 'paused', currentItem: { contentId: 'komga:book', format: 'readable_paged', title: 'Book', thumbnail: '/api/small' }, position: 0,
        queue: { items: [], currentIndex: -1, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', shader: null, volume: 50 },
        meta: { ownerId: 'den', updatedAt: new Date().toISOString() } } }] });
    return service.summary('den', reader(over)).activities[0];
  };
  expect(read('/api/first-page').payload.cover).toBe('/api/first-page');
  expect(read().payload.cover).toBe('/api/small');
  expect(readSnapshot({ version: 1, deviceId: 'den', revision: 1, observedAt: 1, activities: [read()] }).activities[0].payload.cover).toBe('/api/small');
  expect(read(null, { canView: entry => entry.schema !== 'media.playback' }).payload.cover).toBeUndefined();
});

it('what the station says about a real player passes the check of who reads it, in both views', () => {
  const own = { ownerInstanceId: 'page', playbackRevision: 4, queueRevision: 1 };
  const item = { contentId: 'x:1', queueItemId: 'q', format: 'video', title: 'Film', duration: 5185, source: 'x', priority: 'queue' };
  const film = compactPlayback({ sessionId: 's', state: 'playing', currentItem: item, position: 18, queue: { items: [item], currentIndex: 0, upNextCount: 0 },
    config: { shuffle: false, repeat: 'off', shader: null, volume: 30, playbackRate: 1, fit: 'fit', picture: { zoom: 2, x: 0.25, y: 0.5 }, fullscreen: true }, muted: false, ducked: false, volumePercent: 30,
    controls: { addOnly: false, endOfQueue: 'stop', endOfQueueModes: ['stop', 'repeat'], stopAfterCurrent: false, sleepTimer: null, sleepResume: null,
      countdown: null, endOfQueueStatus: null, notes: [], tracks: null, brief: null, musicBehind: null },
    meta: { ownerId: 'den', updatedAt: new Date().toISOString(), playbackOwner: { ...own, sessionId: 's', contentId: 'x:1', queueItemId: 'q' }, queueOwner: own } });
  const read = station({ id: 'p', schema: 'media.playback', version: 1, label: 'Playback', primary: true, foreground: true, payload: film });
  for (const detail of [false, true]) {
    const entry = read(reader(), detail);
    expect(validate(entry), `detail: ${detail}`).toBe(true);
    expect(entry.payload.config).toMatchObject({ fit: 'fit', picture: { zoom: 2, x: 0.25, y: 0.5 }, fullscreen: true });
    const page = readSnapshot({ version: 1, deviceId: 'den', revision: 1, observedAt: 1, activities: [entry] });
    expect(page.activities[0].payload.currentItem.title).toBe('Film');
  }
});
