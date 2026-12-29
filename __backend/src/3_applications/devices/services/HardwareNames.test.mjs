import { beforeEach, expect, it, vi } from 'vitest';
import { DeviceReportService } from './DeviceReportService.mjs';
import { StationHardwareService } from './StationHardwareService.mjs';
import { HardwareNames } from './HardwareNames.mjs';

const RECEIVER = 'usb:0fcf:1009:0a1b2c3d4e5f';
const SPARE = 'usb:0fcf:1008:aaaabbbbcccc';
const TV = 'display:HDMI-A-1';
let hosts, broken, names, reports, station, logger, now;

const slot = extra => ({ id: 'ant-a', role: 'ant', label: 'Receiver A', model: 'ANT USB-m', presence: 'present',
  function: 'scanning', binding: 'open', actions: ['check'], key: RECEIVER, ...extra });
const send = ({ slots = [slot()], topology = [], revision = 'boot.1', host = 'den-tv' } = {}) => reports.receive(host, { householdId: 'home', report: {
  protocol: 'device-report.v1', build: { id: 'linux' }, commands: ['hardware-check'],
  hardware: { schema: 'hardware.v1', ageMs: 0, revision, slots, topology,
    roles: [{ id: 'ant', kind: 'ant-receiver', expected: 1, usable: 1, state: 'ready' }] } } });
const snapshot = () => station.request({ host: 'den-tv', householdId: 'home', caller: 'tv', recoveryRoles: [] }, 'snapshot', {}).body;
const list = () => names.stations('home');
const rename = (name, extra) => names.rename('home', { host: 'den-tv', key: RECEIVER, name, ...extra });

beforeEach(() => {
  hosts = null;
  broken = null;
  now = 1_800_000_000_000;
  logger = { info: vi.fn(), warn: vi.fn() };
  const clock = { now: () => now };
  reports = new DeviceReportService({ clock, scheduler: { after: () => () => {} } });
  const store = {
    read: () => { if (broken) throw broken; return structuredClone(hosts); },
    update: (_home, change) => { if (broken) throw broken; hosts = change(structuredClone(hosts)); },
  };
  names = new HardwareNames({ store, reports, logger });
  station = new StationHardwareService({ reports, names, clock });
});

it('prefers the saved name, then the build label, then the model', () => {
  send({ slots: [slot(), slot({ id: 'b', label: undefined, key: SPARE }), slot({ id: 'c', label: undefined, model: undefined, key: 'usb:1a2b:3c4d' })] });
  const labels = () => snapshot().slots.map(row => row.label);
  expect(labels()).toEqual(['Receiver A', 'ANT USB-m', 'New device']);
  hosts = { 'den-tv': { [RECEIVER]: { name: 'North receiver', icon: 'receiver', note: 'On the long cable' } } };
  expect(labels()).toEqual(['North receiver', 'ANT USB-m', 'New device']);
  expect(snapshot().slots[0]).toMatchObject({ key: RECEIVER, named: true, icon: 'receiver', note: 'On the long cable' });
  expect(snapshot().slots[1]).not.toHaveProperty('named');
});

it('never gives a substitute the name of the device it replaced, nor one station\'s name to another', () => {
  hosts = { 'den-tv': { [RECEIVER]: { name: 'North receiver' } }, 'other-tv': { [SPARE]: { name: 'Elsewhere' } } };
  send({ slots: [slot({ key: SPARE, label: 'ANT+ receiver' })] });
  expect(snapshot().slots[0].label).toBe('ANT+ receiver');
  send({ revision: 'boot.2', slots: [slot({ presence: 'missing', model: null })] });
  expect(snapshot().slots[0].label).toBe('North receiver');
});

