import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { YamlHardwareNamesStore } from './YamlHardwareNamesStore.mjs';

let root, file, store;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'hardware-names-'));
  file = path.join(root, 'hardware/hardware-names.yml');
  store = new YamlHardwareNamesStore({ resolvePath: relative => path.join(root, relative + '.yml') });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const put = text => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };

it('has no names before there is a file, and starts one on the first save', () => {
  expect(store.read('home')).toBeNull();
  store.update('home', hosts => { expect(hosts).toEqual({}); return { 'den-tv': { 'display:HDMI-A-1': { name: 'Projector' } } }; });
  expect(yaml.load(readFileSync(file, 'utf8'))).toEqual({ schema: 1, hosts: { 'den-tv': { 'display:HDMI-A-1': { name: 'Projector' } } } });
  expect(store.read('home')).toEqual({ 'den-tv': { 'display:HDMI-A-1': { name: 'Projector' } } });
});

it('keeps what else the file holds', () => {
  put('schema: 1\nowner: kept\nhosts:\n  den-tv:\n');
  store.update('home', hosts => ({ ...hosts, 'shed-tv': {} }));
  expect(yaml.load(readFileSync(file, 'utf8'))).toEqual({ schema: 1, owner: 'kept', hosts: { 'den-tv': null, 'shed-tv': {} } });
});

it.each(['hosts: [broken', '', 'text', 'hosts: text', 'hosts:\n  den-tv: text\n', 'schema: 2\nhosts: {}\n'])('never writes over a file it cannot use: %j', text => {
  put(text);
  expect(() => store.update('home', () => ({}))).toThrow();
  expect(readFileSync(file, 'utf8')).toBe(text);
});
