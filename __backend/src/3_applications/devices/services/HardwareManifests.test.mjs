import { beforeEach, expect, it, vi } from 'vitest';
import { HardwareManifests } from './HardwareManifests.mjs';
import { HardwareNames } from './HardwareNames.mjs';

const START = Date.parse('2026-01-01T10:00:00.000Z');
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CAMERA = 'usb:1a2b:0001:0123456789ab';
const KEYBOARD = 'usb:1a2b:0002';
const SPEAKER = 'bluetooth:02:00:00:00:00:01';

let now, saved, broken, names, store, logger, manifests;
const at = (ms = 0) => new Date(START + ms).toISOString();
const item = (key, extra) => ({ key, basis: key === KEYBOARD ? 'model' : 'id', type: 'device', connected: true, ...extra });
const camera = extra => item(CAMERA, { name: 'Webcam', place: '1-4', functions: ['video-input'], ...extra });
const read = (...items) => ({ state: 'read', items });
const manifest = (interfaces, extra) => ({ schema: 'hardware-manifest.v1', interfaces, ...extra });
const send = (interfaces, { host = 'den-tv', ...extra } = {}) => manifests.receive('home', host, manifest(interfaces, extra));
const device = (id = 'den-tv') => manifests.list('home').devices.find(row => row.id === id);
const usb = id => device(id).interfaces.usb.items;
const start = () => new HardwareManifests({ store, names, logger, clock: { now: () => now } });

beforeEach(() => {
  now = START;
  saved = null;
  broken = false;
  logger = { info: vi.fn(), warn: vi.fn() };
  const named = { names: { [CAMERA]: { name: 'North camera' } }, hosts: { 'den-tv': { [KEYBOARD]: { name: 'Den keyboard' } } } };
  names = new HardwareNames({ store: { read: () => named }, reports: {} });
  store = {
    load: vi.fn(home => (home === 'home' ? structuredClone(saved) : null)),
    save: vi.fn((_home, kept) => { if (broken) throw new Error('disk full'); saved = structuredClone(kept); }),
  };
  manifests = start();
});

it('lists what a device sees, with the household name beside the reported one', () => {
  expect(send({ usb: read(camera(), item(KEYBOARD, { name: 'Keyboard' })), display: { state: 'not_readable', reason: 'permission' } }, { readAt: at() })).toBe(true);
  send({ usb: read(item(KEYBOARD)) }, { host: 'desk-pc' });
  expect(manifests.list('home').devices.map(row => row.id)).toEqual(['den-tv', 'desk-pc']);
  expect(device()).toMatchObject({ id: 'den-tv', readAt: at(), receivedAt: at(), current: true });
  expect(usb()).toEqual([
    { key: CAMERA, basis: 'id', type: 'device', name: 'North camera', reportedName: 'Webcam', connected: true, place: '1-4', functions: ['video-input'] },
    { key: KEYBOARD, basis: 'model', type: 'device', name: 'Den keyboard', reportedName: 'Keyboard', connected: true },
  ]);
  expect(device().interfaces.display).toEqual({ state: 'not_readable', reason: 'permission', items: [] });
  // The name of a model belongs to one station.
  expect(usb('desk-pc')).toMatchObject([{ name: null, reportedName: null }]);
  expect(manifests.list('other').devices).toEqual([]);
});

it('refuses what is no manifest, says so once, and keeps the last list', () => {
  send({ usb: read(camera()) });
  for (const raw of [null, 'usb', { schema: 'hardware-manifest.v9' }, { schema: 'hardware-manifest.v9' }]) expect(manifests.receive('home', 'den-tv', raw)).toBe(false);
  expect(usb()).toHaveLength(1);
  expect(logger.warn.mock.calls).toEqual([
    ['hardware.manifest.refused', { deviceId: 'den-tv', schema: null }], ['hardware.manifest.refused', { deviceId: 'den-tv', schema: 'hardware-manifest.v9' }]]);
});

it('leaves out a reading time that is far from its own clock', () => {
  for (const [readAt, shown] of [[at(9 * MINUTE), at(9 * MINUTE)], ['2099-01-01T00:00:00.000Z', null], [at(-11 * MINUTE), null], [undefined, null]]) {
    send({}, { readAt });
    expect([readAt, device().readAt]).toEqual([readAt, shown]);
  }
});

