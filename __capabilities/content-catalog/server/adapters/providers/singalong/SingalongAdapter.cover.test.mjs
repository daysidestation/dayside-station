/** A songbook's cover.jpg is its picture, before its icon.svg. Real temp tree. */
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SingalongAdapter } from './SingalongAdapter.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'singalong-cover-'));
const data = path.join(root, 'singalong');
for (const [file, body] of [
  ['hymn/0001-a.yml', 'title: A\nverses: [[a]]\n'], ['hymn/icon.svg', '<svg/>'], ['hymn/cover.jpg', 'jpg'],
  ['primary/0001-b.yml', 'title: B\nverses: [[b]]\n'], ['primary/icon.svg', '<svg/>'],
  ['sacred/0001-c.yml', 'title: C\nverses: [[c]]\n'],
]) {
  fs.mkdirSync(path.dirname(path.join(data, file)), { recursive: true });
  fs.writeFileSync(path.join(data, file), body);
}
const adapter = new SingalongAdapter({ dataPath: data, mediaPath: path.join(root, 'media') });
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('SingalongAdapter.resolveCollectionIcon', () => {
  it('a cover.jpg wins over icon.svg; icon.svg without one; nothing without either', () => {
    expect(adapter.resolveCollectionIcon('hymn')).toBe(path.join(data, 'hymn/cover.jpg'));
    expect(adapter.resolveCollectionIcon('primary')).toBe(path.join(data, 'primary/icon.svg'));
    expect(adapter.resolveCollectionIcon('sacred')).toBeNull();
  });
});
