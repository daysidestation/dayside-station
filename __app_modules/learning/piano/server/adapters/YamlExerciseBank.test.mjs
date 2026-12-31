import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { YamlExerciseBank } from './YamlExerciseBank.mjs';

const roots = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe('YamlExerciseBank', () => {
  it('walks visible nested categories and resolves path-based seed ids', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'exercise-bank-'));
    roots.push(root);
    const music = path.join(root, 'music');
    await fs.mkdir(path.join(music, 'chords', 'triads'), { recursive: true });
    await fs.mkdir(path.join(music, '_archive'), { recursive: true });
    await fs.writeFile(path.join(music, 'index.yml'), 'title: Music\n');
    await fs.writeFile(path.join(music, 'chords', 'index.yml'), 'title: Chords\n');
    await fs.writeFile(path.join(music, 'chords', 'triads', 'c-major.yml'), 'id: c-major\n');

    const bank = new YamlExerciseBank({ contentDir: root });
    expect(bank.available()).toBe(true);
    expect(bank.listCategories()).toEqual(['chords', 'chords/triads']);
    expect(bank.listSeeds('chords/triads')).toEqual(['chords/triads/c-major']);
    expect(bank.getSeed('chords/triads/c-major')).toEqual({ id: 'c-major' });
    expect(bank.getSeed('../escape')).toBeNull();
  });

  it('gives a new revision when a seed is edited, added or removed, and only then', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'exercise-bank-'));
    roots.push(root);
    const music = path.join(root, 'music');
    await fs.mkdir(path.join(music, 'drills', 'hanon'), { recursive: true });
    await fs.mkdir(path.join(music, 'scales'), { recursive: true });
    const seed = path.join(music, 'drills', 'hanon', '001.yml');
    await fs.writeFile(seed, 'title: One\n');
    await fs.writeFile(path.join(music, 'scales', 'modes.yml'), 'title: Modes\n');
    const bank = new YamlExerciseBank({ contentDir: root });
    const seen = [];
    const changed = () => { seen.push(bank.revision(['drills/hanon', 'scales/modes'])); return seen.at(-1) !== seen.at(-2); };
    changed();
    expect(changed()).toBe(false);
    await fs.writeFile(seed, 'title: One, edited\n');
    expect(changed()).toBe(true);
    await fs.writeFile(path.join(music, 'scales', 'modes.yml'), 'title: All modes\n');
    expect(changed()).toBe(true);
    await fs.writeFile(path.join(music, 'drills', 'hanon', '002.yml'), 'title: Two\n');
    expect(changed()).toBe(true);
    await fs.rm(seed);
    expect(changed()).toBe(true);
    expect(changed()).toBe(false);
  });
});