it('logs how many items were dropped, with the device, once for the same loss', () => {
  const news = { usb: read(camera(), item(KEYBOARD, { type: 'gadget' })), thread: read({ key: 'thread:1' }) };
  send(news);
  send(news);
  expect(logger.warn.mock.calls).toEqual([['hardware.manifest.dropped', { deviceId: 'den-tv', before: 3, after: 1 }]]);
  send({ usb: read(camera()) });
  send(news);
  expect(logger.warn).toHaveBeenCalledTimes(2);
});

it('keeps an item that is gone for 30 days after it was last listed', () => {
  send({ usb: read(camera()) });
  now += MINUTE;
  send({ usb: read(camera()) });
  now += MINUTE;
  send({ usb: read() });
  now += MINUTE;
  send({ usb: read() });
  expect(usb()).toMatchObject([{ key: CAMERA, connected: false, lastSeenAt: at(MINUTE) }]);
  now = START + MINUTE + 30 * DAY;
  expect(usb()).toHaveLength(1);
  // Also when the device has said nothing since.
  now += 1;
  expect(usb()).toEqual([]);
  send({ usb: read() });
  expect(saved.devices['den-tv'].interfaces.usb.gone).toEqual([]);
});

it('shows an item that comes back once, as connected', () => {
  for (const list of [read(camera()), read(), read(camera())]) send({ usb: list });
  expect(usb()).toHaveLength(1);
  expect(usb()[0]).toMatchObject({ connected: true });
  expect(usb()[0]).not.toHaveProperty('lastSeenAt');
});

it('keeps the last items of an interface that can no longer be read, with their time', () => {
  send({ usb: read(camera()) });
  now += MINUTE;
  send({ usb: { state: 'not_readable', reason: 'failed' } });
  expect(device().interfaces.usb).toMatchObject({ state: 'not_readable', reason: 'failed', items: [{ key: CAMERA, connected: true, lastSeenAt: at() }] });
  now += MINUTE;
  send({ usb: read() });
  expect(device().interfaces.usb).toMatchObject({ state: 'read', items: [{ key: CAMERA, connected: false, lastSeenAt: at() }] });
});

it('follows a piece of equipment to the device that reported it last, under one name', () => {
  send({ usb: read(camera(), item(KEYBOARD)) });
  now += MINUTE;
  send({ usb: read(camera(), item(KEYBOARD)) }, { host: 'desk-pc' });
  expect(usb()).toMatchObject([{ key: CAMERA, connected: false, name: 'North camera', lastSeenAt: at() }, { key: KEYBOARD, connected: true }]);
  expect(usb('desk-pc')).toMatchObject([{ key: CAMERA, connected: true, name: 'North camera' }, { key: KEYBOARD, connected: true }]);
  // One that can no longer look does not take it back.
  now += MINUTE;
  send({ usb: { state: 'not_readable', reason: 'failed' } });
  expect(usb('desk-pc').find(row => row.key === CAMERA).connected).toBe(true);
  expect(usb().find(row => row.key === CAMERA).connected).toBe(false);
});

it.each([['lists nothing', read()], ['can no longer look', { state: 'not_readable', reason: 'failed' }]])('does not give moved equipment back to a device that said nothing since, when its new device %s', (_case, later) => {
  send({ usb: read(camera()) });
  now += MINUTE;
  send({ usb: read(camera()) }, { host: 'desk-pc' });
  now += MINUTE;
  send({ usb: later }, { host: 'desk-pc' });
  expect(usb()).toMatchObject([{ key: CAMERA, connected: false, lastSeenAt: at() }]);
  manifests = start();
  expect(usb()).toMatchObject([{ key: CAMERA, connected: false, lastSeenAt: at() }]);
  send({ usb: read(camera()) });
  expect(usb()).toMatchObject([{ key: CAMERA, connected: true }]);
  manifests = start();
  expect(usb()).toMatchObject([{ key: CAMERA, connected: true }]);
});

it('does not write for two devices that both have one piece of equipment', () => {
  const both = () => { send({ usb: read(camera()) }); send({ usb: read(camera()) }, { host: 'desk-pc' }); };
  both();
  store.save.mockClear();
  both();
  for (const host of ['den-tv', 'den-tv', 'desk-pc', 'desk-pc', 'desk-pc', 'den-tv', 'den-tv']) { now += MINUTE; send({ usb: read(camera()) }, { host }); }
  expect(store.save).not.toHaveBeenCalled();
  // One of them falls away: the other has it for good, and that is written once.
  for (let round = 0; round < 15; round++) { now += MINUTE; send({ usb: read(camera()) }); }
  expect(store.save).toHaveBeenCalledOnce();
  manifests = start();
  expect([usb()[0].connected, usb('desk-pc')[0].connected]).toEqual([true, false]);
});

