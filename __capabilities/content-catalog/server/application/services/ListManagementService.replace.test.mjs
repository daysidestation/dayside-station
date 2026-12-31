import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ListManagementService } from './ListManagementService.mjs';
import { YamlListDatastore } from '../../adapters/persistence/YamlListDatastore.mjs';
import * as listConfigCodec from '../../domain/utils/listConfigCodec.mjs';

let root; let service;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const household = 'sample';
const settings = {
  hold: true, priority: 'high', skipAfter: '2026-03-01', waitUntil: '2026-02-01',
  playbackRate: 1.5, fixedOrder: true, group: 'Morning',
  program: 'Sample program', watched: true, progress: 40, summary: 'Sample', resume: true, seconds: 12,
  assetId: 'asset-1', playable: false,
};
const read = () => service.getList('menus', 'sample', household).sections[0].items;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'list-replace-'));
  service = new ListManagementService({ listStore: new YamlListDatastore({ dataDir: root, listConfigCodec }), logger: quiet });
  service.createList('menus', 'sample', household);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it('keeps every item setting when the items of a section are sent back', () => {
  service.addItem('menus', 'sample', household, { label: 'One', input: 'plex:1' });
  const sent = [{ ...read()[0], ...settings }];
  service.replaceContents('menus', 'sample', household, sent);
  expect(read()[0]).toMatchObject(settings);
  service.replaceContents('menus', 'sample', household, read());
  expect(read()[0]).toMatchObject(settings);
});

it('keeps the settings of an item that names its action directly', () => {
  service.replaceContents('menus', 'sample', household, [{ title: 'Two', play: { contentId: 'plex:2' }, ...settings }]);
  expect(read()[0]).toMatchObject(settings);
});

it('keeps the group of an added item', () => {
  service.addItem('menus', 'sample', household, { label: 'One', input: 'plex:1', group: 'Morning' });
  expect(read()[0].group).toBe('Morning');
});
