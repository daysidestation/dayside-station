import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../../../../tools/cli/propose-catalog-links.cli.mjs';

const library = {
  games: [
    { system: 'gb', id: 'sample-quest', title: 'Sample Quest' },
    { system: 'gb', id: 'sample-racer', title: 'Sámple Racer' },
    { system: 'gbc', id: 'sample-pets', title: 'Sample Pets' },
    { system: 'snes', id: 'sample-ball', title: 'Sample Ball' },
    { system: 'snes', id: 'nowhere', title: 'Nowhere Else' },
  ],
};
const game = (id, title) => ({ id: `retroarch:${id}`, title });
const catalog = {
  items: [
    game('gb/sample-quest-2-usa', 'Sample Quest 2'),
    game('gb/sample-quest-world', 'Sample Quest'),
    game('gb/racer-usa', 'Racer, The - Sample Edition'),
    game('gb/sample-pets-usa', 'Sample Pets'),
    game('snes/sample-ball-usa', 'Sample Ball'),
    game('snes/sample-ball-europe', 'Sample Ball'),
  ],
};

let dir;
let out;
let err;
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'catalog-links-')); out = ''; err = ''; });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const file = (name, value) => {
  const target = path.join(dir, name);
  writeFileSync(target, typeof value === 'string' ? value : JSON.stringify(value));
  return target;
};
const run = (argv, deps = {}) => runCli(argv, {
  stdout: text => { out += text; }, stderr: text => { err += text; },
  fetch: () => { throw new Error('no request expected'); }, ...deps,
});
const runLists = (left = library, right = catalog) =>
  run(['--library', file('library.json', left), '--catalog', file('catalog.json', right)]);
/** The table's line for a game: the paste lines below it never start with `<system>/<id>`. */
const row = id => out.split('\n').find(line => line.startsWith(`${id} `));

