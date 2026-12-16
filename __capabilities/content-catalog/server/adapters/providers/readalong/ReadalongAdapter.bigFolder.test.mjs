import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { ReadalongAdapter, LIGHT_LISTING_ABOVE, lightItem } from './ReadalongAdapter.mjs';

// A folder of an edition's 929 chapters, listed item by item, held the event loop for two minutes
// and the health check restarted the server (2026-12-16).
function store(count) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'readalong-big-'));
  const folder = path.join(root, 'canon', 'first', 'plain');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(root, 'canon', 'manifest.yml'), 'contentType: verses\n');
  for (let i = 1; i <= count; i++) {
    fs.writeFileSync(path.join(folder, `${String(i).padStart(5, '0')}-book-of-things-${i}.yml`), `- verse: 1\n  text: Line ${i}\n`);
  }
  return new ReadalongAdapter({ dataPath: root, mediaPath: root });
}

describe('a big read-along folder', () => {
  it('is listed from its file names, without reading each file', async () => {
    const readalong = store(LIGHT_LISTING_ABOVE + 1);
    let read = 0;
    const getItem = readalong.getItem.bind(readalong);
    readalong.getItem = async (...args) => { read++; return getItem(...args); };
    const list = await readalong.getList('readalong:canon/first/plain');
    expect(read).toBe(0);
    expect(list.items).toHaveLength(LIGHT_LISTING_ABOVE + 1);
    expect(list.items[0]).toMatchObject({ id: 'readalong:canon/first/plain/00001-book-of-things-1', title: 'Book Of Things 1', itemType: 'leaf' });
  });

  it('lets other work run while a smaller folder is listed', async () => {
    const readalong = store(40);
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 0);
    const getItem = readalong.getItem.bind(readalong);
    readalong.getItem = async (...args) => { const end = Date.now() + 2; while (Date.now() < end) { /* a slow file */ } return getItem(...args); };
    await readalong.getList('readalong:canon/first/plain');
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(0);
  });

  it('names an item from its file name', () => {
    expect(lightItem('scripture', 'ot/esv/00032-genesis-2', {}).title).toBe('Genesis 2');
  });
});
