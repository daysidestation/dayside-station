import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LifePlan } from '../../domain/entities/LifePlan.mjs';
import { LifePlanOperations } from '../../application/LifePlanOperations.mjs';
import { YamlLifePlanStore } from './YamlLifePlanStore.mjs';

let root, file, store;
const user = 'sample';
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'life-plan-'));
  fs.mkdirSync(path.join(root, user));
  file = path.join(root, user, 'lifeplan.yml');
  store = new YamlLifePlanStore({ basePath: root });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it('keeps handwritten fields with their original plan, purpose and surviving entities', () => {
  const original = {
    extension: { revision: 2 }, purpose: { statement: 'Keep learning', annotation: 'from notebook' },
    goals: [{ id: 'remove', extra: 'removed' }, { id: 'keep', extra: 'kept' }],
    values: [{ id: 'a', extra: 1 }, { id: 'b', extra: 2 }],
    feedback: [{ date: '2026-01-01', content: 'A', extra: true }],
    dependencies: [{ type: 'resource', blocked_goal: 'keep', resource: 'time', extra: true }],
    ceremony_records: [{ type: 'cycle', date: '2026-01-01', extra: true }],
  };
  fs.writeFileSync(file, yaml.dump(original), { mode: 0o600 });
  const plan = store.load(user);
  plan.purpose.statement = 'Learn together';
  plan.goals = [{ id: 'keep', name: 'Revised' }, { id: 'new', name: 'New' }];
  plan.values.reverse();
  const latest = { ...original, extension: { revision: 3 } };
  fs.writeFileSync(file, yaml.dump(latest));
  store.save(user, plan);
  const result = yaml.load(fs.readFileSync(file, 'utf8'));
  expect(result.extension).toEqual(latest.extension);
  expect(result.purpose).toMatchObject({ statement: 'Learn together', annotation: 'from notebook' });
  expect(result.goals).toMatchObject([{ id: 'keep', extra: 'kept', name: 'Revised' }, { id: 'new' }]);
  expect(result.goals[1]).not.toHaveProperty('extra');
  expect(result.values).toMatchObject([...original.values].reverse());
  for (const key of ['feedback', 'dependencies', 'ceremony_records']) expect(result[key][0].extra).toBe(true);
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
});

it('refuses to replace a plan damaged after load with an earlier snapshot', () => {
  store.save(user, new LifePlan({ goals: [{ id: 'first' }] }));
  const snapshot = store.load(user);
  for (const text of ['goals: [', '', '{}', 'false', '[]', 'goals: wrong', 'values: [null]', 'purpose: 9']) {
    fs.writeFileSync(file, text);
    expect(() => store.save(user, snapshot), text).toThrow();
    expect(() => store.save(user, { goals: [] }), text).toThrow();
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
  }
});

it('keeps zero resource amounts and thresholds when changing the plan cadence', () => {
  const dependency = { type: 'resource', resource: 'time', blocked_goal: 'sample', current: 0, threshold: 0 };
  fs.writeFileSync(file, yaml.dump({ dependencies: [dependency] }));
  const operations = new LifePlanOperations({ plans: store });
  expect(operations.updateCadence(user, { unit: 'day' })).toBe(true);
  expect(yaml.load(fs.readFileSync(file, 'utf8'))).toMatchObject({
    dependencies: [dependency], cadence: { unit: 'day' },
  });
});

it('loads legacy shorthand and blank sections without rewriting them on unrelated edits', () => {
  const original = {
    purpose: 'Live well', values: ['honesty', 'family'], goals: null, feedback: null,
    extension: { notes: ['remember'] },
  };
  fs.writeFileSync(file, yaml.dump(original));
  const operations = new LifePlanOperations({ plans: store });
  expect(operations.readPlan(user)).toMatchObject({
    purpose: { statement: 'Live well' }, goals: [], feedback: [],
    values: [{ name: 'honesty' }, { name: 'family' }],
  });
  expect(operations.updateCadence(user, { unit: 'day' })).toBe(true);
  expect(yaml.load(fs.readFileSync(file, 'utf8'))).toMatchObject(original);
  const plan = store.load(user);
  plan.purpose.statement = 'Live kindly';
  plan.values.reverse();
  plan.values[0].rank = 1;
  store.save(user, plan);
  expect(yaml.load(fs.readFileSync(file, 'utf8'))).toMatchObject({
    purpose: { statement: 'Live kindly' }, values: [{ name: 'family', rank: 1 }, 'honesty'],
  });
});

