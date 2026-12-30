import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { YamlHardwareManifestStore } from './YamlHardwareManifestStore.mjs';

let root, store;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'hardware-manifests-'));
  store = new YamlHardwareManifestStore({ resolvePath: (relative, householdId) => path.join(root, householdId, relative + '.yml') });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('gives back what it kept, for each household', () => {
  const kept = { holders: { 'usb:1a2b:0001:0123456789ab': 'den-tv' }, devices: { 'den-tv': { receivedAt: '2026-01-01T10:00:00.000Z', interfaces: {
    usb: { state: 'read', items: [{ key: 'usb:1a2b:0001', connected: true }], gone: [] } } } } };
  expect(store.load('home')).toBeNull();
  store.save('home', kept);
  expect(store.load('home')).toEqual(kept);
  expect(store.load('other')).toBeNull();
});

it.each(['devices: [broken', '', 'text', 'schema: 2\nholders: {}\ndevices: {}\n', 'schema: 1\ndevices: {}\n', 'schema: 1\nholders: {}\ndevices:\n  den-tv: text\n',
  'schema: 1\nholders: {}\ndevices:\n  den-tv: { receivedAt: never, interfaces: {} }\n',
  'schema: 1\nholders: {}\ndevices:\n  den-tv: { receivedAt: "2026-01-01T10:00:00.000Z", interfaces: { usb: { state: read } } }\n',
  ...['items: [null], gone: []', 'items: [], gone: [text]', 'items: [{ connected: true }], gone: []', 'items: [], gone: [{ key: 7 }]'].map(lists => (
    `schema: 1\nholders: {}\ndevices:\n  den-tv: { receivedAt: "2026-01-01T10:00:00.000Z", interfaces: { usb: { state: read, ${lists} } } }\n`))])('throws on a file it cannot use: %j', text => {
  mkdirSync(path.join(root, 'home/hardware'), { recursive: true });
  writeFileSync(path.join(root, 'home/hardware/hardware-manifests.yml'), text);
  expect(() => store.load('home')).toThrow();
});

it('throws when it cannot write', () => {
  writeFileSync(path.join(root, 'home'), 'a file where the folder should be');
  expect(() => store.save('home', { devices: {}, holders: {} })).toThrow();
});
