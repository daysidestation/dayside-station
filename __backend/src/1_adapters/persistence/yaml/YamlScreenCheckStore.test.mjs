import { existsSync, mkdtempSync, rmSync } from 'node:fs';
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

it('stays in its folder', () => {
  expect(() => store.picture('..', 'a1', 'home')).toThrow();
  expect(() => store.picture('screen', '../x', 'home')).toThrow();
  expect(() => store.savePicture('screen', 'a1', '../x', Buffer.from(''))).toThrow();
});
