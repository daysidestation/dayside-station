import { beforeEach, expect, it, vi } from 'vitest';
import { DeviceReportService } from './DeviceReportService.mjs';
import { StationHardwareService } from './StationHardwareService.mjs';
import { HardwareNames } from './HardwareNames.mjs';

const RECEIVER = 'usb:0fcf:1009:0a1b2c3d4e5f';
const SPARE = 'usb:0fcf:1008:aaaabbbbcccc';
const TV = 'display:HDMI-A-1';
const CAMERA = 'usb:1a2b:3c4d';
let saved, broken, names, reports, station, logger, now;

const slot = extra => ({ id: 'ant-a', role: 'ant', label: 'Receiver A', model: 'ANT USB-m', presence: 'present',
  function: 'scanning', binding: 'open', actions: ['check'], key: RECEIVER, ...extra });
const send = ({ slots = [slot()], topology = [], revision = 'boot.1', host = 'den-tv' } = {}) => reports.receive(host, { householdId: 'home', report: {
  protocol: 'device-report.v1', build: { id: 'linux' }, commands: ['hardware-check'],
  hardware: { schema: 'hardware.v1', ageMs: 0, revision, slots, topology,
    roles: [{ id: 'ant', kind: 'ant-receiver', expected: 1, usable: 1, state: 'ready' }] } } });
const snapshot = (host = 'den-tv') => station.request({ host, householdId: 'home', caller: 'tv', recoveryRoles: [] }, 'snapshot', {}).body;
const list = () => names.stations('home').stations;
const found = key => list().flatMap(({ host, equipment }) => equipment.filter(row => row.key === key).map(row => [host, row.name, row.connected]));
const rename = (name, extra) => names.rename('home', { host: 'den-tv', key: RECEIVER, name, ...extra });

beforeEach(() => {
  saved = null;
  broken = null;
  now = 1_800_000_000_000;
  logger = { info: vi.fn(), warn: vi.fn() };
  const clock = { now: () => now };
  reports = new DeviceReportService({ clock, scheduler: { after: () => () => {} } });
  const store = {
    read: () => { if (broken) throw broken; return structuredClone(saved); },
    update: (_home, change) => { if (broken) throw broken; saved = change(structuredClone(saved) ?? {}); },
  };
  names = new HardwareNames({ store, reports, logger });
  station = new StationHardwareService({ reports, names, clock });
});

it('prefers the saved name, then the build label, then the model', () => {
  send({ slots: [slot(), slot({ id: 'b', label: undefined, key: SPARE }), slot({ id: 'c', label: undefined, model: undefined, key: CAMERA })] });
  const labels = () => snapshot().slots.map(row => row.label);
  expect(labels()).toEqual(['Receiver A', 'ANT USB-m', 'New device']);
  saved = { names: { [RECEIVER]: { name: 'North receiver', icon: 'receiver', note: 'On the long cable' } } };
  expect(labels()).toEqual(['North receiver', 'ANT USB-m', 'New device']);
  expect(snapshot().slots[0]).toMatchObject({ key: RECEIVER, named: true, icon: 'receiver', note: 'On the long cable' });
  expect(snapshot().slots[1]).not.toHaveProperty('named');
});

it('never gives a substitute the name of the device it replaced', () => {
  saved = { names: { [RECEIVER]: { name: 'North receiver' } } };
  send({ slots: [slot({ key: SPARE, label: 'ANT+ receiver' })] });
  expect(snapshot().slots[0].label).toBe('ANT+ receiver');
  send({ revision: 'boot.2', slots: [slot({ presence: 'missing', model: null })] });
  expect(snapshot().slots[0].label).toBe('North receiver');
});

it('looks for a unique key in the household and for any other key only under its own station', () => {
  send({ slots: [slot(), slot({ id: 'b', key: CAMERA, label: 'Camera' }), slot({ id: 'c', key: TV, label: 'Screen' })] });
  const labels = () => snapshot().slots.map(row => row.label);
  const all = { [RECEIVER]: { name: 'One' }, [CAMERA]: { name: 'Two' }, [TV]: { name: 'Three' } };
  saved = { names: all, hosts: { 'shed-tv': all } };
  expect(labels()).toEqual(['One', 'Camera', 'Screen']);
  saved = { hosts: { 'den-tv': all } };
  expect(labels()).toEqual(['Receiver A', 'Two', 'Three']);
});

