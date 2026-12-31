import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, afterEach } from 'vitest';
import { ListAdapter } from './ListAdapter.mjs';

describe('ListAdapter content ids', () => {
  let dataPath;
  afterEach(() => fs.rmSync(dataPath, { recursive: true, force: true }));

  const write = (relative, text) => {
    const file = path.join(dataPath, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };

  it('does not read YAML outside the lists tree, and still reads a nested list', () => {
    dataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'list-adapter-'));
    write('household/auth/sample.yml', 'title: fixture-secret\nitems: []\n');
    write('content/lists/watchlists/shelf/nested.yml', 'title: Nested\nitems: []\n');
    const adapter = new ListAdapter({ dataPath });

    for (const name of ['../../../household/auth/sample', 'shelf/../../../../household/auth/sample', '..\\..\\sample']) {
      expect(adapter._loadList('menus', name), name).toBeNull();
      expect(adapter._loadList('watchlists', name), name).toBeNull();
    }
    expect(adapter._loadList('watchlists', 'shelf/nested')).toMatchObject({ title: 'Nested' });
  });
});
