/**
 * A readalong collection's picture (2026-12-11): Remedy's poems had none anywhere
 * (continue, queue, text browse), although every MP3 carries an embedded cover
 * (ID3 APIC). The order is: a cover file walked up from the folder, then the
 * picture embedded in the folder's first track, then the collection icon, else null.
 * Real temp tree; the tag reader is stubbed.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ReadalongAdapter } from './ReadalongAdapter.mjs';

function write(file, body = '') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const COVER_URL = '/api/v1/local-content/collection-cover/readalong/poetry/remedy';

let root; let data; let media;

function adapterWith({ picture = true } = {}) {
  const a = new ReadalongAdapter({ dataPath: data, mediaPath: media });
  a._parseFile = vi.fn(async () => ({
    common: { picture: picture ? [{ format: 'image/jpeg', data: new Uint8Array(JPEG) }] : [] },
    format: { duration: 60 },
  }));
  return a;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-embedded-cover-'));
  data = path.join(root, 'content', 'readalong');
  media = path.join(root, 'media', 'audio', 'readalong');
  write(path.join(data, 'poetry/manifest.yml'), 'contentType: paragraphs\n');
  for (const n of ['01', '02', '10']) {
    write(path.join(data, `poetry/remedy/${n}.yaml`), `title: Poem ${n}\nauthor: A\nverses: [[x]]\n`);
    write(path.join(media, `poetry/remedy/${n}.mp3`), 'id3');
  }
});

afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('ReadalongAdapter collection picture: cover file, embedded, icon, null', () => {
  it('a cover file in the folder wins, and no track is read', async () => {
    write(path.join(media, 'poetry/remedy/cover.jpg'), 'jpg');
    const a = adapterWith();
    expect(await a._collectionThumbnail('poetry', 'remedy')).toMatch(new RegExp(`^${COVER_URL}\\?v=[0-9a-z]+$`));
    expect(a._parseFile).not.toHaveBeenCalled();
  });

  it('a cover file put in place later is a new address, so a client\'s day-long copy is not shown', async () => {
    write(path.join(media, 'poetry/remedy/cover.jpg'), 'jpg');
    const before = await adapterWith()._collectionThumbnail('poetry', 'remedy');
    await new Promise((r) => setTimeout(r, 20));
    write(path.join(media, 'poetry/remedy/cover.jpg'), 'a different picture');
    const after = await adapterWith()._collectionThumbnail('poetry', 'remedy');
    expect(after).not.toBe(before);
  });

  it('with no cover file, the picture embedded in the first track (by file number)', async () => {
    const a = adapterWith();
    expect(await a._collectionThumbnail('poetry', 'remedy')).toBe(COVER_URL);
    expect(a._parseFile).toHaveBeenCalledTimes(1);
    expect(a._parseFile.mock.calls[0][0]).toBe(path.join(media, 'poetry/remedy/01.mp3'));
  });

  it('with no embedded picture either, the collection icon', async () => {
    write(path.join(data, 'poetry/icon.svg'), '<svg/>');
    const a = adapterWith({ picture: false });
    expect(await a._collectionThumbnail('poetry', 'remedy')).toBe('/api/v1/local-content/collection-icon/readalong/poetry');
  });

  it('nothing at all: null', async () => {
    expect(await adapterWith({ picture: false })._collectionThumbnail('poetry', 'remedy')).toBeNull();
  });

  it('a failed tag read is no picture, not an error', async () => {
    const a = adapterWith();
    a._parseFile.mockRejectedValueOnce(new Error('bad mp3'));
    expect(await a._collectionThumbnail('poetry', 'remedy')).toBeNull();
  });
});

describe('ReadalongAdapter.resolveEmbeddedCover', () => {
  it('answers the bytes and type of the first track\'s picture, read once', async () => {
    const a = adapterWith();
    const first = await a.resolveEmbeddedCover('poetry', 'remedy');
    expect(first.mimeType).toBe('image/jpeg');
    expect(Buffer.compare(first.buffer, JPEG)).toBe(0);
    await a.resolveEmbeddedCover('poetry', 'remedy');
    await a._collectionThumbnail('poetry', 'remedy');
    expect(a._parseFile).toHaveBeenCalledTimes(1);
  });

  it('null for an unsafe path, a missing folder, or a picture that is not an image', async () => {
    const a = adapterWith();
    expect(await a.resolveEmbeddedCover('poetry', '../secret')).toBeNull();
    expect(await a.resolveEmbeddedCover('../x', 'remedy')).toBeNull();
    expect(await a.resolveEmbeddedCover('poetry', 'nope')).toBeNull();
    const b = adapterWith();
    b._parseFile.mockResolvedValueOnce({ common: { picture: [{ format: 'text/html', data: new Uint8Array([1]) }] } });
    expect(await b.resolveEmbeddedCover('poetry', 'remedy')).toBeNull();
  });
});

describe('a poem and its collection carry the picture', () => {
  it('a poem item\'s thumbnail is its folder\'s picture', async () => {
    const item = await adapterWith().getItem('readalong:poetry/remedy/02');
    expect(item.thumbnail).toBe(COVER_URL);
  });

  it('the queue of the collection (resolvePlayables) carries it on each item', async () => {
    const items = await adapterWith().resolvePlayables('readalong:poetry/remedy');
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((item) => item.thumbnail === COVER_URL)).toBe(true);
  });

  it('the collection\'s folder row in the list has it', async () => {
    const list = await adapterWith().getList('readalong:poetry');
    expect(list.items.find((item) => item.id === 'readalong:poetry/remedy').thumbnail).toBe(COVER_URL);
  });

  it('poemCollections names each collection\'s picture for the text library', async () => {
    const [remedy] = await adapterWith().poemCollections();
    expect(remedy).toEqual({ collection: 'remedy', count: 3 });
    expect(await adapterWith().poemCollectionThumbnail('remedy')).toBe(COVER_URL);
  });
});