it('keeps the name of a device that moves to another station, and lists it only where it is', () => {
  send();
  rename('North receiver');
  expect(saved).toEqual({ names: { [RECEIVER]: { name: 'North receiver' } } });
  send({ host: 'shed-tv', slots: [slot({ label: 'Shed receiver' })] });
  send({ revision: 'boot.2', slots: [slot({ presence: 'missing' })] });
  expect(snapshot('shed-tv').slots[0].label).toBe('North receiver');
  expect(found(RECEIVER)).toEqual([['shed-tv', 'North receiver', true]]);
  // A page that still shows it on the first station names the same device.
  rename('South receiver');
  expect(found(RECEIVER)).toEqual([['shed-tv', 'South receiver', true]]);
  expect(saved).toEqual({ names: { [RECEIVER]: { name: 'South receiver' } } });
  // The first station no longer reports it at all.
  send({ revision: 'boot.3', slots: [] });
  rename('North receiver');
  expect(snapshot('shed-tv').slots[0].label).toBe('North receiver');
});

it('prefers the station that has a device now to one that is out of touch, whatever their names', () => {
  send({ host: 'attic-tv' });
  now += 61_000;
  expect(found(RECEIVER)).toEqual([['attic-tv', null, null]]);
  send({ slots: [slot({ presence: 'missing' })] });
  expect(found(RECEIVER)).toEqual([['attic-tv', null, null]]);
  send({ host: 'shed-tv' });
  expect(found(RECEIVER)).toEqual([['shed-tv', null, true]]);
  now += 61_000;
  expect(found(RECEIVER)).toEqual([['shed-tv', null, null]]);
});

it('lists a named device that no station has once, and it can be renamed or lose its name there', () => {
  saved = { names: { [SPARE]: { name: 'Spare receiver', icon: 'receiver' } } };
  send();
  expect(list().at(-1)).toEqual({ host: null, online: false, equipment: [
    { key: SPARE, keyBasis: 'id', name: 'Spare receiver', label: 'New device', kind: null, location: null, connected: false }] });
  names.rename('home', { host: null, key: SPARE, name: 'Second receiver' });
  expect(found(SPARE)).toEqual([[null, 'Second receiver', false]]);
  names.rename('home', { host: null, key: SPARE, name: '' });
  expect(found(SPARE)).toEqual([]);
  expect(saved).toEqual({ names: { [SPARE]: { icon: 'receiver' } } });
});

it('names the same model without a serial apart on two stations', () => {
  const camera = host => send({ host, slots: [slot({ key: CAMERA, label: 'Camera' })] });
  camera('den-tv');
  camera('shed-tv');
  rename('Den camera', { key: CAMERA });
  expect(found(CAMERA)).toEqual([['den-tv', 'Den camera', true], ['shed-tv', null, true]]);
  expect(snapshot('shed-tv').slots[0].label).toBe('Camera');
  rename('Shed camera', { key: CAMERA, host: 'shed-tv' });
  expect(saved).toEqual({ hosts: { 'den-tv': { [CAMERA]: { name: 'Den camera' } }, 'shed-tv': { [CAMERA]: { name: 'Shed camera' } } } });
  expect(list()[0].equipment[0].keyBasis).toBe('model');
});

it('keeps a name when a newer package on the station starts to say what the key stands on', () => {
  send();
  rename('North receiver');
  expect(saved).toEqual({ names: { [RECEIVER]: { name: 'North receiver' } } });
  for (const keyBasis of ['id', 'place', 'guess']) {
    send({ revision: 'boot.' + keyBasis.length, slots: [slot({ keyBasis })] });
    expect(snapshot().slots[0]).toMatchObject({ label: 'North receiver', keyBasis: 'id' });
  }
});

it('lists a device as connected when a slot is still waiting for it in another port', () => {
  const key = 'display:ABC-0001';
  send({ slots: [slot({ key, label: 'Wall screen', presence: 'missing' })],
    topology: [{ id: 'drm-card0-DP-1', kind: 'display-output', label: 'DP-1', state: 'connected', location: 'DP-1', key }] });
  expect(list()[0].equipment).toMatchObject([{ key, label: 'Wall screen', connected: true, location: 'DP-1' }]);
});

it('changes the name of what is not connected now where it was saved', () => {
  saved = { hosts: { 'den-tv': { [CAMERA]: { name: 'Den camera' }, [TV]: { name: 'Projector' } } } };
  send();
  expect(list()[0].equipment.slice(1).map(row => [row.name, row.keyBasis, row.connected]))
    .toEqual([['Den camera', 'model', false], ['Projector', 'place', false]]);
  rename('Old camera', { key: CAMERA });
  rename('', { key: TV });
  expect(saved).toEqual({ hosts: { 'den-tv': { [CAMERA]: { name: 'Old camera' } } } });
});

