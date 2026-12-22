import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { YamlGenreWordsStore } from './YamlGenreWordsStore.mjs';

describe('YamlGenreWordsStore', () => {
  it('starts empty with no file, and reads back what it saved', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'genre-words-')), 'search', 'genre-words.yml');
    const store = new YamlGenreWordsStore({ file });
    expect(store.load()).toEqual({});
    store.save({ Holiday: ['christmas'] });
    expect(store.load()).toEqual({ Holiday: ['christmas'] });
  });
});
