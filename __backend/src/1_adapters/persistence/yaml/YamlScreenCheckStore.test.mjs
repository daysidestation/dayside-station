import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { YamlScreenCheckStore } from './YamlScreenCheckStore.mjs';

let folder, store;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'screen-checks-')); store = new YamlScreenCheckStore({ folder }); });
afterEach(() => rmSync(folder, { recursive: true, force: true }));

it('keeps runs and pictures, and drops the pictures of a build that is no longer listed', () => {
  expect(store.runs('screen')).toEqual([]);
  store.savePicture('screen', 'a1', 'home', Buffer.from('one'));
  store.savePicture('screen', 'b2', 'home', Buffer.from('two'));
  store.save('screen', [{ build: 'b2', state: 'passed', pages: {} }]);
  expect(store.runs('screen')).toEqual([{ build: 'b2', state: 'passed', pages: {} }]);
  expect(String(store.picture('screen', 'b2', 'home'))).toBe('two');
  expect(existsSync(join(folder, 'screen', 'a1'))).toBe(false);
  expect(store.picture('screen', 'a1', 'home')).toBe(null);
});

it('retains earlier screen check metadata and the original file extension', () => {
  store.savePicture('screen', 'a1', 'home', Buffer.from('one'));
  const path = join(folder, 'screen', 'runs.yaml');
  writeFileSync(path, 'schema: 1\nextra: older\nruns: [{build: a1, detail: prior}]\n');
  store.save('screen', [{build: 'b2'}, ...store.runs('screen')]);
  expect(readFileSync(path, 'utf8')).toContain('extra: older');
  expect(existsSync(join(folder, 'screen', 'runs.yml'))).toBe(false);
  expect(store.runs('screen')).toEqual([{build: 'b2'}, {build: 'a1', detail: 'prior'}]);
});

it('refuses to overwrite an unreadable run index or prune its pictures', () => {
  store.savePicture('screen', 'a1', 'home', Buffer.from('one'));
  const path = join(folder, 'screen', 'runs.yml');
  for (const original of ['runs: [', 'schema: 1\nruns: {}', 'schema: 2\nruns: []', 'schema: 1\nruns: [null]']) {
    writeFileSync(path, original);
    expect(() => store.save('screen', [{build: 'b2'}])).toThrow();
    expect(readFileSync(path, 'utf8')).toBe(original);
    expect(String(store.picture('screen', 'a1', 'home'))).toBe('one');
  }
});

it('stays in its folder', () => {
  expect(() => store.picture('..', 'a1', 'home')).toThrow();
  expect(() => store.picture('screen', '../x', 'home')).toThrow();
  expect(() => store.savePicture('screen', 'a1', '../x', Buffer.from(''))).toThrow();
});