describe('propose-catalog-links', () => {
  it('prints one row per library game with the proposed id and how it matched', async () => {
    expect(await runLists()).toBe(0);
    for (const { system, id } of library.games) {
      expect(out.split('\n').filter(line => line.startsWith(`${system}/${id} `))).toHaveLength(1);
    }
    expect(row('gb/sample-quest')).toMatch(/ gb\/sample-quest-world +same title$/);
    expect(row('gb/sample-racer')).toMatch(/ gb\/racer-usa +close title +CHECK: extra words: edition$/);
  });

  it('marks a match on another system and a tie for a person to check', async () => {
    await runLists();
    expect(row('gbc/sample-pets')).toMatch(/ gb\/sample-pets-usa +same title +CHECK: different system$/);
    expect(row('snes/sample-ball')).toMatch(/ snes\/sample-ball-usa +same title +CHECK: ties with snes\/sample-ball-europe$/);
  });

  it('prefers the same system to a copy on another one', async () => {
    await runLists({ games: [{ system: 'gbc', id: 'sample', title: 'Sample' }] },
      { items: [game('gb/sample', 'Sample'), game('gbc/sample-usa', 'Sample')] });
    expect(row('gbc/sample')).toMatch(/ gbc\/sample-usa +same title +CHECK: same title on another system: gb\/sample$/);
  });

  it('names the same title it passed over on another system for a close one on its own', async () => {
    await runLists({ games: [{ system: 'gbc', id: 'sample', title: 'Sample' }] },
      { items: [game('gb/sample', 'Sample'), game('gbc/sample-2', 'Sample 2')] });
    expect(row('gbc/sample')).toMatch(/ gbc\/sample-2 +close title +CHECK: extra words: 2; same title on another system: gb\/sample$/);
  });

  it('leaves bracketed tags out, so the same title beats a sequel', async () => {
    await runLists({ games: [{ system: 'gb', id: 'sample-quest', title: 'Sample Quest' }] },
      { items: [game('gb/quest-2', 'Sample Quest 2'), game('gb/quest', 'Sample Quest (USA, Europe) (Rev 1) [!]')] });
    expect(row('gb/sample-quest')).toMatch(/ gb\/quest +same title$/);
  });

  it('marks a close title with extra words, and not one that only orders the words another way', async () => {
    await runLists({ games: [{ system: 'gb', id: 'sample-quest', title: 'Sample Quest' }, { system: 'gb', id: 'racer', title: 'Sample Racer' }] },
      { items: [game('gb/quest-2', 'Sample Quest 2'), game('gb/racer', 'Racer - Sample')] });
    expect(row('gb/sample-quest')).toMatch(/ gb\/quest-2 +close title +CHECK: extra words: 2$/);
    expect(row('gb/racer')).toMatch(/ gb\/racer +close title$/);
  });

  it('counts a repeated word as an extra word', async () => {
    await runLists({ games: [{ system: 'gb', id: 'sample-quest', title: 'Sample Quest' }] },
      { items: [game('gb/quest', 'Sample Quest Sample')] });
    expect(row('gb/sample-quest')).toMatch(/ gb\/quest +close title +CHECK: extra words: sample$/);
  });

  it('does not match a title that repeats a word the catalog has once', async () => {
    await runLists({ games: [{ system: 'gb', id: 'sample-sample', title: 'Sample Sample' }] },
      { items: [game('gb/sample', 'Sample')] });
    expect(row('gb/sample-sample')).toMatch(/no candidate$/);
  });

  it('keeps "a" as a word of the title, so "Sample A" is not "Sample"', async () => {
    await runLists({ games: [{ system: 'gb', id: 'sample', title: 'Sample' }] },
      { items: [game('gb/sample-a', 'Sample A')] });
    expect(row('gb/sample')).toMatch(/ gb\/sample-a +close title +CHECK: extra words: a$/);
  });

  it('says so when a game has no candidate', async () => {
    await runLists();
    expect(row('snes/nowhere')).toMatch(/no candidate$/);
  });

  it('gives the lines to paste, by system, and none for a game without a candidate', async () => {
    await runLists();
    const paste = out.slice(out.indexOf('Lines to paste'));
    expect(paste).toContain([
      'gb:',
      '  # sample-quest',
      '    catalog_id: gb/sample-quest-world',
      '  # sample-racer (CHECK: extra words: edition)',
      '    catalog_id: gb/racer-usa',
    ].join('\n'));
    expect(paste).toContain('  # sample-pets (CHECK: different system)\n    catalog_id: gb/sample-pets-usa');
    expect(paste).not.toContain('nowhere');
  });

  it('writes no file', async () => {
    await runLists();
    expect(readdirSync(dir).sort()).toEqual(['catalog.json', 'library.json']);
  });

  it('exits 2 and prints no rows when a list cannot be read', async () => {
    const good = file('library.json', library);
    for (const bad of [path.join(dir, 'missing.json'), file('broken.json', '{'), file('other.json', { ok: true })]) {
      out = ''; err = '';
      expect(await run(['--library', good, '--catalog', bad])).toBe(2);
      expect(out).toBe('');
      expect(err).toContain(bad);
    }
    expect(await run([])).toBe(2);
    expect(err).toContain('Usage');
  });

  describe('from a base address', () => {
    const answers = {
      '/api/v1/emulator/library': library,
      '/api/v1/list/retroarch': { items: [{ id: 'retroarch:gb' }, { id: 'retroarch:snes' }] },
      '/api/v1/list/retroarch:gb': { items: catalog.items.slice(0, 4) },
      '/api/v1/list/retroarch:snes': { items: catalog.items.slice(4) },
    };
    const station = (asked, failing = null) => async (url, init = {}) => {
      const { origin, pathname } = new URL(url);
      asked.push(`${init.method ?? 'GET'} ${origin}${pathname}`);
      return pathname === failing || !answers[pathname]
        ? { ok: false, status: 503, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => answers[pathname] };
    };

    it('reads the library and every console with GET, and proposes the same', async () => {
      await runLists();
      const fromFiles = out;
      out = '';
      const asked = [];
      expect(await run(['--base', 'http://station.example/'], { fetch: station(asked) })).toBe(0);
      expect(out).toBe(fromFiles);
      expect(asked.sort()).toEqual(Object.keys(answers).map(p => `GET http://station.example${p}`).sort());
    });

    it('exits 2 when one console cannot be read', async () => {
      expect(await run(['--base', 'http://station.example'], { fetch: station([], '/api/v1/list/retroarch:snes') })).toBe(2);
      expect(out).toBe('');
      expect(err).toContain('/api/v1/list/retroarch:snes');
    });
  });
});