it('says what a saved monitor key stands on when the monitor is not there', () => {
  saved = { hosts: { 'den-tv': { 'display:ABC-0001': { name: 'Desk monitor' }, 'display:DP-1': { name: 'Projector' } } } };
  send();
  expect(list()[0].equipment.filter(row => row.name).map(row => [row.name, row.keyBasis]))
    .toEqual([['Desk monitor', 'model'], ['Projector', 'place']]);
});

it('does not list a device twice for an entry left under a station', () => {
  saved = { names: { [RECEIVER]: { name: 'North receiver' } }, hosts: { 'den-tv': { [RECEIVER]: { name: 'Old name' }, [SPARE]: { name: 'Old spare' } } } };
  send({ host: 'shed-tv', slots: [slot(), slot({ id: 'b', key: SPARE })] });
  expect(found(RECEIVER)).toEqual([['shed-tv', 'North receiver', true]]);
  expect(found(SPARE)).toEqual([['shed-tv', null, true]]);
});

it('names topology rows and leaves the rows of an older box alone', () => {
  saved = { hosts: { 'den-tv': { [TV]: { name: 'Projector' } } } };
  send({ slots: [slot({ key: undefined, label: undefined })], topology: [
    { id: 'drm-card0', kind: 'display-output', label: 'HDMI-A-1', state: 'connected', key: TV },
    { id: 'port-1', kind: 'port', label: 'Port 1', state: 'empty' }] });
  const { slots, topology } = snapshot();
  expect(topology.map(row => row.label)).toEqual(['Projector', 'Port 1']);
  expect(slots[0].label).toBeNull();
  expect(slots[0]).not.toHaveProperty('key');
});

it('drops a key that is not in the agreed form, so a raw serial goes no further', () => {
  send({ slots: [slot({ key: 'usb:0fcf:1009:SERIAL-42' })], topology: [{ id: 'x', kind: 'usb', key: 'SERIAL-42' }] });
  expect(JSON.stringify(snapshot())).not.toContain('SERIAL-42');
  send({ revision: 'boot.2', slots: [slot({ key: RECEIVER + '@3-1.2', keyShared: true })] });
  expect(snapshot().slots[0]).toMatchObject({ key: RECEIVER + '@3-1.2', keyShared: true });
});

it('falls back to labels when the names cannot be read or are the wrong shape, and says so once', () => {
  send({ slots: [slot(), slot({ id: 'b', key: CAMERA })] });
  const plain = () => {
    expect(snapshot().slots.map(row => row.label)).toEqual(['Receiver A', 'Receiver A']);
    expect(list().flatMap(row => row.equipment.map(({ name }) => name))).toEqual([null, null]);
  };
  broken = Object.assign(new Error('hardware-names.yml: private text'), { code: 'YAML_MALFORMED' });
  plain();
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('private text');
  broken = null;
  const bad = ['text', [], { [RECEIVER]: 'text', [CAMERA]: 'text' }, { [RECEIVER]: { name: 7 }, [CAMERA]: { name: 'x'.repeat(65) } },
    { [RECEIVER]: { name: '  ' }, [CAMERA]: null }];
  for (const value of ['text', [], ...bad.map(names => ({ names, hosts: { 'den-tv': names } })), { names: null, hosts: 'text' }]) {
    saved = value;
    plain();
  }
});

it('takes nothing from words that every object answers to', () => {
  const keys = ['display:constructor', 'display:__proto__', 'display:toString'];
  const slots = keys.map((key, i) => slot({ id: 's' + i, key }));
  const labels = () => snapshot('constructor').slots.map(row => row.label);
  saved = {};
  send({ host: 'constructor', slots });
  expect(labels()).toEqual(['Receiver A', 'Receiver A', 'Receiver A']);
  expect(() => names.rename('home', { host: '__proto__', key: keys[1], name: 'Mine' })).toThrow('no longer listed');
  for (const key of keys) names.rename('home', { host: 'constructor', key, name: 'Mine' });
  expect(labels()).toEqual(['Mine', 'Mine', 'Mine']);
  expect(saved.names).toBeUndefined();
  expect(Object.keys(saved.hosts)).toEqual(['constructor']);
  saved = { hosts: JSON.parse(`{"__proto__":{"${keys[1]}":{"name":"Odd"}}}`) };
  names.rename('home', { host: '__proto__', key: keys[1], name: '' });
  expect(saved.names).toBeUndefined();
  expect({}.name).toBeUndefined();
});