it('is not current ten minutes after the last manifest', () => {
  send({});
  now += 10 * MINUTE;
  expect(device()).toMatchObject({ current: true, receivedAt: at() });
  now += 1;
  expect(device()).toMatchObject({ current: false, receivedAt: at() });
  send({});
  expect(device().current).toBe(true);
  // The server's clock was set back.
  now -= 10 * MINUTE + 1;
  expect(device().current).toBe(false);
});

it('leaves out a last seen time that is still to come', () => {
  const seen = ms => { send({ bluetooth: read(item(SPEAKER, { connected: false, lastSeenAt: at(ms) })) }); return device().interfaces.bluetooth.items[0]; };
  expect(seen(10 * MINUTE).lastSeenAt).toBe(at(10 * MINUTE));
  expect(seen(10 * MINUTE + 1)).toMatchObject({ key: SPEAKER, connected: false });
  expect(seen(10 * MINUTE + 1)).not.toHaveProperty('lastSeenAt');
});

it('keeps the 256 newest of what is gone', () => {
  const key = n => `usb:1a2b:${n.toString(16).padStart(4, '0')}`;
  const some = (from, to) => read(...Array.from({ length: to - from }, (_, n) => ({ key: key(from + n), basis: 'model', type: 'device', connected: true })));
  const gone = () => saved.devices['den-tv'].interfaces.usb.gone.map(row => row.key);
  for (const list of [some(0, 200), some(200, 400), read()]) { now += MINUTE; send({ usb: list }); }
  expect(gone()).toHaveLength(256);
  expect(gone()).toEqual(expect.arrayContaining(some(200, 400).items.map(row => row.key)));
  // Also when lists from before and after an unreadable file come together.
  const file = structuredClone(saved);
  store.load.mockImplementation(() => { throw new Error('unreadable'); });
  manifests = start();
  for (const list of [some(400, 600), read()]) { now += MINUTE; send({ usb: list }); }
  store.load.mockImplementation(() => file);
  expect(usb()).toHaveLength(256);
  send({ usb: read() });
  expect(gone()).toHaveLength(256);
  expect(gone()).toEqual(expect.arrayContaining(some(400, 600).items.map(row => row.key)));
});

it('forgets a device that sent no list for 30 days, and where its equipment was', () => {
  send({ usb: read(camera()) });
  now += DAY;
  send({}, { host: 'desk-pc' });
  now = START + 30 * DAY;
  expect(device()).toBeDefined();
  now += 1;
  expect(manifests.list('home').devices.map(row => row.id)).toEqual(['desk-pc']);
  send({}, { host: 'desk-pc' });
  expect(Object.keys(saved.devices)).toEqual(['desk-pc']);
  expect(saved.holders).toEqual({});
});

it('forgets where a piece of equipment was once no device lists it any more', () => {
  send({ usb: read(camera()) });
  send({ usb: read() });
  expect(saved.holders).toEqual({ [CAMERA]: 'den-tv' });
  now += 30 * DAY + 1;
  send({ usb: read() });
  expect(saved.holders).toEqual({});
});

it('leaves equipment where it is connected when another device only knows it', () => {
  send({ bluetooth: read(item(SPEAKER)) });
  now += MINUTE;
  send({ bluetooth: read(item(SPEAKER, { connected: false, lastSeenAt: at(-DAY) })) }, { host: 'desk-pc' });
  expect(device().interfaces.bluetooth.items[0].connected).toBe(true);
  expect(device('desk-pc').interfaces.bluetooth.items[0]).toMatchObject({ connected: false, lastSeenAt: at(-DAY) });
});

it('answers with the kept lists after a restart, as not current until the device reports', () => {
  send({ usb: read(camera()) });
  send({ usb: read(camera()) }, { host: 'desk-pc' });
  manifests = start();
  expect(device()).toMatchObject({ current: false, interfaces: { usb: { items: [{ key: CAMERA, name: 'North camera' }] } } });
  now += MINUTE;
  send({ usb: read() });
  expect([device().current, device('desk-pc').current]).toEqual([true, false]);
  expect(usb()).toMatchObject([{ key: CAMERA, connected: false, lastSeenAt: at() }]);
});

