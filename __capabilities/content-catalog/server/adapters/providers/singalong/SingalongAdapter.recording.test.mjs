/** Which recording a song plays (mediaPreference), and the book's own artist and album over the file's tags. Real temp tree. */
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SingalongAdapter } from './SingalongAdapter.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'singalong-recording-'));
const data = path.join(root, 'singalong');
const media = path.join(root, 'media');
function write(file, body = '') { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); }
write(path.join(data, 'hymn/manifest.yml'), 'kind: hymns\ndescription: The book of hymns.\nmediaPreference:\n  subdirs: [_conf, ""]\n  labels: { _conf: Conference }\n');
write(path.join(data, 'hymn/0001-morning.yml'), 'title: The Morning Breaks\nduration: 200\nverses: [[a]]\n');
write(path.join(data, 'hymn/1027-welcome.yml'), 'title: Welcome Home\nduration: 260\nverses: [[b]]\n');
write(path.join(media, 'hymn/0001-morning.mp3'), 'x');
write(path.join(media, 'hymn/_conf/1027-welcome.mp3'), 'x');
write(path.join(media, 'hymn/1027-welcome.mp3'), 'x');
write(path.join(data, 'plain/0003-song.yml'), 'title: A Song\nduration: 90\nverses: [[c]]\n');
write(path.join(media, 'plain/0003-song.mp3'), 'x');
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const adapter = () => new SingalongAdapter({ dataPath: data, mediaPath: media, probeDuration: async () => 1 });

describe('SingalongAdapter recording', () => {
  it('a song found in a preferred folder says so, with the manifest label', async () => {
    const item = await adapter().getItem('hymn/1027');
    expect(item.metadata.recording).toEqual({ choice: 'preferred', folder: '_conf', label: 'Conference' });
  });

  it('a song only in the default folder is the default recording', async () => {
    const item = await adapter().getItem('hymn/1');
    expect(item.metadata.recording).toEqual({ choice: 'default', folder: '', label: null });
  });

  it('a book that ranks no folders says nothing about its recording', async () => {
    const item = await adapter().getItem('plain/3');
    expect(item.metadata.recording).toBeUndefined();
  });

  it('the person line is the song\'s place in its book and the album the book, never left to the file', async () => {
    const item = await adapter().getItem('hymn/1027');
    expect(item.metadata.artist).toBe('Hymn 1027');
    expect(item.metadata.album).toBe('Hymns');
    expect(item.metadata.librarySectionTitle).toBe('Hymns');
    expect(item.metadata.albumId).toBe('hymn');
  });

  it('the book itself is an item: its title, song count and its manifest description as the summary', async () => {
    const book = await adapter().getItem('hymn');
    expect(book).toMatchObject({ id: 'singalong:hymn', title: 'Hymns', itemType: 'container' });
    expect(book.metadata).toMatchObject({ summary: 'The book of hymns.', childCount: 2 });
    expect((await adapter().getItem('plain')).metadata.summary).toBeUndefined();
    expect(await adapter().getItem('nobook')).toBeNull();
    expect(await adapter().getItem('..')).toBeNull();
  });
});
