import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import yaml from 'js-yaml';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { YamlReviewQueue } from "../../../../__app_modules/learning/school/server/adapters/persistence/YamlReviewQueue.mjs";
import { IReviewQueue } from "../../../../__app_modules/learning/school/server/application/ports/IReviewQueue.mjs";

let tmp, store, logger;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'school-review-'));
  logger = { error: vi.fn() };
  store = new YamlReviewQueue({ logger, configService: { getHouseholdPath: (rel) => path.join(tmp, rel) } });
});

afterEach(() => fs.rmSync(tmp, { force: true, recursive: true }));

const item = (over = {}) => ({
  sessionId: 'ses_1', itemId: 'q1', learnerId: 'kid1', unitId: 'math-fractions.02',
  reason: 'free_response', given: 'x', prompt: null, questionNumber: 1, rubric: null,
  enqueuedAt: '2026-07-27T09:00:00.000Z', ...over,
});

describe('construction', () => {
  it('extends its port', () => {
    expect(store).toBeInstanceOf(IReviewQueue);
  });

  it('requires a configService', () => {
    expect(() => new YamlReviewQueue({})).toThrow(/configService/);
  });
});

describe('review queue preservation', () => {
  const dir = () => path.join(tmp, 'school/runtime/review');
  const file = (suffix) => path.join(dir(), 'ses_1' + suffix);
  const verdict = { sessionId: 'ses_1', itemId: 'q1', verdict: 'correct', at: '2026-07-27T09:05:00.000Z' };

  it('retains legacy answers and unknown fields through settlement and reopening', async () => {
    fs.mkdirSync(dir(), { recursive: true });
    const older = { sessionId: 'ses_1', itemId: 'q1', given: 'original', extra: { ink: 'blue' } };
    fs.writeFileSync(file('.yaml'), yaml.dump([older]));
    expect(await store.listPending()).toEqual([older]);
    await store.resolve({ ...verdict, note: 'Good', internalNote: 'audit' });
    const marked = { ...older, verdict: 'correct', note: 'Good', internalNote: 'audit' };
    expect(yaml.load(fs.readFileSync(file('.settled.yaml'), 'utf8'))[0]).toMatchObject(marked);
    const fresh = item({ itemId: 'q2', extra: { ink: 'red' } });
    await store.enqueue([item(), fresh]);
    expect(fs.readdirSync(dir())).toEqual(['ses_1.yaml']);
    expect(yaml.load(fs.readFileSync(file('.yaml'), 'utf8'))).toMatchObject([marked, fresh]);
    expect(await store.listPending()).toMatchObject([fresh]);
    expect(await store.listForSession('ses_1')).toMatchObject([marked, fresh]);
  });

  it('refuses to replace an unreadable queue even after a successful display read', async () => {
    await store.enqueue([item()]);
    expect(await store.listPending()).toMatchObject([item()]);
    const original = fs.readFileSync(file('.yml'));
    const read = fs.readFileSync;
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation((name, ...args) => {
      if (name === file('.yml')) throw Object.assign(new Error('read denied'), { code: 'EACCES' });
      return read(name, ...args);
    });
    try {
      await expect(store.enqueue([item({ itemId: 'q2' })])).rejects.toMatchObject({ code: 'EACCES' });
      await expect(store.resolve(verdict)).rejects.toMatchObject({ code: 'EACCES' });
    } finally { spy.mockRestore(); }
    expect(fs.readFileSync(file('.yml'))).toEqual(original);
    expect(fs.readdirSync(dir())).toEqual(['ses_1.yml']);
  });

  it.each([
    ['.yml', 'answers: [', 'YAML_MALFORMED'],
    ['.settled.yml', 'answers: []', 'YAML_WRONG_SHAPE'],
    ['.yaml', '', 'YAML_WRONG_SHAPE'],
    ['.settled.yaml', '- { sessionId: ses_1, itemId: q1 }\n- null', 'YAML_WRONG_SHAPE'],
    ['.yml', '- { sessionId: other, itemId: q1 }', 'YAML_WRONG_SHAPE'],
    ['.yml', '- { sessionId: ses_1 }', 'YAML_WRONG_SHAPE'],
    ['.yml', '- { sessionId: ses_1, itemId: q1, verdict: {} }', 'YAML_WRONG_SHAPE'],
    ['.yml', '- { sessionId: ses_1, itemId: q1 }\n- { sessionId: ses_1, itemId: q1 }', 'YAML_WRONG_SHAPE'],
  ])('refuses updates to %s containing %j without disabling display reads', async (suffix, source, code) => {
    fs.mkdirSync(dir(), { recursive: true });
    fs.writeFileSync(file(suffix), source);
    await expect(store.listForSession('ses_1')).resolves.toBeInstanceOf(Array);
    await expect(store.enqueue([item({ itemId: 'q2' })])).rejects.toMatchObject({ code });
    await expect(store.resolve(verdict)).rejects.toMatchObject({ code });
    expect(fs.readFileSync(file(suffix), 'utf8')).toBe(source);
    expect(fs.readdirSync(dir())).toEqual(['ses_1' + suffix]);
  });

  it('does not create a queue that the writer could not read back', async () => {
    await expect(store.enqueue([item({ verdict: {} })])).rejects.toThrow(/verdict/);
    expect(fs.existsSync(file('.yml'))).toBe(false);
  });

  it('diagnoses a damaged queue without exposing answers or a parser excerpt', async () => {
    fs.mkdirSync(dir(), { recursive: true });
    fs.writeFileSync(file('.yml'), 'private-fixture: [');
    expect(await store.listPending()).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith('school.review-queue.corrupt',
      expect.objectContaining({ file: 'ses_1.yml', code: 'YAML_MALFORMED' }));
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('private-fixture');
    const error = await store.resolve(verdict).catch(err => err);
    expect(error.code).toBe('YAML_MALFORMED');
    expect(error.cause).toBeUndefined();
    expect(error.message).not.toContain('private-fixture');
  });

  it('recognizes an interrupted settlement without discarding an answer or extension', async () => {
    const live = item({ extra: 'keep' });
    const completed = { ...live, verdict: 'correct', gradedAt: verdict.at };
    fs.mkdirSync(dir(), { recursive: true });
    fs.writeFileSync(file('.yml'), yaml.dump([live]));
    fs.writeFileSync(file('.settled.yml'), yaml.dump([completed]));
    expect(await store.listForSession('ses_1')).toEqual([completed]);
    expect(await store.listPending()).toEqual([]);
    expect(fs.readdirSync(dir())).toHaveLength(2);
    await store.resolve({ ...verdict, note: 'Reviewed' });
    expect(fs.readdirSync(dir())).toEqual(['ses_1.settled.yml']);
    expect(await store.listForSession('ses_1')).toMatchObject([{ ...completed, note: 'Reviewed' }]);
  });

  it('keeps a reopened session containing the previous grades and new items', async () => {
    const completed = item({ verdict: 'incorrect', note: 'keep' });
    const pending = item({ itemId: 'q2' });
    fs.mkdirSync(dir(), { recursive: true });
    fs.writeFileSync(file('.settled.yml'), yaml.dump([completed]));
    fs.writeFileSync(file('.yml'), yaml.dump([completed, pending]));
    expect(await store.listPending()).toEqual([pending]);
    expect(await store.listForSession('ses_1')).toEqual([completed, pending]);
    await store.resolve({ ...verdict, itemId: 'q2' });
    expect(fs.readdirSync(dir())).toEqual(['ses_1.settled.yml']);
    expect(await store.listForSession('ses_1')).toMatchObject([completed, { ...pending, verdict: 'correct' }]);
  });

  it.each(['note', 'internalNote'])('retains both copies when a settlement would erase a %s', async field => {
    const pending = item({ verdict: null, [field]: 'feedback' });
    const completed = { ...pending, verdict: 'correct', gradedAt: verdict.at, [field]: null };
    fs.mkdirSync(dir(), { recursive: true });
    fs.writeFileSync(file('.yml'), yaml.dump([pending]));
    fs.writeFileSync(file('.settled.yml'), yaml.dump([completed]));
    await expect(store.enqueue([item({ itemId: 'q2' })])).rejects.toMatchObject({ code: 'REVIEW_QUEUE_CONFLICT' });
    expect(yaml.load(fs.readFileSync(file('.yml'), 'utf8'))).toEqual([pending]);
    expect(yaml.load(fs.readFileSync(file('.settled.yml'), 'utf8'))).toEqual([completed]);
  });

  it('names conflicting copies without choosing a verdict and resumes after operator reconciliation', async () => {
    const live = yaml.dump([item({ given: 'private-fixture' })]);
    const settled = yaml.dump([item({ verdict: 'incorrect' })]);
    fs.mkdirSync(dir(), { recursive: true });
    fs.writeFileSync(file('.yaml'), live);
    fs.writeFileSync(file('.settled.yml'), settled);
    expect(await store.listPending()).toMatchObject([item({ given: 'private-fixture' })]);
    expect(logger.error).toHaveBeenCalledWith('school.review-queue.conflict', expect.any(Object));
    const conflict = expect.objectContaining({ code: 'REVIEW_QUEUE_CONFLICT',
      message: expect.stringMatching(/ses_1\.yaml.*ses_1\.settled\.yml.*reconcile/i) });
    await expect(store.listForSession('ses_1')).rejects.toMatchObject(conflict);
    await expect(store.resolve(verdict)).rejects.toMatchObject(conflict);
    await expect(store.enqueue([item()])).rejects.toMatchObject(conflict);
    const other = item({ sessionId: 'other', verdict: 'correct' });
    await store.enqueue([other]);
    expect(await store.listForLearner('kid1')).toMatchObject([other]);
    expect(logger.error).toHaveBeenCalledWith('school.review-queue.conflict', expect.objectContaining({
      files: ['ses_1.yaml', 'ses_1.settled.yml'],
    }));
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('private-fixture');
    expect(fs.readFileSync(file('.yaml'), 'utf8')).toBe(live);
    expect(fs.readFileSync(file('.settled.yml'), 'utf8')).toBe(settled);
    // Simulate an operator comparing the fixtures and moving the extra copy out of the queue.
    fs.renameSync(file('.settled.yml'), path.join(tmp, 'retained.yml'));
    await expect(store.resolve(verdict)).resolves.toMatchObject({ given: 'private-fixture', verdict: 'correct' });
    expect(fs.readFileSync(path.join(tmp, 'retained.yml'), 'utf8')).toBe(settled);
  });

  it.each(['.settled.yml', '.yaml'])('refuses conflicting copies of a session including %s', async suffix => {
    await store.enqueue([item()]);
    const original = fs.readFileSync(file('.yml'));
    const conflict = yaml.dump([item({ itemId: 'q2', verdict: 'incorrect' })]);
    fs.writeFileSync(file(suffix), conflict);
    await expect(store.resolve(verdict)).rejects.toThrow(/multiple/i);
    await expect(store.enqueue([item({ itemId: 'q3' })])).rejects.toThrow(/multiple/i);
    expect(fs.readFileSync(file('.yml'))).toEqual(original);
    expect(fs.readFileSync(file(suffix), 'utf8')).toBe(conflict);
  });
});

