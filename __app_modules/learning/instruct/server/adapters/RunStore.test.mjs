import { it, expect, vi } from 'vitest';
import { createRun, freeze } from '../domain/Occurrence.mjs';
import { RunStore } from './RunStore.mjs';

const initial = () => createRun({
  runId: 'alpha', participantId: 'sam', now: 1,
  program: { id: 'art', revision: 1, title: 'Art', activities: [
    { provider: 'instruct.prompt', slotId: 'warmup', config: { instructions: 'Draw a box' } },
  ] },
  term: { calendar: { kind: 'on-demand', timezone: 'UTC', rollover: '03:00' }, range: { count: 1 } },
});

function fixture(raw) {
  const lock = async () => ({ release() {} });
  const io = {
    ensureDir: vi.fn(),
    readTextFromPath() {
      if (raw instanceof Error) throw raw;
      return raw;
    },
    writeFileAtomic: vi.fn((_, text) => { raw = text; }),
  };
  return { store: new RunStore({ path: 'home/runs.json', io, lock }), io };
}

it('only creates a missing file and checks revisions and immutable history under the lock', async () => {
  const { store, io } = fixture(Object.assign(new Error(), { code: 'ENOENT' }));
  const run = initial();
  expect(await store.read('alpha')).toBeNull();
  await store.compareAndSwap('alpha', 0, run);
  await expect(store.compareAndSwap('alpha', 0, run)).rejects.toThrow(/changed/);
  const next = { ...freeze(run, 'alpha:step:1', 'adult', 1), revision: 2 };
  await store.compareAndSwap('alpha', 1, next);
  expect(await store.read('alpha')).toEqual(next);
  await expect(store.compareAndSwap('alpha', 2, { ...next, revision: 3, frozen: {} })).rejects.toThrow(/history/);
  expect(io.writeFileAtomic).toHaveBeenCalledTimes(2);
});

it.each([['malformed', '['], ['corrupt', '[{}]'], ['unreadable', Object.assign(new Error(), { code: 'EACCES' })]])(
  'never replaces a %s enrollment store', async (_, raw) => {
    const { store, io } = fixture(raw);
    await expect(store.compareAndSwap('alpha', 0, initial())).rejects.toMatchObject({ name: 'InfrastructureError' });
    expect(io.writeFileAtomic).not.toHaveBeenCalled();
  });

it('validates a later frozen lesson against prerequisites in its full program', async () => {
  const { store } = fixture('[]');
  const { program: lesson, term } = initial();
  const program = { id: 'term', title: 'Drawing', revision: 1, plans: [
    lesson, { ...lesson, id: 'second', prerequisites: [lesson.id] },
  ] };
  const run = createRun({ runId: 'alpha', participantId: 'sam', program, term: { ...term, range: { count: 2 } }, now: 1 });
  run.completedKeys.push('alpha:step:1');
  run.completedPlans.push(lesson.id);
  await store.compareAndSwap('alpha', 0, run);
  const next = { ...freeze(run, 'alpha:step:2', 'adult', 1), revision: 2 };
  await store.compareAndSwap('alpha', 1, next);
  expect((await store.read('alpha')).frozen['alpha:step:2'].plan.prerequisites).toEqual(['art']);
});

it.each(['wrong step', 'negative revision', 'future revision', 'wrong attendance key', 'omitted adjustment'])(
  'rejects %s on strict read and writes nothing', async invalid => {
    const run = initial();
    const key = 'alpha:step:1';
    if (invalid === 'wrong attendance key') run.program.activities[0].progression = 'attendance';
    run.program.activities.push({ slotId: 'paint', provider: 'instruct.prompt', config: { instructions: 'Paint' },
      selection: 'pick', fallback: 'omit' });
    const saved = { ...freeze(run, key, 'adult', 1), revision: 2 };
    const row = saved.frozen[key].rows[0];
    if (invalid === 'wrong step') row.stepKey = 'art:other:0';
    if (invalid === 'negative revision') Object.assign(row, { stepKey: 'art:warmup:-1', cursorRevision: -1 });
    if (invalid === 'future revision') Object.assign(row, { stepKey: 'art:warmup:1', cursorRevision: 1 });
    if (invalid === 'wrong attendance key') row.stepKey = 'art:warmup:alpha:step:2';
    if (invalid === 'omitted adjustment') saved.adjustments.push({ key, slotId: 'paint', input: 0,
      config: run.program.activities[1].config, actorId: 'adult', at: 2 });
    const { store, io } = fixture(JSON.stringify([saved]));
    await expect(store.read('alpha')).rejects.toMatchObject({ name: 'InfrastructureError' });
    await expect(store.compareAndSwap('alpha', 2, { ...saved, revision: 3 })).rejects.toMatchObject({ name: 'InfrastructureError' });
    expect(io.writeFileAtomic).not.toHaveBeenCalled();
  });
