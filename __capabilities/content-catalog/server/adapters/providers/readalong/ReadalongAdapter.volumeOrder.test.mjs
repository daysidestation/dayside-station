import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { ReadalongAdapter } from './ReadalongAdapter.mjs';

function store(manifest) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'readalong-order-'));
  const collection = path.join(root, 'canon');
  for (const dir of ['alpha', 'beta', 'gamma']) fs.mkdirSync(path.join(collection, dir), { recursive: true });
  fs.writeFileSync(path.join(collection, 'manifest.yml'), manifest);
  return new ReadalongAdapter({ dataPath: root, mediaPath: root });
}

describe('a collection lists its volumes', () => {
  it('in the order its manifest places them', async () => {
    const readalong = store('volumeNames:\n  alpha: First\n  beta: Second\n  gamma: Third\n'
      + 'volumeSort:\n  gamma: "01 Third"\n  alpha: "02 First"\n  beta: "03 Second"\n');
    const list = await readalong.getList('readalong:canon');
    expect(list.items.map((item) => item.title)).toEqual(['Third', 'First', 'Second']);
  });

  it('in folder order when the manifest places none', async () => {
    const readalong = store('volumeNames:\n  gamma: A last folder\n');
    const list = await readalong.getList('readalong:canon');
    expect(list.items.map((item) => item.id)).toEqual(['readalong:canon/alpha', 'readalong:canon/beta', 'readalong:canon/gamma']);
  });
});