describe('listForLearner', () => {
  it('is empty for an unknown/empty learner id', async () => {
    expect(await store.listForLearner('')).toEqual([]);
    expect(await store.listForLearner(null)).toEqual([]);
    expect(await store.listForLearner('nobody')).toEqual([]);
  });

  it('returns only RESOLVED items for the given learner, never a pending one', async () => {
    await store.enqueue([item({ sessionId: 'ses_1', itemId: 'q1', learnerId: 'kid1' })]);
    await store.enqueue([item({ sessionId: 'ses_1', itemId: 'q2', learnerId: 'kid1' })]);
    await store.enqueue([item({ sessionId: 'ses_2', itemId: 'q1', learnerId: 'sibling' })]);
    await store.resolve({
      sessionId: 'ses_1', itemId: 'q1', verdict: 'correct', gradedBy: 'parent', at: '2026-07-27T09:05:00.000Z',
    });
    // q2 stays pending; ses_2 belongs to a different learner entirely.
    const rows = await store.listForLearner('kid1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ itemId: 'q1', verdict: 'correct' });
  });

  it('reads BOTH the live and the settled filename for the same learner', async () => {
    // A fully-resolved session's items live under `.settled.yml` (Task 4).
    await store.enqueue([item({ sessionId: 'ses_settled', itemId: 'q1', learnerId: 'kid1' })]);
    await store.resolve({
      sessionId: 'ses_settled', itemId: 'q1', verdict: 'correct', gradedBy: 'parent', at: '2026-07-27T09:05:00.000Z',
    });
    expect(fs.existsSync(path.join(tmp, 'school/runtime/review', 'ses_settled.settled.yml'))).toBe(true);
    expect(fs.existsSync(path.join(tmp, 'school/runtime/review', 'ses_settled.yml'))).toBe(false);

    // A still-open session lives under the plain name; one resolved item
    // inside it must still surface even though the FILE is not settled.
    await store.enqueue([
      item({ sessionId: 'ses_live', itemId: 'q1', learnerId: 'kid1' }),
      item({ sessionId: 'ses_live', itemId: 'q2', learnerId: 'kid1' }),
    ]);
    await store.resolve({
      sessionId: 'ses_live', itemId: 'q1', verdict: 'incorrect', gradedBy: 'parent', at: '2026-07-27T09:06:00.000Z',
    });

    const rows = await store.listForLearner('kid1');
    expect(rows.map((r) => r.sessionId).sort()).toEqual(['ses_live', 'ses_settled']);
  });

  it('orders newest-first by gradedAt', async () => {
    await store.enqueue([item({ sessionId: 'ses_1', itemId: 'q1', learnerId: 'kid1' })]);
    await store.enqueue([item({ sessionId: 'ses_2', itemId: 'q1', learnerId: 'kid1' })]);
    await store.enqueue([item({ sessionId: 'ses_3', itemId: 'q1', learnerId: 'kid1' })]);
    await store.resolve({ sessionId: 'ses_1', itemId: 'q1', verdict: 'correct', gradedBy: 'p', at: '2026-07-25T09:00:00.000Z' });
    await store.resolve({ sessionId: 'ses_2', itemId: 'q1', verdict: 'correct', gradedBy: 'p', at: '2026-07-27T09:00:00.000Z' });
    await store.resolve({ sessionId: 'ses_3', itemId: 'q1', verdict: 'correct', gradedBy: 'p', at: '2026-07-26T09:00:00.000Z' });
    const rows = await store.listForLearner('kid1');
    expect(rows.map((r) => r.sessionId)).toEqual(['ses_2', 'ses_3', 'ses_1']);
  });

  it('honours limit', async () => {
    for (const n of [1, 2, 3]) {
      // eslint-disable-next-line no-await-in-loop
      await store.enqueue([item({ sessionId: `ses_${n}`, itemId: 'q1', learnerId: 'kid1' })]);
      // eslint-disable-next-line no-await-in-loop
      await store.resolve({ sessionId: `ses_${n}`, itemId: 'q1', verdict: 'correct', gradedBy: 'p', at: `2026-07-2${n}T09:00:00.000Z` });
    }
    expect(await store.listForLearner('kid1', { limit: 2 })).toHaveLength(2);
  });

  it('skips a file untouched within maxAgeDays without needing to parse it', async () => {
    await store.enqueue([item({ sessionId: 'ses_old', itemId: 'q1', learnerId: 'kid1' })]);
    await store.resolve({ sessionId: 'ses_old', itemId: 'q1', verdict: 'correct', gradedBy: 'p', at: '2020-01-01T00:00:00.000Z' });
    // Backdate the file's own mtime so the window-skip has something to bite on.
    const file = path.join(tmp, 'school/runtime/review', 'ses_old.settled.yml');
    const old = new Date('2020-01-01T00:00:00.000Z');
    fs.utimesSync(file, old, old);

    await store.enqueue([item({ sessionId: 'ses_new', itemId: 'q1', learnerId: 'kid1' })]);
    await store.resolve({ sessionId: 'ses_new', itemId: 'q1', verdict: 'correct', gradedBy: 'p', at: '2026-07-27T09:00:00.000Z' });

    const rows = await store.listForLearner('kid1', { maxAgeDays: 60 });
    expect(rows.map((r) => r.sessionId)).toEqual(['ses_new']);
  });
});

// 2026-11-30 perf: the queue's files are parsed once per change, not per read.
describe('parse cache', () => {
  it('re-reads nothing unchanged, sees every write, and hands out copies', async () => {
    await store.enqueue([item({ sessionId: 'ses_c', itemId: 'q1' })]);
    const first = await store.listPending();
    const load = vi.spyOn(yaml, 'load');
    first[0].reason = 'tampered';
    const second = await store.listPending();
    expect(load).not.toHaveBeenCalled();
    expect(second).toHaveLength(1);
    expect(second[0].reason).toBe('free_response');
    load.mockRestore();
    await store.enqueue([item({ sessionId: 'ses_c', itemId: 'q2' })]);
    expect((await store.listPending()).map((i) => i.itemId).sort()).toEqual(['q1', 'q2']);
  });
});
