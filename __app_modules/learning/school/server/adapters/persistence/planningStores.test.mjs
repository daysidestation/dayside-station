import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { YamlAcademicPeriodStore } from './YamlAcademicPeriodStore.mjs';
import { YamlMilestoneStore } from './YamlMilestoneStore.mjs';
import { YamlPassOverrideStore } from './YamlPassOverrideStore.mjs';

let root, options;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'school-plans-'));
  options = { configService: { getHouseholdPath: relative => path.join(root, relative) }, logger: { error: vi.fn() } };
});
afterEach(() => fs.rmSync(root, { force: true, recursive: true }));

const edit = { at: 'now', editedBy: 'teacher' };
const extension = { extra: { source: 'import' } };
const oldEdit = { at: 'then', editedBy: 'parent', ...extension };
const mark = { id: 'm1', learnerId: 'other', courseId: 'math', unitId: 'math.01', dueBy: '2026-09-01', ...extension };
const read = file => yaml.load(fs.readFileSync(file, 'utf8'));

function seed(name, value) {
  const file = path.join(root, 'school/plans', name + '.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, yaml.dump(value));
  return file;
}

async function denyRead(file, run) {
  const original = fs.readFileSync(file);
  const readFile = fs.readFileSync;
  const spy = vi.spyOn(fs, 'readFileSync').mockImplementation((name, ...args) => {
    if (name === file) throw Object.assign(new Error('read denied'), { code: 'EACCES' });
    return readFile(name, ...args);
  });
  try { await run(); } finally { spy.mockRestore(); }
  expect(fs.readFileSync(file)).toEqual(original);
}

describe('School planning records', () => {
  it('keeps extra calendar fields and all earlier edits when periods change', async () => {
    const file = seed('periods', { periods: [], history: [oldEdit], ...extension });
    const store = new YamlAcademicPeriodStore(options);
    await store.replacePeriods([], edit);
    expect(read(file)).toEqual({ periods: [], history: [oldEdit, { ...edit, periods: [] }], ...extension });
  });

  it('refuses an unreadable calendar and accepts a retry after access returns', async () => {
    const file = seed('periods', { periods: [], ...extension });
    const store = new YamlAcademicPeriodStore(options);
    await denyRead(file, async () => {
      await expect(store.replacePeriods([], edit)).rejects.toThrow(/cannot be read/);
    });
    await store.replacePeriods([], edit);
    expect(read(file)).toMatchObject({ ...extension, history: [edit] });
  });

  it('keeps earlier milestone edits, extra fields and sibling targets', async () => {
    const file = seed('milestones', { milestones: [mark], history: [oldEdit], ...extension });
    const store = new YamlMilestoneStore(options);
    await store.replaceForLearner('learner', [], edit);
    expect(read(file)).toEqual({ milestones: [mark], history: [oldEdit, { ...edit, milestones: [mark] }], ...extension });
  });

  it('refuses an unreadable milestone plan and retries both replacement methods', async () => {
    const file = seed('milestones', { milestones: [mark] });
    const store = new YamlMilestoneStore(options);
    await denyRead(file, async () => {
      await expect(store.replace([], edit)).rejects.toThrow(/cannot be read/);
      await expect(store.replaceForLearner('learner', [], edit)).rejects.toThrow(/cannot be read/);
    });
    await store.replaceForLearner('learner', [], edit);
    expect(store.list()).toEqual([mark]);
    await store.replace([], edit);
    expect(store.history().map(row => row.count)).toEqual([1, 0]);
  });

  it('keeps unrelated pass marks, extra fields and the original edit history', async () => {
    const file = seed('pass-overrides', { overrides: { math: 90, art: 70 }, history: [oldEdit], ...extension });
    const store = new YamlPassOverrideStore(options);
    await store.set('art', null, edit);
    expect(read(file)).toEqual({ overrides: { math: 90 }, ...extension,
      history: [oldEdit, { ...edit, unitId: 'art', percent: null }] });
  });

  it('refuses unreadable pass marks and resumes after access returns', async () => {
    const file = seed('pass-overrides', { overrides: { math: 90 } });
    const store = new YamlPassOverrideStore(options);
    await denyRead(file, async () => {
      await expect(store.set('art', 70, edit)).rejects.toThrow(/cannot be read/);
    });
    await store.set('art', 70, edit);
    expect(store.all()).toEqual({ math: 90, art: 70 });
    expect(store.history()).toHaveLength(1);
  });

  it.each([
    ['periods', { periods: [] }, () => new YamlAcademicPeriodStore(options), store => store.replacePeriods([])],
    ['milestones', { milestones: [] }, () => new YamlMilestoneStore(options), store => store.replace([])],
    ['pass-overrides', { overrides: {} }, () => new YamlPassOverrideStore(options), store => store.set('math', 75)],
  ])('protects damaged %s records and retries the same store after repair', async (name, good, create, save) => {
    const file = seed(name, good);
    const store = create();
    for (const broken of ['[', '', '[]', '{}', yaml.dump({ ...good, history: 'invalid' }), yaml.dump({ ...good, history: [null] })]) {
      fs.writeFileSync(file, broken);
      await expect(save(store)).rejects.toThrow(/cannot be read/);
      expect(fs.readFileSync(file, 'utf8')).toBe(broken);
    }
    fs.writeFileSync(file, yaml.dump(good));
    await save(store);
    expect(read(file).history).toHaveLength(1);
  });
});
