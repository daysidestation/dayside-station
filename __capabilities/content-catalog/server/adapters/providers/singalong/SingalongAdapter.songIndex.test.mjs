/** A songbook's index.yml: lengths read from audio once, then served from the index. Real temp tree. */
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { SingalongAdapter } from './SingalongAdapter.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'singalong-index-'));
const data = path.join(root, 'singalong');
const media = path.join(root, 'media');
function write(file, body = '') { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); }
write(path.join(data, 'primary/0002-i-am.yml'), 'title: I Am a Child of God\nverses: [[a]]\n');
write(path.join(data, 'primary/0004-heaven.yml'), 'title: I Lived in Heaven\nverses: [[b]]\n');
write(path.join(media, 'primary/0002-i-am.mp3'), 'x');
write(path.join(media, 'primary/0004-heaven.mp3'), 'x');
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('SingalongAdapter song index', () => {
  it('the warm-up reads each audio once and writes index.yml; a new adapter reads the index, not the audio', async () => {
    const probed = [];
    const first = new SingalongAdapter({ dataPath: data, mediaPath: media, probeDuration: async (f) => { probed.push(path.basename(f)); return 120; } });
    await first.songDurations('primary');
    expect(probed.sort()).toEqual(['0002-i-am.mp3', '0004-heaven.mp3']);
    const doc = yaml.load(fs.readFileSync(path.join(data, 'primary/index.yml'), 'utf8'));
    expect(doc.songs[2]).toEqual({ media: '0002-i-am.mp3', seconds: 120 });

    const later = [];
    const next = new SingalongAdapter({ dataPath: data, mediaPath: media, probeDuration: async (f) => { later.push(f); return 1; } });
    await next.songDurations('primary');
    expect(later).toEqual([]);
    const item = await next.getItem('primary/2');
    expect(item.duration).toBe(120);
    expect(item.mediaUrl).toBe('/api/v1/stream/singalong/primary/2');
  });

  it('a song whose audio is gone leaves the index; one added later is read', async () => {
    fs.rmSync(path.join(media, 'primary/0004-heaven.mp3'));
    write(path.join(data, 'primary/0005-father.yml'), 'title: I Know My Father Lives\nverses: [[c]]\n');
    write(path.join(media, 'primary/0005-father.mp3'), 'x');
    const probed = [];
    const a = new SingalongAdapter({ dataPath: data, mediaPath: media, probeDuration: async (f) => { probed.push(path.basename(f)); return 90; } });
    await a.songDurations('primary');
    expect(probed).toEqual(['0005-father.mp3']);
    const doc = yaml.load(fs.readFileSync(path.join(data, 'primary/index.yml'), 'utf8'));
    expect(Object.keys(doc.songs).sort()).toEqual(['2', '5']);
  });
});
