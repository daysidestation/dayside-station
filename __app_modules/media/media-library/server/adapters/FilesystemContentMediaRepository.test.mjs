import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FilesystemContentMediaRepository } from './FilesystemContentMediaRepository.mjs';

describe('FilesystemContentMediaRepository singalong collections', () => {
  let root; let repository;
  const write = (relative, text = 'x') => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'content-media-'));
    write('singalong/hymn/0002-sample.mp3');
    write('singalong/0003-loose.mp3');
    write('elsewhere/0004-other.mp3');
    repository = new FilesystemContentMediaRepository({
      singalongMediaPath: path.join(root, 'singalong'),
      singalongDataPath: path.join(root, 'data'),
      readalongAudioPath: path.join(root, 'readalong/audio'),
      readalongVideoPath: path.join(root, 'readalong/video'),
    });
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('serves a song from a collection inside the singalong root', async () => {
    expect((await repository.findSingalong('hymn', '2')).kind).toBe('found');
  });

  it.each([
    ['..', '3'],
    ['.', '3'],
    ['../elsewhere', '4'],
    ['hymn/../../elsewhere', '4'],
  ])('refuses the collection %s, which is not a folder inside the singalong root', async (collection, id) => {
    expect(await repository.findSingalong(collection, id)).toEqual({ kind: 'forbidden' });
  });
});
