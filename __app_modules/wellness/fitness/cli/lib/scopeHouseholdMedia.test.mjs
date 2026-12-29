import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { run } from './scopeHouseholdMedia.mjs';

const DATE = '2026-10-10';
let root, ctx, lines;
const log = (line) => lines.push(line);
const media = (...parts) => path.join(root, 'media', 'fitness', ...parts);
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const record = (folder, id) => put(path.join(root, 'data', folder, 'fitness', 'log', DATE, `${id}.yml`), `sessionId: '${id}'\n`);
const files = () => fs.readdirSync(root, { recursive: true }).map(String).filter((name) => fs.statSync(path.join(root, name)).isFile()).sort();

const [OWNED, SHARED, ORPHAN] = ['20261010020000', '20261010021500', '20261010023000'];
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-media-'));
  ctx = { mediaDir: path.join(root, 'media'), dataDir: path.join(root, 'data') };
  lines = [];
  for (const id of [OWNED, SHARED, ORPHAN]) {
    put(media('sessions', DATE, id, 'screenshots', 'f0.jpg'), `${id}-0`);
    put(media('sessions', DATE, id, 'snapshots.yml'), 'captures: []\n');
  }
  record('household', OWNED); record('household', SHARED); record('household-second', SHARED);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it('SD05.4: lists the folders and moves nothing by default', async () => {
  const before = files();
  const report = await run([], ctx, { log });
  expect(files()).toEqual(before);
  expect(report).toMatchObject({
    applied: false, moved: [],
    owned: [{ id: OWNED, households: ['default'], files: 2 }],
    shared: [{ id: SHARED, households: ['default', 'second'] }],
    unclaimed: [{ id: ORPHAN, households: [] }],
  });
  expect(lines.at(-1)).toContain('Dry run');
});

it('SD05.4: --apply moves only what has one owner, and can be run again', async () => {
  await run(['--apply'], ctx, { log });
  expect(fs.readFileSync(media('households', 'default', 'sessions', DATE, OWNED, 'screenshots', 'f0.jpg'), 'utf8')).toBe(`${OWNED}-0`);
  expect(fs.readdirSync(media('sessions', DATE)).sort()).toEqual([SHARED, ORPHAN]);
  expect(files()).toHaveLength(9);
  const after = files();
  expect(await run(['--apply'], ctx, { log })).toMatchObject({ owned: [], moved: [] });
  expect(files()).toEqual(after);
});

it('SD05.4: a name taken by different content stays where it is and is reported', async () => {
  const target = media('households', 'default', 'sessions', DATE, OWNED);
  put(path.join(target, 'screenshots', 'f0.jpg'), 'newer');
  put(path.join(target, 'snapshots.yml'), 'captures: []\n');
  const { kept } = await run(['--apply'], ctx, { log });
  expect(kept).toMatchObject([{ id: OWNED, moved: 1, kept: ['screenshots/f0.jpg'] }]);
  expect(fs.readFileSync(path.join(target, 'screenshots', 'f0.jpg'), 'utf8')).toBe('newer');
  expect(fs.readFileSync(media('sessions', DATE, OWNED, 'screenshots', 'f0.jpg'), 'utf8')).toBe(`${OWNED}-0`);
});
