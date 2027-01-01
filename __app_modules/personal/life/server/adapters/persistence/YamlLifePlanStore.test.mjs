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
