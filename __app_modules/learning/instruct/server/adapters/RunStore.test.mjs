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
  const { before, next: completed } = await accepted(run);
  await store.compareAndSwap('alpha', 0, run);
  await store.compareAndSwap('alpha', 1, before);
  await store.compareAndSwap('alpha', 2, completed);
  const next = { ...freeze(completed, 'alpha:step:2', 'adult', 1), revision: 4 };
  await store.compareAndSwap('alpha', 3, next);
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

async function accepted(run = initial()) {
  const { applyDecision, verifiedResult } = await import('../domain/Progression.mjs');
  const key = 'alpha:step:1';
  const before = { ...freeze(run, key, 'adult', 1), revision: 2 };
  const result = { runId: 'alpha', participantId: 'sam', provider: 'instruct.prompt', key, slotId: 'warmup',
    stepKey: 'art:warmup:0', source: 'participant', eligible: true, activityRevision: 1,
    status: 'passed', receiptId: 'receipt', attemptId: 'attempt' };
  const { facts } = verifiedResult(before, result, 2);
  return { before, next: applyDecision(before, facts, 'adult', 1).next };
}

it('persists evidence and cursor in one atomic replacement and rejects history replacement', async () => {
  const { before, next } = await accepted();
  const { store, io } = fixture(JSON.stringify([before]));
  await store.compareAndSwap('alpha', 2, next);
  expect(await store.read('alpha')).toEqual(next);
  const rewritten = structuredClone(next);
  rewritten.decisions[0].actorId = 'other';
  await expect(store.compareAndSwap('alpha', 3, { ...rewritten, revision: 4 })).rejects.toThrow(/history/);
  expect(io.writeFileAtomic).toHaveBeenCalledTimes(1);
});

it.each(['step', 'attempt', 'cursor', 'duplicate', 'receipt', 'credit', 'completion', 'null', 'lost history'])(
  'refuses corrupt decision %s before replacing the store', async field => {
    const { next } = await accepted();
    const receipt = next.decisions[0];
    if (field === 'step') receipt.stepKey = 'art:warmup:1';
    if (field === 'attempt') delete receipt.attemptId;
    if (field === 'cursor') next.cursors['art:warmup'].revision++;
    if (field === 'duplicate') next.decisions.push(receipt);
    if (field === 'receipt') delete receipt.receiptId;
    if (field === 'credit') receipt.credit = false;
    if (field === 'completion') next.completedKeys = [];
    if (field === 'null') next.decisions = null;
    if (field === 'lost history') delete next.decisions;
    const { store, io } = fixture(JSON.stringify([next]));
    await expect(store.read('alpha')).rejects.toMatchObject({ name: 'InfrastructureError' });
    await expect(store.compareAndSwap('alpha', 3, { ...next, revision: 4 })).rejects.toMatchObject({ name: 'InfrastructureError' });
    expect(io.writeFileAtomic).not.toHaveBeenCalled();
  });

it.each(['completed key', 'completed plan', 'advanced', 'last', 'carried'])(
  'rejects history-free progress (%s) without writing', async invalid => {
    const run = initial();
    if (invalid === 'completed key') run.completedKeys.push('alpha:step:1');
    else if (invalid === 'completed plan') run.completedPlans.push('art');
    else run.cursors['art:warmup'] = invalid === 'advanced' ? { revision: 1 } : { revision: 0, [invalid]: 0 };
    const { store, io } = fixture(JSON.stringify([run]));
    await expect(store.read('alpha')).rejects.toMatchObject({ name: 'InfrastructureError' });
    await expect(store.compareAndSwap('alpha', 1, { ...initial(), revision: 2 })).rejects.toMatchObject({ name: 'InfrastructureError' });
    expect(io.writeFileAtomic).not.toHaveBeenCalled();
  });

it('rejects a missing Pick disguised as a successor after another launch advances the slot', async () => {
  const { adjust } = await import('../domain/Occurrence.mjs');
  const { applyDecision, replay, verifiedResult } = await import('../domain/Progression.mjs');
  const { program } = initial();
  const pick = { provider: 'instruct.prompt', slotId: 'paint', selection: 'pick',
    config: { instructions: 'Red' }, alternatives: [{ instructions: 'Blue' }] };
  program.activities.push(pick);
  const first = 'alpha:1969-12-30:1';
  const second = 'alpha:1969-12-31:1';
  const run = createRun({ runId: 'alpha', participantId: 'sam', now: 1, program, term: {
    calendar: { kind: 'explicit', timezone: 'UTC', rollover: '00:00', dates: ['1969-12-30', '1969-12-31'] },
    range: {}, exceptions: [{ key: 'preview:1969-12-30:1', cells: [{ planId: 'art', slotId: 'paint', kind: 'once', input: 0 }] }],
  } });
  const launched = { ...freeze(run, first, 'adult', 1), revision: 2 };
  const repeated = { ...freeze(launched, second, 'adult', 1), revision: 3 };
  const { facts } = verifiedResult(repeated, { key: first, slotId: 'paint', provider: pick.provider, participantId: 'sam',
    stepKey: 'art:paint:0', source: 'participant', activityRevision: 1, eligible: true,
    status: 'passed', attemptId: 'attempt', receiptId: 'receipt' }, 2);
  const { next } = applyDecision(repeated, facts, 'adult', 2);
  const saved = { ...adjust(next, { key: second, slotId: 'paint', input: 1 }, 'adult', 3), revision: 5 };
  expect(saved.cursors['art:paint'].revision).toBe(1);
  expect(await fixture(JSON.stringify([saved])).store.read('alpha')).toEqual(saved);
  Object.assign(saved.adjustments[0], { stepKey: 'art:paint:1', cursorRevision: 1, revision: 5 });
  const { store, io } = fixture(JSON.stringify([saved]));
  await expect(store.read('alpha')).rejects.toMatchObject({ name: 'InfrastructureError' });
  await expect(store.compareAndSwap('alpha', 5, { ...saved, revision: 6 })).rejects.toMatchObject({ name: 'InfrastructureError' });
  expect(io.writeFileAtomic).not.toHaveBeenCalled();
  expect(() => replay(saved)).toThrow(/adjustment/);
});

it('checks the run revision and consumes a handoff under the write lock without saving', async () => {
  const { store, io } = fixture(JSON.stringify([initial()]));
  let locked = false;
  store.lock = async path => {
    expect(path).toBe('home/runs.json.lock');
    locked = true;
    return { release() { locked = false; } };
  };
  const consume = vi.fn(() => locked);
  expect(await store.withRevision('alpha', 1, consume)).toBe(true);
  expect(locked).toBe(false);
  expect(await store.withRevision('alpha', 2, consume)).toBeNull();
  expect(await store.withRevision('missing', 1, consume)).toBeNull();
  expect(consume).toHaveBeenCalledOnce();
  expect(io.writeFileAtomic).not.toHaveBeenCalled();
});
