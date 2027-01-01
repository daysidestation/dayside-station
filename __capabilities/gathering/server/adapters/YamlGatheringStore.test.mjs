import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import yaml from 'js-yaml';
import { YamlGatheringStore } from './YamlGatheringStore.mjs';

let root, directory, store;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'gatherings-'));
  directory = path.join(root, 'state', 'gatherings');
  store = new YamlGatheringStore({ directory: () => directory });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const record = (id = 'g1', rest = {}) => ({
  version: 1, id, state: 'open', number: 3, openedAt: '2026-01-01T10:00:00.000Z', lastInputAt: '2026-01-01T10:05:00.000Z',
  attendees: [{ id: 'a1', person: 'alex', name: 'Alex', visitor: false, from: 'home' }],
  visits: [{ id: 'v1', attendeeId: 'a1', screenId: 'page', shared: false }],
  activities: [], program: null, ...rest,
});
const fileOf = (id, extension = 'yml') => path.join(directory, `${id}.${extension}`);
const put = (id, text, extension) => { mkdirSync(directory, { recursive: true }); writeFileSync(fileOf(id, extension), text); };

it('keeps one file for each open gathering and deletes it', () => {
  expect(store.readAll()).toEqual([]);
  store.save(record('g1'));
  store.save(record('g2'));
  expect(new YamlGatheringStore({ directory: () => directory }).readAll()).toEqual([{ id: 'g1', record: record('g1') }, { id: 'g2', record: record('g2') }]);
  store.remove('g1');
  store.remove('g1');
  expect(existsSync(fileOf('g1'))).toBe(false);
  expect(store.readAll()).toHaveLength(1);
});

it('updates the file that is there and keeps its extra fields and mode', () => {
  const before = record();
  before.note = 'kept';
  before.attendees[0].colour = 'green';
  put('g1', yaml.dump(before), 'yaml');
  chmodSync(fileOf('g1', 'yaml'), 0o600);
  store.save(record('g1', { number: 4 }));
  const after = yaml.load(readFileSync(fileOf('g1', 'yaml'), 'utf8'));
  expect(after).toEqual({ ...before, number: 4 });
  expect(statSync(fileOf('g1', 'yaml')).mode & 0o777).toBe(0o600);
  expect(existsSync(fileOf('g1'))).toBe(false);
});

it('a damaged file is refused and left byte for byte', () => {
  const whole = yaml.dump(record('whole'));
  const damaged = { torn: 'version: 1\nid: [', blank: '', other: yaml.dump(record('somebody-else')), newer: yaml.dump({ ...record('newer'), version: 2 }) };
  put('whole', whole);
  for (const [id, text] of Object.entries(damaged)) put(id, text);
  const all = new Map(store.readAll().map(row => [row.id, row]));
  expect(all.get('whole').record).toEqual(record('whole'));
  for (const [id, text] of Object.entries(damaged)) {
    expect(all.get(id).error, id).toBeInstanceOf(Error);
    expect(all.get(id).record, id).toBeUndefined();
    expect(() => store.save(record(id)), id).toThrow();
    expect(() => store.remove(id), id).toThrow();
    expect(readFileSync(fileOf(id), 'utf8'), id).toBe(text);
  }
  put('torn', yaml.dump(record('torn')));
  store.save(record('torn', { number: 9 }));
  expect(store.readAll().find(({ id }) => id === 'torn').record.number).toBe(9);
});

it('reads one that ended and could not be deleted', () => {
  store.save(record());
  store.save(record('g1', { state: 'ended' }));
  expect(store.readAll()[0].record.state).toBe('ended');
});

it('refuses a link and two files for one gathering', () => {
  const target = path.join(root, 'elsewhere.yml');
  writeFileSync(target, yaml.dump(record('linked')));
  mkdirSync(directory, { recursive: true });
  symlinkSync(target, fileOf('linked'));
  put('double', yaml.dump(record('double')));
  put('double', yaml.dump(record('double')), 'yaml');
  expect(store.readAll().map(({ id, error }) => [id, error?.code])).toEqual(expect.arrayContaining([['linked', expect.any(String)], ['double', 'YAML_AMBIGUOUS']]));
  expect(() => store.save(record('linked', { number: 9 }))).toThrow();
  expect(readFileSync(target, 'utf8')).toBe(yaml.dump(record('linked')));
});
