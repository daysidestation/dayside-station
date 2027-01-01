import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { expect, it } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { DataServicePianoRungLogStore } from './DataServicePianoRungLogStore.mjs';

function fixture(onTestFinished) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-rungs-'));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const dataService = new DataService({ configService: { getDataDir: () => root } });
  const file = dataService.user.resolvePath('apps/piano/rung-log', 'sample');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return { file, dataService };
}

const entry = { at: '2026-11-04T20:00:00Z', game: 'checkers', ladder: 'match', from: 1, to: 2 };

it('appends to existing rung history without discarding unknown fields', ({ onTestFinished }) => {
  const { file, dataService } = fixture(onTestFinished);
  const store = new DataServicePianoRungLogStore({ dataService });
  const prior = { schema: 'piano.rung-log/v1', extra: 'keep', entries: [{ ...entry, note: 'keep' }] };
  fs.writeFileSync(file, yaml.dump(prior));
  const next = { ...entry, from: 2, to: 3 };
  expect(store.append('sample', next)).toBe(true);
  expect(yaml.load(fs.readFileSync(file, 'utf8'))).toEqual({ ...prior, entries: [...prior.entries, next] });
});

it('refuses malformed or unusable rung history and preserves its bytes', ({ onTestFinished }) => {
  const { file, dataService } = fixture(onTestFinished);
  const store = new DataServicePianoRungLogStore({ dataService });
  for (const text of ['entries: [broken\n', 'null\n', 'entries: {}\n',
    'schema: piano.rung-log/v2\nentries: []\n', 'schema: piano.rung-log/v1\nentries: [null]\n']) {
    fs.writeFileSync(file, text);
    expect(() => store.append('sample', entry)).toThrow();
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
  }
  const repaired = { schema: 'piano.rung-log/v1', entries: [entry] };
  fs.writeFileSync(file, yaml.dump(repaired));
  const next = { ...entry, from: 2, to: 3 };
  expect(store.append('sample', next)).toBe(true);
  expect(store.list('sample')).toEqual([entry, next]);
});
