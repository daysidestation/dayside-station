/**
 * Flat-file collections define themselves (media kinds spec, "Flat-file manifests"):
 * the collection manifest's `kind` and `terms` reach the collection and every item,
 * a manifest with no kind gets the default words, and a bad kind or terms key is
 * logged once at startup. Real temp tree; invented titles only.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SingalongAdapter } from './singalong/SingalongAdapter.mjs';
import { ReadalongAdapter } from './readalong/ReadalongAdapter.mjs';
import { describeMedia } from '../../domain/media/describeMedia.mjs';
import { manifestMediaFacts, manifestMediaProblems } from '../../domain/media/manifestMedia.mjs';

function write(file, body = '') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

let root;
let singalong;
let readalong;
const logger = { warn: vi.fn(), info: vi.fn(), debug: vi.fn(), error: vi.fn() };

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'media-kinds-'));
  const sing = path.join(root, 'singalong');
  write(path.join(sing, 'hymn/manifest.yml'), 'kind: hymns\ncontentType: stanzas\n');
  write(path.join(sing, 'hymn/0012-a-morning-hymn.yml'), 'title: A Morning Hymn\nverses: [[a]]\n');
  write(path.join(sing, 'primary/manifest.yml'), 'kind: songs\nterms:\n  unit: Primary song\n  collection: songbook\n');
  for (let n = 1; n <= 4; n += 1) write(path.join(sing, `primary/000${n}-song-${n}.yml`), `title: Song ${n}\nverses: [[a]]\n`);
  write(path.join(sing, 'campfire/manifest.yml'), 'contentType: stanzas\n');
  write(path.join(sing, 'campfire/0003-around-the-fire.yml'), 'title: Around the Fire\nverses: [[a]]\n');
  for (const n of [1, 2]) write(path.join(sing, `campfire/000${n}-x.yml`), 'title: X\nverses: [[a]]\n');
  write(path.join(sing, 'typo/manifest.yml'), 'kind: poemz\nterms:\n  colour: blue\n');

  const read = path.join(root, 'readalong');
  write(path.join(read, 'poetry/manifest.yml'), 'kind: poems\ncontentType: paragraphs\n');
  write(path.join(read, 'poetry/quiet-hours/index.yml'), 'title: Quiet Hours\neditor: Ivo Penrose\n');
  for (let n = 1; n <= 3; n += 1) {
    write(path.join(read, `poetry/quiet-hours/0${n}.yaml`), `title: Poem ${n}\nauthor: Wren Halloway\nverses: [a]\n`);
  }

  singalong = new SingalongAdapter({ dataPath: sing, mediaPath: path.join(root, 'media'), logger });
  readalong = new ReadalongAdapter({ dataPath: read, mediaPath: path.join(root, 'media'), logger });
});

afterAll(() => { if (root) fs.rmSync(root, { recursive: true, force: true }); });

describe('singalong manifests', () => {
  it('a hymn reads "Hymn 12" in "this hymnbook"', async () => {
    const hymn = await singalong.getItem('singalong:hymn/12');
    const { terms, relations, art } = describeMedia(hymn);
    expect(terms).toMatchObject({ kind: 'hymns', ordinal: 'Hymn 12', collection: 'hymnbook', unit: 'hymn' });
    expect(relations.tree[0]).toMatchObject({ role: 'parent', id: 'singalong:hymn', title: 'Hymns' });
    expect(art.shape).toBe('square');
  });
  it('a Primary song reads "Primary song 3 of 4" with the manifest override', async () => {
    const song = await singalong.getItem('singalong:primary/3');
    expect(describeMedia(song).terms).toMatchObject({ kind: 'songs', ordinal: 'Primary song 3 of 4', collection: 'songbook' });
  });
  it('a manifest with no kind reads the default row: "Track 3 of 3", "collection"', async () => {
    const song = await singalong.getItem('singalong:campfire/3');
    expect(describeMedia(song).terms).toMatchObject({ kind: 'unknown', ordinal: 'Track 3 of 3', collection: 'collection' });
  });
  it('the collection container carries the kind too', async () => {
    const list = await singalong.getList('singalong:primary');
    expect(list.metadata).toMatchObject({ mediaKind: 'songs', mediaTerms: { unit: 'Primary song', collection: 'songbook' } });
    const root = await singalong.getList('singalong:');
    expect(root.items.find((c) => c.id === 'singalong:hymn').metadata.mediaKind).toBe('hymns');
  });
});

describe('readalong poems', () => {
  it('a poem: its place in the collection, the poet as maker, the anthology editor', async () => {
    const poem = await readalong.getItem('readalong:poetry/quiet-hours/02');
    const { terms, relations } = describeMedia(poem);
    expect(terms).toMatchObject({ kind: 'poems', ordinal: 'Poem 2 of 3', collection: 'poem collection', inOrder: true });
    expect(relations.tree).toEqual([{ role: 'parent', kind: 'collection', id: 'readalong:poetry/quiet-hours', title: 'Quiet Hours' }]);
    expect(relations.credits).toEqual([
      { role: 'maker', label: 'Poet', name: 'Wren Halloway' },
      { role: 'owner', label: 'Editor', name: 'Ivo Penrose' },
    ]);
  });
});

describe('the startup check', () => {
  it('logs content.manifest.invalid once per bad value, with the file', () => {
    logger.warn.mockClear();
    expect(singalong.checkManifests()).toBe(2);
    const calls = logger.warn.mock.calls.filter(([event]) => event === 'content.manifest.invalid');
    expect(calls.map(([, data]) => [path.basename(path.dirname(data.file)), data.field, data.value])).toEqual([
      ['typo', 'kind', 'poemz'],
      ['typo', 'terms.colour', 'blue'],
    ]);
    expect(readalong.checkManifests()).toBe(0);
  });
  it('an invalid kind leaves the collection unknown', () => {
    expect(manifestMediaFacts({ kind: 'poemz', terms: { colour: 'blue' } })).toEqual({});
    expect(manifestMediaProblems({ kind: 'books' })).toEqual([]);
    expect(manifestMediaFacts({ kind: 'books' })).toEqual({ mediaKind: 'book' });
  });
});
