import { it, expect, vi } from 'vitest';
import { PublishProgram } from './PublishProgram.mjs';
import { ProgramStore } from '../../adapters/ProgramStore.mjs';
import { copyCue, resolvePlan } from '../../domain/Program.mjs';

const identity = {
  householdId: 'home', actor: { kind: 'account', id: 'adult' },
  membership: { householdId: 'home', accountId: 'adult', active: true, ageClass: 'adult', roles: ['admin'] },
  session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }],
};
const material = { owner: 'school', id: 'unit', revision: 'first' };
const lesson = (tempo = 80) => ({
  id: 'warmup', title: 'Scales', activities: [{
    slotId: 'scale', provider: 'school.lesson', config: { tempo, material },
    cues: [{ operation: 'demonstrate', waitFor: 'instructor', args: { text: 'Show fingering' }, favorite: true },
      { operation: 'practice', waitFor: 'outcome' }],
  }],
});
const program = tempo => ({
  id: 'weekly', title: 'Weekly music', pacing: 'weekly', goals: ['Build fluency'],
  plans: [lesson(tempo), { ...lesson(), id: 'practice', prerequisites: ['warmup'] }],
});

function fixture(overrides) {
  let stored;
  const store = { read: vi.fn(async () => stored), save: vi.fn(async row => { stored = structuredClone(row); }) };
  const school = { materials: vi.fn(async () => [material]) };
  const iam = { accessService: { authorize: vi.fn(async () => ({ effect: 'allow', policyRevision: 1 })) }, current: () => true };
  const providers = new Map([['school.lesson', config => Boolean(config.material)]]);
  const service = new PublishProgram({ store, school, iam, providers, householdId: 'home', clock: () => 1, ...overrides })
    .bind({ identity, householdId: 'home' });
  return { service, school, store, iam };
}

it('pins old materials', async () => {
  const { service } = fixture();
  const draft = program(80);
  const v1 = await service.publish(draft, 0);
  draft.plans[0].activities[0].config.tempo = 120;
  const v2 = await service.publish(draft, 1);
  expect((await service.resolvePlan(v1, {})).activities[0].config.tempo).toBe(80);
  expect((await service.resolvePlan(v2, {})).activities[0].config.tempo).toBe(120);
  await expect(service.publish(draft, 1)).rejects.toThrow(/revision/);
  const autoLoop = program();
  autoLoop.plans[0].activities[0].retry = { maxAttempts: 0, fallback: 'repeat' };
  await expect(service.publish(autoLoop, 0)).rejects.toThrow(/loop/);
});

it('previews a standalone lesson independently without a course, calendar or live cue', async () => {
  const { service, store } = fixture();
  const draft = lesson();
  const preview = await service.preview({ draft, mode: 'independent' });
  expect(preview.plans[0].activities[0].cues).toEqual([{ operation: 'practice', waitFor: 'outcome' }]);
  expect(store.save).not.toHaveBeenCalled();
  const ref = await service.publish(draft, 0);
  expect((await service.resolvePlan(ref, { mode: 'independent' })).activities[0].cues).toHaveLength(1);
  expect(resolvePlan({ ...draft, revision: 1 }, {}).activities[0].cues).toHaveLength(2);
  const copied = copyCue(draft.activities[0].cues[0]);
  draft.activities[0].cues[0].args.text = 'Changed';
  expect(copied.args.text).toBe('Show fingering');
  expect(copied.favorite).toBeUndefined();
});

it('saves a draft, publishes without adopting and retires without losing pinned plans', async () => {
  const { service, store } = fixture();
  await service.saveDraft(program(), 0);
  const ref = await service.publish(program(), 1);
  expect(store.save.mock.lastCall[0].adoptedRevision).toBeNull();
  await service.adopt(ref, 2);
  await service.publish(program(120), 3);
  expect(store.save.mock.lastCall[0].adoptedRevision).toBe(ref.revision);
  await service.retire(ref.id, 4);
  await expect(service.publish(program(), 5)).rejects.toThrow(/retired/);
  expect((await service.resolvePlan(ref, { planId: 'practice' })).id).toBe('practice');
});

it('rejects missing material, denied access, invalid prerequisites and duplicate slots', async () => {
  const { service, store, school, iam } = fixture();
  const draft = program();
  draft.plans[0].prerequisites = ['practice'];
  await expect(service.publish(draft, 0)).rejects.toThrow(/prerequisite/);
  const duplicate = lesson();
  duplicate.activities.push(duplicate.activities[0]);
  await expect(service.publish(duplicate, 0)).rejects.toThrow(/slot/);
  school.materials.mockResolvedValue([]);
  await expect(service.publish(program(), 0)).rejects.toMatchObject({ code: 'material_unavailable' });
  iam.current = () => false;
  await expect(service.saveDraft(program(), 0)).rejects.toMatchObject({ code: 'instruct_denied' });
  expect(store.save).not.toHaveBeenCalled();
});

it('reports an unreadable stored draft as an infrastructure error with zero writes', async () => {
  const io = { readTextFromPath: () => { throw Object.assign(new Error('unreadable'), { code: 'EACCES' }); }, writeFileAtomic: vi.fn() };
  const store = new ProgramStore({ path: '/unused/library.json', io });
  await expect(fixture({ store }).service.saveDraft(program(), 0)).rejects.toMatchObject({ name: 'InfrastructureError' });
  expect(io.writeFileAtomic).not.toHaveBeenCalled();
});