it('never writes over saved lists it cannot read, and takes them up again when it can', () => {
  send({ usb: read(camera()) });
  send({ usb: read(camera({ place: '2-1' })) }, { host: 'desk-pc' });
  const before = structuredClone(saved);
  store.load.mockImplementation(() => { throw Object.assign(new Error('text of the file'), { code: 'EIO' }); });
  store.save.mockClear();
  manifests = start();
  now += MINUTE;
  expect(manifests.list('home')).toEqual({ devices: [] });
  expect(send({ usb: read() })).toBe(true);
  expect(send({ usb: read(item(KEYBOARD)) })).toBe(true);
  expect(usb()).toMatchObject([{ key: KEYBOARD, connected: true }]);
  expect(store.save).not.toHaveBeenCalled();
  expect(saved).toEqual(before);
  expect(logger.warn.mock.calls).toEqual([['hardware.manifests.unreadable', { error: 'EIO' }]]);
  store.load.mockImplementation(() => structuredClone(saved));
  expect(device('desk-pc').current).toBe(false);
  expect(device().current).toBe(true);
  expect(usb()).toMatchObject([{ key: CAMERA, connected: false, lastSeenAt: at() }, { key: KEYBOARD, connected: true }]);
  send({ usb: read(item(KEYBOARD)) });
  expect(Object.keys(saved.devices).sort()).toEqual(['den-tv', 'desk-pc']);
  expect(saved.devices['den-tv'].interfaces.usb.gone).toHaveLength(1);
});

it('remembers what was unplugged while the saved lists could not be read', () => {
  send({ usb: read(camera()), bluetooth: read(item(SPEAKER)) });
  store.load.mockImplementation(() => { throw new Error('unreadable'); });
  manifests = start();
  const failed = { state: 'not_readable', reason: 'failed' };
  send({ usb: read(), bluetooth: failed });
  send({ usb: failed, bluetooth: failed });
  store.load.mockImplementation(() => structuredClone(saved));
  expect(device().interfaces.usb).toMatchObject({ state: 'not_readable', items: [{ key: CAMERA, connected: false, lastSeenAt: at() }] });
  // Nobody looked at this one since.
  expect(device().interfaces.bluetooth).toMatchObject({ state: 'not_readable', items: [{ key: SPEAKER, connected: true }] });
});

it('writes only when something appears, disappears or changes, and once a day for the time', () => {
  const wrote = list => { store.save.mockClear(); now += MINUTE; send({ usb: list }, { readAt: new Date(now).toISOString() }); return store.save.mock.calls.length; };
  expect(wrote(read(camera(), item(KEYBOARD)))).toBe(1);
  expect(wrote(read(camera(), item(KEYBOARD)))).toBe(0);
  // Another order, and a time on something that is connected, are no news.
  expect(wrote(read(item(KEYBOARD, { lastSeenAt: at() }), camera()))).toBe(0);
  expect(wrote(read(camera({ place: '1-5' }), item(KEYBOARD)))).toBe(1);
  expect(wrote(read(camera({ place: '1-5' })))).toBe(1);
  expect(wrote(read(camera({ place: '1-5' })))).toBe(0);
  // A device that is only known has a new time in every report.
  const known = () => read(camera({ connected: false, lastSeenAt: new Date(now).toISOString() }));
  expect(wrote(known())).toBe(1);
  expect(wrote(known())).toBe(0);
  expect(wrote(read(camera({ place: '1-5' })))).toBe(1);
  now += DAY;
  expect(wrote(read(camera({ place: '1-5' })))).toBe(1);
  expect(wrote(read(camera({ place: '1-5' })))).toBe(0);
});

it('logs a failed write once, still takes the report, and writes it with the next one', () => {
  send({});
  broken = true;
  expect(send({ usb: read(item(KEYBOARD)) })).toBe(true);
  expect(send({ usb: read(item(KEYBOARD)) })).toBe(true);
  expect(usb()).toHaveLength(1);
  expect(logger.warn.mock.calls).toEqual([['hardware.manifests.save-failed', { error: 'disk full' }]]);
  broken = false;
  send({ usb: read(item(KEYBOARD)) });
  expect(saved.devices['den-tv'].interfaces.usb.items).toHaveLength(1);
});
