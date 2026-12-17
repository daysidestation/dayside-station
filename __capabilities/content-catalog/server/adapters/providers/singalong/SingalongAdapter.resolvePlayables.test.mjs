/**
 * A songbook queues as its songs (owner, 2026-12-16: a hymn moved from the phone to a screen
 * loaded "Hymns" as one item and played nothing). Real temp tree.
 */
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SingalongAdapter } from './SingalongAdapter.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'singalong-playables-'));
const data = path.join(root, 'singalong');
for (const [file, body] of [
  ['hymn/0001-a.yml', 'title: A\nverses: [[a]]\n'],
  ['hymn/0002-b.yml', 'title: B\nverses: [[b]]\n'],
  ['hymn/0019-c.yml', 'title: C\nverses: [[c]]\n'],
]) {
  fs.mkdirSync(path.dirname(path.join(data, file)), { recursive: true });
  fs.writeFileSync(path.join(data, file), body);
}
const adapter = new SingalongAdapter({ dataPath: data, mediaPath: path.join(root, 'media') });
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('SingalongAdapter.resolvePlayables', () => {
  it('a songbook resolves to its songs, in number order, never to the book itself', async () => {
    const items = await adapter.resolvePlayables('hymn');
    expect(items.map((i) => i.id)).toEqual(['singalong:hymn/1', 'singalong:hymn/2', 'singalong:hymn/19']);
    expect(items.some((i) => i.itemType === 'container')).toBe(false);
  });

  it('the compound id the queue route passes resolves the same way', async () => {
    const items = await adapter.resolvePlayables('singalong:hymn');
    expect(items).toHaveLength(3);
  });

  it('one song is itself', async () => {
    const items = await adapter.resolvePlayables('hymn/19');
    expect(items.map((i) => i.id)).toEqual(['singalong:hymn/19']);
  });
});