it('keeps the original definition isolated from slot overrides and refuses unsupported or unsafe fields', async () => {
  const { service, store } = fixture();
  const ref = await service.publish(lesson(), 0);
  const plan = await service.resolvePlan(ref, { bySlot: { scale: { tempo: 100 } } });
  expect(plan.activities[0].config.tempo).toBe(100);
  expect((await service.resolvePlan(ref)).activities[0].config.tempo).toBe(80);
  for (const config of [{ rawMidi: [] }, { instructions: 'https://external.invalid/token=abc' }, { tempo: 0 }]) {
    await expect(service.resolvePlan(ref, { bySlot: { scale: config } })).rejects.toMatchObject({ code: 'invalid_program' });
  }
  const draft = lesson();
  draft.activities[0].provider = 'unknown';
  await expect(service.publish(draft, 1)).rejects.toMatchObject({ code: 'material_unavailable' });
  expect(store.save).toHaveBeenCalledTimes(1);
});

it('rejects missing or corrupt revisions before any replacement', async () => {
  const io = { readTextFromPath: vi.fn(), writeFileAtomic: vi.fn() };
  const store = new ProgramStore({ path: '/unused/library.json', io });
  io.readTextFromPath.mockImplementationOnce(() => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); });
  expect(await store.read({ id: 'weekly' })).toBeNull();
  for (const raw of ['', '{', '{}', 'null', '[{"id":"weekly","revision":1}]']) {
    io.readTextFromPath.mockReturnValue(raw);
    await expect(fixture({ store }).service.publish(program(), 0)).rejects.toMatchObject({ name: 'InfrastructureError' });
  }
  expect(io.writeFileAtomic).not.toHaveBeenCalled();
});

it('rechecks stale edits while locked and never overwrites history', async () => {
  let raw = '[]';
  const io = { ensureDir: vi.fn(), readTextFromPath: () => raw, writeFileAtomic: vi.fn((_, data) => { raw = data; }) };
  const release = vi.fn();
  const store = new ProgramStore({ path: '/unused/library.json', io, lock: async () => ({ release }) });
  const { service } = fixture({ store });
  const ref = await service.publish(program(), 0);
  const stale = await store.read(ref);
  await service.saveDraft(program(120), 1);
  await expect(store.save({ ...stale, revision: 2 }, 1)).rejects.toMatchObject({ code: 'stale_revision' });
  stale.versions[0].title = 'Replacement';
  await expect(store.save({ ...stale, revision: 3 }, 2)).rejects.toMatchObject({ name: 'InfrastructureError' });
  expect(io.writeFileAtomic).toHaveBeenCalledTimes(2);
  expect(release).toHaveBeenCalledTimes(4);
  expect((await store.read(ref)).draft.plans[0].activities[0].config.tempo).toBe(120);
});

it('refuses a policy revision change across the material grant and a revocation during validation', async () => {
  const { service, iam, school, store } = fixture();
  iam.accessService.authorize.mockResolvedValueOnce({ effect: 'allow', policyRevision: 2 });
  await expect(service.publish(lesson(), 0)).rejects.toMatchObject({ code: 'instruct_denied' });
  expect(store.read).not.toHaveBeenCalled();
  school.materials.mockImplementationOnce(async () => {
    iam.current = () => false;
    return [material];
  });
  await expect(service.publish(lesson(), 0)).rejects.toMatchObject({ code: 'instruct_denied' });
  expect(store.save).not.toHaveBeenCalled();
});

it('previews a pinned term without writes, skips absences and keeps the original sequence after a substitution', async () => {
  const { service, store, school } = fixture();
  const draft = lesson();
  const second = { ...material, id: 'two' };
  const alternatives = [{ material: second }, { material: { ...material, id: 'three' } }];
  Object.assign(draft.activities[0], { selection: 'next', alternatives, progression: 'attendance' });
  await expect(service.publish(draft, 0)).rejects.toMatchObject({ code: 'material_unavailable' });
  school.materials.mockResolvedValue([material, ...alternatives.map(option => option.material)]);
  const ref = await service.publish(draft, 0);
  store.save.mockClear();
  const term = { calendar: { kind: 'weekly', meeting_day: 'sunday', timezone: 'America/Los_Angeles', rollover: '03:00' },
    range: { from: '2026-10-25', count: 12 } };
  const baseline = await service.preview({ ref, term });
  const [, once, absent, skip] = baseline.term.occurrences;
  const exceptions = [{ key: once.key, move: '2026-11-02', cells: [{ planId: 'warmup', slotId: 'scale', kind: 'once', input: 2 }] },
    { key: absent.key, absent: true }, { key: skip.key, skipped: true }];
  const preview = await service.preview({ ref, term: { ...term, exceptions } });
  expect(preview.term.today).toBe('1969-12-31');
  expect(preview.term.occurrences.map(item => item.rows[0]?.selection).slice(0, 7)).toEqual([0, 2, null, undefined, 1, 2, null]);
  expect(preview.term.occurrences[1]).toMatchObject({ key: once.key, effectiveDate: '2026-11-02' });
  expect(preview.term.occurrences[4].rows).toEqual(once.rows);
  expect(preview.term.occurrences[6].rows[0].reason).toBe('exhausted');
  const invalid = input => expect(service.preview(input)).rejects.toMatchObject({ code: 'invalid_program' });
  await invalid({ draft, term });
  await invalid({ ref, term: { ...term, range: { count: 0 } } });
  await invalid({ ref, term: { ...term, calendar: { ...term.calendar, timezone: 'bad' } } });
  await invalid({ ref, term: { ...term, exceptions: [{ key: once.key, cells: [{ planId: 'warmup', slotId: 'scale', kind: 'once', input: 3 }] }] } });
  expect(store.save).not.toHaveBeenCalled();
});
