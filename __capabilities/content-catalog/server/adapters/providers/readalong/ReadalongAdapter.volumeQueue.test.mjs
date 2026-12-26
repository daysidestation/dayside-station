// A volume's queue is the chapter it plays, under the same id. Seen 2026-12-26: the queue row left the volume out of
// the id, so a screen could not match it to the chapter it was playing and reported position 0 throughout.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { ReadalongAdapter } from './ReadalongAdapter.mjs';

it('a volume queues the whole chapter it would play, and that id leads back to it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'readalong-volume-'));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const chapters = path.join(root, 'data/scripture/nt/kjvf');
  fs.mkdirSync(chapters, { recursive: true });
  fs.mkdirSync(path.join(root, 'media/scripture'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data/scripture/manifest.yml'),
    'resolver: scripture\ntitleGenerator: scripture\ndefaults: { nt: { text: kjvf, audio: kjvf } }\nvolumeTitles: { nt: New Testament }\n');
  fs.writeFileSync(path.join(chapters, '27118-acts-7.yml'), 'duration: 537\nverses:\n  - { verse: 1, text: Then said the high priest }\n');
  const adapter = new ReadalongAdapter({ dataPath: path.join(root, 'data'), mediaPath: path.join(root, 'media') });

  const [row, ...rest] = await adapter.resolvePlayables('readalong:scripture/nt');
  const played = await adapter.getItem('readalong:scripture/nt');
  expect(rest).toEqual([]);
  expect(row.id).toBe(played.id);
  expect(row).toMatchObject({ id: 'readalong:scripture/nt/kjvf/27118', title: played.title, duration: 537,
    metadata: { contentFormat: 'readalong', librarySectionTitle: 'Scripture' } });
  expect(row.title).toBeTruthy();
  expect((await adapter.resolvePlayables(row.id)).map(item => item.id)).toEqual([row.id]);
});