it('names topology rows and leaves the rows of an older box alone', () => {
  hosts = { 'den-tv': { [TV]: { name: 'Projector' } } };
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
  send();
  broken = Object.assign(new Error('hardware-names.yml: private text'), { code: 'YAML_MALFORMED' });
  expect(snapshot().slots[0].label).toBe('Receiver A');
  snapshot();
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('private text');
  broken = null;
  for (const bad of ['text', [], { 'den-tv': 'text' }, { 'den-tv': { [RECEIVER]: 'text' } }, { 'den-tv': { [RECEIVER]: { name: 7 } } },
    { 'den-tv': { [RECEIVER]: { name: 'x'.repeat(65) } } }, { 'den-tv': { [RECEIVER]: { name: '  ' } } }]) {
    hosts = bad;
    expect(snapshot().slots[0].label).toBe('Receiver A');
    expect(list().stations[0].equipment[0].name).toBeNull();
  }
});

it('lists each piece of equipment once, with its name and whether it is connected', () => {
  hosts = { 'den-tv': { [SPARE]: { name: 'Spare receiver' } }, 'shed-tv': { [TV]: { name: 'Shed screen' } } };
  send({ slots: [slot({ location: 'Shelf hub, port 3' })], topology: [
    { id: '3-1.3', kind: 'usb', label: 'ANT USB-m', state: 'present', key: RECEIVER, location: '3-1.3' },
    { id: 'drm-card0', kind: 'display-output', label: 'HDMI-A-2', state: 'disconnected', key: 'display:HDMI-A-2' },
    { id: 'port-1', kind: 'port', label: 'Port 1' }] });
  expect(list()).toEqual({ stations: [
    { host: 'den-tv', online: true, equipment: [
      { key: RECEIVER, name: null, label: 'Receiver A', kind: 'ant-receiver', location: 'Shelf hub, port 3', connected: true },
      { key: SPARE, name: 'Spare receiver', label: 'New device', kind: null, location: null, connected: false }] },
    { host: 'shed-tv', online: false, equipment: [
      { key: TV, name: 'Shed screen', label: 'New device', kind: null, location: null, connected: null }] },
  ] });
  now += 61_000;
  expect(list().stations[0]).toMatchObject({ online: false, equipment: [{ key: RECEIVER, connected: null }, { connected: null }] });
  expect(names.stations('other').stations.map(row => row.host)).not.toContain('home');
});

it('saves a name that the next read shows, and keeps every other entry', () => {
  const others = { [SPARE]: { name: 'Spare', icon: 'receiver' } };
  hosts = { 'den-tv': { ...others, [RECEIVER]: { icon: 'receiver', note: 'On the long cable' } }, 'shed-tv': { [TV]: { name: 'Shed screen' } } };
  send();
  const answer = rename('  North receiver ');
  expect(answer.stations[0].equipment[0]).toMatchObject({ key: RECEIVER, name: 'North receiver', label: 'Receiver A' });
  expect(snapshot().slots[0].label).toBe('North receiver');
  expect(hosts).toEqual({ 'den-tv': { ...others, [RECEIVER]: { name: 'North receiver', icon: 'receiver', note: 'On the long cable' } },
    'shed-tv': { [TV]: { name: 'Shed screen' } } });
  rename('');
  expect(hosts['den-tv'][RECEIVER]).toEqual({ icon: 'receiver', note: 'On the long cable' });
  names.rename('home', { host: 'shed-tv', key: TV, name: null });
  expect(hosts['shed-tv']).toEqual({});
});

it('refuses a bad key, a bad name and equipment no station has', () => {
  send();
  const refusal = (name, extra) => { try { rename(name, extra); return null; } catch (error) { return error.name; } };
  for (const extra of [{ key: 'usb:0fcf:1009:SERIAL-42' }, { key: '__proto__' }, { key: undefined }, { host: '../x' }, { host: undefined }]) {
    expect(refusal('Fine', extra)).toBe('ValidationError');
  }
  for (const name of ['x'.repeat(65), 7, undefined, 'two\nlines']) expect(refusal(name)).toBe('ValidationError');
  expect(refusal('Fine', { key: SPARE })).toBe('NotFoundError');
  expect(refusal('Fine', { host: 'shed-tv' })).toBe('NotFoundError');
  expect(refusal('x'.repeat(64))).toBeNull();
  const kept = structuredClone(hosts);
  broken = Object.assign(new Error('not valid'), { code: 'YAML_MALFORMED' });
  expect(refusal('Fine')).toBe('ConflictError');
  expect(hosts).toEqual(kept);
});