it('retains annotations on their own id-less entities when rows are reordered or replaced', () => {
  const original = {
    values: [{ name: 'honesty', why: 'w1' }, { name: 'family', why: 'w2' }, { id: 'family', why: 'w3' }],
    qualities: [{ name: 'learning', extra: 'a' }, { name: 'patience', extra: 'b' }],
    beliefs: [{ if: 'one', then: 'first', notes: 1 }, { if: 'two', then: 'second', notes: 2 }],
  };
  fs.writeFileSync(file, yaml.dump(original));
  const plan = store.load(user);
  for (const key of Object.keys(original)) plan[key].reverse();
  store.save(user, plan);
  const result = yaml.load(fs.readFileSync(file, 'utf8'));
  for (const key of Object.keys(original)) expect(result[key]).toMatchObject([...original[key]].reverse());

  const operations = new LifePlanOperations({ plans: store });
  operations.updateSection(user, 'values', [{ name: 'honesty' }, { name: 'family' }, { name: 'new' }]);
  const saved = yaml.load(fs.readFileSync(file, 'utf8'));
  expect(saved.values).toMatchObject([original.values[0], original.values[1], { name: 'new' }]);
  expect(saved.values[2]).not.toHaveProperty('why');
});

it('does not transfer notes between same-name or unidentified rows', () => {
  const values = [
    { name: 'family', rank: 2, why: 'a' }, { name: 'family', rank: 1, why: 'b' },
    { rank: 3, why: 'c' }, { rank: 4, why: 'd' },
  ];
  fs.writeFileSync(file, yaml.dump({ values }));
  const plan = store.load(user);
  plan.values.reverse();
  plan.values.push({ rank: 5 });
  store.save(user, plan);
  const saved = yaml.load(fs.readFileSync(file, 'utf8'));
  expect(saved.values.slice(0, 4)).toMatchObject([...values].reverse());
  expect(saved.values[4]).not.toHaveProperty('why');
  const before = fs.readFileSync(file, 'utf8');
  expect(() => store.save(user, { values: [{ name: 'family' }] })).toThrow(/Ambiguous/);
  expect(fs.readFileSync(file, 'utf8')).toBe(before);
  store.save(user, { values: [{ rank: 6 }] });
  expect(yaml.load(fs.readFileSync(file, 'utf8')).values).toEqual([{ rank: 6 }]);
});

it('keeps notes when a loaded row is renamed or an edit uses shorthand', () => {
  const original = { purpose: { statement: 'Grow', extra: 'plan' }, values: [{ name: 'kind', why: 'row' }] };
  fs.writeFileSync(file, yaml.dump(original));
  const plan = store.load(user);
  plan.values[0].name = 'kindness';
  store.save(user, plan);
  store.save(user, { purpose: 'Keep growing', values: ['kindness'] });
  expect(yaml.load(fs.readFileSync(file, 'utf8'))).toMatchObject({
    purpose: { statement: 'Keep growing', extra: 'plan' }, values: [{ name: 'kindness', why: 'row' }],
  });
});

it('reserves notes for the original row when inserting another with the same name', () => {
  fs.writeFileSync(file, yaml.dump({ values: [{ name: 'family', why: 'existing' }] }));
  const plan = store.load(user);
  plan.values.unshift({ name: 'family' });
  store.save(user, plan);
  plan.values.reverse();
  store.save(user, plan);
  const { values } = yaml.load(fs.readFileSync(file, 'utf8'));
  expect(values[0].why).toBe('existing');
  expect(values[1]).not.toHaveProperty('why');
});

it('refuses unreadable plans and dangling links while allowing a first save', () => {
  expect(store.load(user)).toBeNull();
  store.save(user, { goals: [], extension: true });
  const text = fs.readFileSync(file, 'utf8');
  const read = fs.readFileSync;
  const spy = vi.spyOn(fs, 'readFileSync').mockImplementation((name, ...args) => {
    if (name === file) throw Object.assign(new Error('denied'), { code: 'EACCES' });
    return read(name, ...args);
  });
  try { expect(() => store.save(user, { goals: [] })).toThrow(); }
  finally { spy.mockRestore(); }
  expect(fs.readFileSync(file, 'utf8')).toBe(text);
  fs.unlinkSync(file);
  fs.symlinkSync('gone.yml', file);
  expect(() => store.save(user, { goals: [] })).toThrow();
  expect(fs.readlinkSync(file)).toBe('gone.yml');
});
