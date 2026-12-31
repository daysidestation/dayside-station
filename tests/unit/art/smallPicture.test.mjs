import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Jimp } from 'jimp';
import { describe, expect, it } from 'vitest';
import { readSmallPicture } from '../../../__app_modules/media/art/server/adapters/sources/smallPicture.mjs';

describe('readSmallPicture', () => {
  it('gives a small copy in the same color, from a file or from bytes', async () => {
    const bytes = await new Jimp({ width: 200, height: 120, color: 0x336699ff }).getBuffer('image/png');
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'small-')), 'a.png');
    writeFileSync(file, bytes);
    for (const source of [file, bytes]) {
      const { bitmap } = await readSmallPicture(source);
      expect([bitmap.width, bitmap.height]).toEqual([32, 32]);
      expect([...bitmap.data.subarray(0, 4)]).toEqual([0x33, 0x66, 0x99, 0xff]);
    }
  });
  it('rejects what is not a picture, and a file that is not there', async () => {
    await expect(readSmallPicture(Buffer.from('not a picture'))).rejects.toThrow();
    await expect(readSmallPicture('/nowhere/a.png')).rejects.toThrow();
  });
  it('leaves the station free while a large JPEG is decoded', async () => {
    const bytes = await new Jimp({ width: 1200, height: 900, color: 0x808080ff }).getBuffer('image/jpeg');
    let turns = 0;
    const timer = setInterval(() => { turns += 1; }, 2);
    try { await readSmallPicture(bytes); } finally { clearInterval(timer); }
    expect(turns).toBeGreaterThan(2);
  });
});