it('lists each piece of equipment once, with its name and whether it is connected', () => {
  saved = { hosts: { 'shed-tv': { [TV]: { name: 'Shed screen' } } } };
  send({ slots: [slot({ location: 'Shelf hub, port 3' })], topology: [
    { id: '3-1.3', kind: 'usb', label: 'ANT USB-m', state: 'present', key: RECEIVER, location: '3-1.3' },
    { id: 'drm-card0', kind: 'display-output', label: 'HDMI-A-2', state: 'disconnected', key: 'display:HDMI-A-2' },
    { id: 'port-1', kind: 'port', label: 'Port 1' }] });
  const rows = [
    { host: 'den-tv', online: true, equipment: [
      { key: RECEIVER, keyBasis: 'id', name: null, label: 'Receiver A', kind: 'ant-receiver', location: 'Shelf hub, port 3', connected: true }] },
    { host: 'shed-tv', online: false, equipment: [
      { key: TV, keyBasis: 'place', name: 'Shed screen', label: 'New device', kind: null, location: null, connected: null }] },
  ];
  expect(list()).toEqual(rows);
  expect(names.equipment('home', 'den-tv')).toEqual(rows[0]);
  expect(names.equipment('home', 'attic-tv')).toBeNull();
  now += 61_000;
  expect(list()[0]).toMatchObject({ online: false, equipment: [{ key: RECEIVER, connected: null }] });
  expect(names.stations('other').stations.map(row => row.host)).not.toContain('den-tv');
});

it('saves a name that the next read shows, and keeps every other entry', () => {
  const others = { names: { [SPARE]: { name: 'Spare', icon: 'receiver' } }, hosts: { 'shed-tv': { [TV]: { name: 'Shed screen' } } } };
  const extra = { icon: 'receiver', note: 'On the long cable' };
  saved = { ...others, names: { ...others.names, [RECEIVER]: extra } };
  send();
  const answer = rename('  North receiver ');
  expect(answer.stations[0].equipment[0]).toMatchObject({ key: RECEIVER, name: 'North receiver', label: 'Receiver A' });
  expect(snapshot().slots[0].label).toBe('North receiver');
  expect(saved).toEqual({ ...others, names: { ...others.names, [RECEIVER]: { name: 'North receiver', ...extra } } });
  rename('');
  expect(saved).toEqual({ ...others, names: { ...others.names, [RECEIVER]: extra } });
  names.rename('home', { host: 'shed-tv', key: TV, name: null });
  expect(found(TV)).toEqual([]);
});

it('refuses a bad key, a bad name and equipment no station has', () => {
  send();
  const refusal = (name, extra) => { try { rename(name, extra); return null; } catch (error) { return error.name; } };
  for (const extra of [{ key: 'usb:0fcf:1009:SERIAL-42' }, { key: '__proto__' }, { key: undefined }, { host: '../x' }, { host: undefined }]) {
    expect(refusal('Fine', extra)).toBe('ValidationError');
  }
  for (const name of ['x'.repeat(65), 7, undefined, 'two\nlines']) expect(refusal(name)).toBe('ValidationError');
  expect(refusal('Fine', { key: SPARE })).toBe('NotFoundError');
  expect(refusal('Fine', { key: CAMERA, host: null })).toBe('NotFoundError');
  expect(refusal('Fine', { key: TV, host: 'shed-tv' })).toBe('NotFoundError');
  expect(refusal('x'.repeat(64))).toBeNull();
  const kept = structuredClone(saved);
  broken = Object.assign(new Error('not valid'), { code: 'YAML_MALFORMED' });
  expect(refusal('Fine')).toBe('ConflictError');
  expect(saved).toEqual(kept);
});

it('looks up a name for a station and a key, without a report', () => {
  saved = { names: { [RECEIVER]: { name: 'North receiver' }, [CAMERA]: { name: 'Not used' } }, hosts: { 'den-tv': { [CAMERA]: { name: 'Door camera' } } } };
  const nameOf = names.lookup('home');
  expect([nameOf('den-tv', RECEIVER), nameOf('shed-tv', RECEIVER)]).toEqual(['North receiver', 'North receiver']);
  expect([nameOf('den-tv', CAMERA), nameOf('shed-tv', CAMERA)]).toEqual(['Door camera', null]);
});

it('logs what a renamed key stands on, never the key', () => {
  send();
  rename('North receiver');
  expect(logger.info.mock.calls).toEqual([['hardware.name.saved', { host: null, basis: 'id', cleared: false }]]);
});
