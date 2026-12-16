import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { YamlClueHistory } from "./YamlClueHistory.mjs";

const roots = [];
const EXP = 'experience-a';

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'clue-history-'));
  roots.push(root);
  return { root, store: new YamlClueHistory({ historyDir: root }) };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true })));
});

describe('YamlClueHistory', () => {
  it('keeps each experience in its own file, named for the experience id', async () => {
    const { root, store } = await fixture();
    await store.append(EXP, 'game-a:set', { key: 's:0:0', clue_id: 'rabbit' });
    await store.append('experience-b', 'game-a:set', { key: 's:0:0', clue_id: 'duck' });
    expect(store.fileFor(EXP)).toBe(path.join(root, `${EXP}.yml`));
    expect((await fs.readdir(root)).sort()).toEqual([`${EXP}.yml`, 'experience-b.yml']);
    await expect(store.list(EXP, 'game-a:set')).resolves.toEqual([{ key: 's:0:0', clue_id: 'rabbit' }]);
    await expect(store.list('experience-b', 'game-a:set')).resolves.toEqual([{ key: 's:0:0', clue_id: 'duck' }]);
  });

  it('reads a history file already written at <historyDir>/<experience id>.yml', async () => {
    const { root, store } = await fixture();
    await fs.writeFile(path.join(root, `${EXP}.yml`), 'version: 1\ndefinitions:\n  game-a:set:\n    - key: old:0\n      clue_id: rabbit\n');
    await expect(store.list(EXP, 'game-a:set')).resolves.toEqual([{ key: 'old:0', clue_id: 'rabbit' }]);
  });

  it('refuses an experience id that is not a plain file name', async () => {
    const { store } = await fixture();
    for (const bad of ['', '../x', 'a/b', '.hidden', null]) {
      await expect(store.list(bad, 'game-a:set')).rejects.toThrow('invalid experience id');
    }
  });

  it('appends in order and deduplicates an idempotency key', async () => {
    const { store } = await fixture();
    await store.append(EXP, 'game-a:set', { key: 's:0:0', clue_id: 'rabbit' });
    await store.append(EXP, 'game-a:set', { key: 's:1:0', clue_id: 'duck' });
    await store.append(EXP, 'game-a:set', { key: 's:0:0', clue_id: 'wrong' });
    await expect(store.list(EXP, 'game-a:set')).resolves.toEqual([
      { key: 's:0:0', clue_id: 'rabbit' },
      { key: 's:1:0', clue_id: 'duck' },
    ]);
  });

  it('does not lose overlapping appends', async () => {
    const { store } = await fixture();
    await Promise.all([
      store.append(EXP, 'game-a:set', { key: 's:0:0', clue_id: 'rabbit' }),
      store.append(EXP, 'game-a:set', { key: 's:1:0', clue_id: 'duck' }),
    ]);
    await expect(store.list(EXP, 'game-a:set')).resolves.toEqual([
      { key: 's:0:0', clue_id: 'rabbit' },
      { key: 's:1:0', clue_id: 'duck' },
    ]);
  });

  it('isolates definitions and replaces only the requested definition', async () => {
    const { store } = await fixture();
    await store.append(EXP, 'game-a:other', { key: 'other:0', clue_id: 'camel' });
    await store.append(EXP, 'game-a:set', { key: 'old:0', clue_id: 'old' });
    await store.replace(EXP, 'game-a:set', [{ key: 'real:0', clue_id: 'rabbit' }]);
    await expect(store.list(EXP, 'game-a:set')).resolves.toEqual([{ key: 'real:0', clue_id: 'rabbit' }]);
    await expect(store.list(EXP, 'game-a:other')).resolves.toEqual([{ key: 'other:0', clue_id: 'camel' }]);
  });

  it('fails closed on malformed stored YAML', async () => {
    const { root, store } = await fixture();
    await fs.writeFile(path.join(root, `${EXP}.yml`), 'version: 1\ndefinitions:\n  game-a:set: nope\n');
    await expect(store.list(EXP, 'game-a:set')).rejects.toThrow('invalid clue history');
  });

  it('rejects empty definition, key, and clue identifiers', async () => {
    const { store } = await fixture();
    await expect(store.append(EXP, '', { key: 'x', clue_id: 'rabbit' })).rejects.toThrow('definition id');
    await expect(store.append(EXP, 'game-a:set', { key: '', clue_id: 'rabbit' })).rejects.toThrow('entry');
    await expect(store.append(EXP, 'game-a:set', { key: 'x', clue_id: '' })).rejects.toThrow('entry');
  });
});
