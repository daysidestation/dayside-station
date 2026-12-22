import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewService } from './ReviewService.mjs';

const OWNER = { ownerKey: 'member', sub: 'member' };
const OTHER = { ownerKey: 'other', sub: 'other' };
const PERIOD = { start: '2025-01-01', end: '2025-12-27', zone: 'UTC' };
const QUESTION = 'When did the garden do well?';
const clone = (value) => structuredClone(value);
const refuse = (code) => { throw Object.assign(new Error(code), { code }); };

/** In-memory stores, one per owner key, with the revision rule of the real store. */
function fakeStores() {
  const byOwner = new Map();
  const storeFor = vi.fn((ownerKey) => {
    if (!byOwner.has(ownerKey)) byOwner.set(ownerKey, new Map());
    const docs = byOwner.get(ownerKey);
    return {
      list: () => [...docs.values()].map(clone),
      read: (id) => (docs.has(id) ? clone(docs.get(id)) : refuse('not_found')),
      create: (doc) => { docs.set(doc.id, clone(doc)); return doc; },
      update: (id, revision, mutate) => {
        const doc = docs.has(id) ? clone(docs.get(id)) : refuse('not_found');
        if (doc.revision !== revision) refuse('stale_revision');
        mutate(doc);
        doc.revision = revision + 1;
        docs.set(id, clone(doc));
        return doc;
      },
    };
  });
  return { storeFor, byOwner };
}

const candidate = (slice, n, source = 'calendar') => {
  const date = new Date(Date.parse('2025-01-01T00:00:00Z') + (slice * 30 + n) * 86400000).toISOString().slice(0, 10);
  return { ref: { context: 'lifelog', source, date, key: `k${n}` }, date, source, caption: `moment ${slice}-${n}`, ranked: true };
};
const CANDIDATES = Array.from({ length: 12 }, (_, slice) => [candidate(slice, 0), candidate(slice, 1)]).flat();
const COVERAGE = [{ source: 'calendar', from: '2025-01-01', to: '2025-12-02' }, { source: 'lastfm' }];

let stores; let reader; let ranker; let now; let ids; let service;
function seeded() {
  let state = 5;
  return () => { state = (state * 1664525 + 1013904223) % 4294967296; return state / 4294967296; };
}

beforeEach(() => {
  stores = fakeStores();
  now = new Date('2026-01-10T12:00:00Z');
  ids = ['aaa111', 'bbb222', 'ccc333'];
  reader = {
    read: vi.fn(async () => ({ candidates: clone(CANDIDATES), coverage: clone(COVERAGE), notes: { offered: false, reason: 'not_owner' } })),
    unavailable: vi.fn(async () => []),
    notesAccess: vi.fn(() => ({ offered: false, reason: 'not_owner' })),
  };
  ranker = { rank: vi.fn(async (_question, pool) => ({ ranks: new Map(pool.map((c) => [JSON.stringify(['lifelog', c.source, c.date, c.ref.key]), c.ref.key === 'k1' ? 0.9 : 0.1])), model: 'ranker-1' })) };
  service = new ReviewService({
    storeFor: stores.storeFor, candidateReader: reader, ranker,
    newId: () => ids.shift(), random: seeded(), clock: { now: () => now },
  });
});

const start = (owner = OWNER) => service.create(owner, { question: QUESTION, period: PERIOD }).review;
const withMemory = () => {
  const review = start();
  return service.save(OWNER, { id: review.id, revision: review.revision, patch: { memory: ['The tomatoes in August.'], cursor: 2 } }).review;
};
const codeOf = async (fn) => {
  try { await fn(); } catch (error) { return error.code ?? `unexpected: ${error.message}`; }
  return 'no error';
};

describe('ReviewService create, list and open', () => {
  it('creates a draft for the session owner and never returns the owner key', () => {
    const review = start();
    expect(review).toMatchObject({ id: 'aaa111', revision: 1, status: 'draft', cursor: 1, question: QUESTION, followUpState: 'none', noReturn: false, kept: { model: 0, spread: 0 } });
    expect(review).not.toHaveProperty('ownerKey');
    expect(stores.byOwner.get('member').get('aaa111').ownerKey).toBe('member');
    expect(stores.storeFor).toHaveBeenCalledWith('member');
  });

  it('lists only the owner\'s reviews, newest first, as rows', () => {
    start();
    now = new Date('2026-01-11T12:00:00Z');
    start();
    start(OTHER);
    expect(service.list(OWNER)).toEqual([
      { id: 'bbb222', question: QUESTION, status: 'draft', createdAt: '2026-01-11T12:00:00.000Z', cursor: 1, dueOn: null, completedAt: null, followUpState: 'none', noReturn: false },
      { id: 'aaa111', question: QUESTION, status: 'draft', createdAt: '2026-01-10T12:00:00.000Z', cursor: 1, dueOn: null, completedAt: null, followUpState: 'none', noReturn: false },
    ]);
    expect(service.list(OTHER).map((row) => row.id)).toEqual(['ccc333']);
  });

  it('answers not_found for an id that does not exist and for another person\'s id', async () => {
    const mine = start();
    expect(await codeOf(() => service.open(OWNER, { id: 'zzz999' }))).toBe('not_found');
    expect(await codeOf(() => service.open(OTHER, { id: mine.id }))).toBe('not_found');
    expect(await codeOf(async () => service.save(OTHER, { id: mine.id, revision: 1, patch: { cursor: 2 } }))).toBe('not_found');
  });

  it('answers not_found for a file in the owner directory that names another owner', async () => {
    start();
    stores.byOwner.get('member').get('aaa111').ownerKey = 'other';
    expect(await codeOf(() => service.open(OWNER, { id: 'aaa111' }))).toBe('not_found');
    expect(await codeOf(async () => service.save(OWNER, { id: 'aaa111', revision: 1, patch: { cursor: 2 } }))).toBe('not_found');
    expect(service.list(OWNER)).toEqual([]);
    expect(stores.byOwner.get('member').get('aaa111').revision).toBe(1);
  });

  it('opens a review with what is no longer available and whether notes are offered', async () => {
    const review = withMemory();
    reader.unavailable.mockResolvedValueOnce([0]);
    const opened = await service.open(OWNER, { id: review.id });
    expect(opened.review.responses[0].text).toBe('The tomatoes in August.');
    expect(opened.unavailable).toEqual([0]);
    expect(opened.notes).toEqual({ offered: false, reason: 'not_owner' });
    expect(reader.unavailable).toHaveBeenCalledWith({ ownerKey: 'member', sub: 'member', materials: [] });
  });
});

describe('ReviewService save', () => {
  it('saves a patch at revision + 1 and refuses a stale revision', async () => {
    const review = start();
    const saved = service.save(OWNER, { id: review.id, revision: 1, patch: { memory: ['The tomatoes in August.'], cursor: 2 } }).review;
    expect(saved).toMatchObject({ revision: 2, cursor: 2 });
    expect(await codeOf(async () => service.save(OWNER, { id: review.id, revision: 1, patch: { cursor: 3 } }))).toBe('stale_revision');
    expect(stores.byOwner.get('member').get('aaa111').cursor).toBe(2);
  });

  it('passes a rule refusal through and writes nothing', async () => {
    const review = start();
    expect(await codeOf(async () => service.save(OWNER, { id: review.id, revision: 1, patch: { evidence: [{ text: 'x' }] } }))).toBe('baseline_required');
    expect(stores.byOwner.get('member').get('aaa111').revision).toBe(1);
  });
});

describe('ReviewService moments', () => {
  it('reads nothing and ranks nothing until a memory response is saved', async () => {
    const review = start();
    expect(await codeOf(() => service.moments(OWNER, { id: review.id, revision: 1 }))).toBe('baseline_required');
    expect(reader.read).not.toHaveBeenCalled();
    expect(ranker.rank).not.toHaveBeenCalled();
  });

  it('refuses a stale revision before reading anything', async () => {
    const review = withMemory();
    expect(await codeOf(() => service.moments(OWNER, { id: review.id, revision: review.revision - 1 }))).toBe('stale_revision');
    expect(reader.read).not.toHaveBeenCalled();
  });

  it('shows up to 12 moments, records how each was picked, the coverage and the load', async () => {
    const review = withMemory();
    const result = await service.moments(OWNER, { id: review.id, revision: review.revision });
    expect(reader.read).toHaveBeenCalledWith({ ownerKey: 'member', sub: 'member', period: PERIOD });
    expect(ranker.rank).toHaveBeenCalledTimes(1);
    expect(ranker.rank.mock.calls[0][0]).toBe(QUESTION);
    expect(ranker.rank.mock.calls[0][1]).toHaveLength(24);
    expect(result.shown).toBe(12);
    expect(result.ranking).toBe('model');
    expect(result.review.revision).toBe(review.revision + 1);
    expect(result.review.materials).toHaveLength(12);
    expect(result.review.materials.filter((m) => m.pickedBy === 'model')).toHaveLength(9);
    expect(result.review.materials.filter((m) => m.pickedBy === 'spread')).toHaveLength(3);
    expect(result.review.materials.filter((m) => m.pickedBy === 'model').every((m) => m.ref.key === 'k1')).toBe(true);
    expect(result.review.materials.every((m) => m.kept === 'unset' && m.label.startsWith('moment '))).toBe(true);
    expect(result.review.coverage).toEqual(COVERAGE);
    expect(result.review.loads).toEqual([{ at: '2026-01-10T12:00:00.000Z', ranking: 'model', model: 'ranker-1' }]);
    expect(result.notes).toEqual({ offered: false, reason: 'not_owner' });
  });

  it('falls back to a spread draw when ranking fails, and says so', async () => {
    ranker.rank.mockResolvedValueOnce(null);
    const review = withMemory();
    const result = await service.moments(OWNER, { id: review.id, revision: review.revision });
    expect(result.ranking).toBe('fallback');
    expect(result.review.materials).toHaveLength(12);
    expect(result.review.materials.every((m) => m.pickedBy === 'spread')).toBe(true);
    expect(result.review.loads).toEqual([{ at: '2026-01-10T12:00:00.000Z', ranking: 'fallback' }]);
  });

  it('shows different moments on a second load', async () => {
    const review = withMemory();
    const first = await service.moments(OWNER, { id: review.id, revision: review.revision });
    const second = await service.moments(OWNER, { id: review.id, revision: first.review.revision });
    expect(second.review.materials).toHaveLength(24);
    expect(new Set(second.review.materials.map((m) => JSON.stringify(m.ref))).size).toBe(24);
    expect(second.review.loads).toHaveLength(2);
    expect(ranker.rank.mock.calls[1][1]).toHaveLength(12);
    const third = await service.moments(OWNER, { id: review.id, revision: second.review.revision });
    expect(third.shown).toBe(0);
    expect(third.review.materials).toHaveLength(24);
  });

  it('writes nothing when a save lands while the moments are being read', async () => {
    const review = withMemory();
    reader.read.mockImplementationOnce(async () => {
      service.save(OWNER, { id: review.id, revision: review.revision, patch: { cursor: 2, letter: { text: 'A letter.' } } });
      return { candidates: clone(CANDIDATES), coverage: clone(COVERAGE), notes: { offered: true } };
    });
    expect(await codeOf(() => service.moments(OWNER, { id: review.id, revision: review.revision }))).toBe('stale_revision');
    const stored = stores.byOwner.get('member').get('aaa111');
    expect(stored.materials).toEqual([]);
    expect(stored.letter.text).toBe('A letter.');
  });

  it('logs counts and the ranking, never the question or a caption', async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    service = new ReviewService({
      storeFor: stores.storeFor, candidateReader: reader, ranker, newId: () => 'ddd444', random: seeded(), clock: { now: () => now }, logger,
    });
    const review = service.create(OWNER, { question: QUESTION, period: PERIOD }).review;
    const saved = service.save(OWNER, { id: review.id, revision: 1, patch: { memory: ['The tomatoes in August.'] } }).review;
    await service.moments(OWNER, { id: review.id, revision: saved.revision });
    expect(logger.info).toHaveBeenCalledWith('life.review.moments-loaded', { candidates: 24, shown: 12, ranking: 'model' });
    const written = JSON.stringify([logger.info.mock.calls, logger.warn.mock.calls, logger.error.mock.calls]);
    for (const text of ['garden', 'tomatoes', 'moment ', 'ddd444']) expect(written).not.toContain(text);
  });
});

describe('ReviewService seal and follow-up', () => {
  it('seals, then accepts the follow-up once and nothing else', async () => {
    const review = withMemory();
    const sealed = service.seal(OWNER, { id: review.id, revision: review.revision }).review;
    expect(sealed).toMatchObject({ status: 'sealed', followUpState: 'waiting', followUp: { dueOn: '2026-02-09' } });
    expect(await codeOf(async () => service.save(OWNER, { id: review.id, revision: sealed.revision, patch: { cursor: 1 } }))).toBe('sealed');
    expect(await codeOf(() => service.moments(OWNER, { id: review.id, revision: sealed.revision }))).toBe('sealed');
    const answers = { saw: 'The club, not the crop.', affectedDay: 'I went on a Saturday.', worthIt: 'yes' };
    now = new Date('2026-02-09T12:00:00Z');
    const done = service.followUp(OWNER, { id: review.id, revision: sealed.revision, answers }).review;
    expect(done).toMatchObject({ followUpState: 'complete', followUp: { ...answers, completedAt: '2026-02-09T12:00:00.000Z' } });
    expect(await codeOf(async () => service.followUp(OWNER, { id: review.id, revision: done.revision, answers }))).toBe('followup_done');
  });

  it('refuses a follow-up before its due date and leaves it open for the day it falls due', async () => {
    const review = withMemory();
    const sealed = service.seal(OWNER, { id: review.id, revision: review.revision }).review;
    const answers = { saw: 'The club, not the crop.', affectedDay: 'I went on a Saturday.', worthIt: 'yes' };
    expect(await codeOf(async () => service.followUp(OWNER, { id: review.id, revision: sealed.revision, answers }))).toBe('not_due');
    now = new Date('2026-02-08T23:59:00Z');
    expect(await codeOf(async () => service.followUp(OWNER, { id: review.id, revision: sealed.revision, answers }))).toBe('not_due');
    const stored = (await service.open(OWNER, { id: review.id })).review;
    expect(stored).toMatchObject({ revision: sealed.revision, followUpState: 'waiting', followUp: { dueOn: '2026-02-09' } });
    expect(stored.followUp).not.toHaveProperty('completedAt');
    now = new Date('2026-02-09T00:00:00Z');
    expect(service.followUp(OWNER, { id: review.id, revision: sealed.revision, answers }).review.followUpState).toBe('complete');
  });

  it('reports a follow-up as due from its due date until it is answered', () => {
    const review = withMemory();
    const sealed = service.seal(OWNER, { id: review.id, revision: review.revision }).review;
    expect(service.due(OWNER)).toBe(false);
    now = new Date('2026-02-09T00:30:00Z');
    expect(service.due(OWNER)).toBe(true);
    expect(service.due(OTHER)).toBe(false);
    now = new Date('2026-04-01T12:00:00Z');
    expect(service.due(OWNER)).toBe(true);
    expect(service.list(OWNER)[0]).toMatchObject({ followUpState: 'due', noReturn: true, dueOn: '2026-02-09' });
    service.followUp(OWNER, { id: review.id, revision: sealed.revision, answers: { saw: 'x', affectedDay: 'y', worthIt: 'no' } });
    expect(service.due(OWNER)).toBe(false);
    expect(service.list(OWNER)[0]).toMatchObject({ followUpState: 'complete', noReturn: true });
  });
});

describe('ReviewService revision type', () => {
  it.each([undefined, null, '2', 2.5, NaN])('answers invalid, not stale, when the revision is %s', async (revision) => {
    const review = withMemory();
    expect(await codeOf(async () => service.save(OWNER, { id: review.id, revision, patch: { cursor: 3 } }))).toBe('invalid');
    expect(await codeOf(() => service.moments(OWNER, { id: review.id, revision }))).toBe('invalid');
    expect(await codeOf(async () => service.seal(OWNER, { id: review.id, revision }))).toBe('invalid');
    expect(await codeOf(async () => service.followUp(OWNER, { id: review.id, revision, answers: { saw: 'x', affectedDay: 'y', worthIt: 'yes' } }))).toBe('invalid');
    expect(reader.read).not.toHaveBeenCalled();
  });

  it('still answers stale for a whole number that is not the stored revision', async () => {
    const review = withMemory();
    expect(await codeOf(async () => service.save(OWNER, { id: review.id, revision: review.revision + 5, patch: { cursor: 3 } }))).toBe('stale_revision');
  });
});

describe('ReviewService growth caps', () => {
  it('loads moments 20 times for one review, then refuses without reading a record or asking a model', async () => {
    let review = withMemory();
    for (let n = 0; n < 20; n += 1) review = (await service.moments(OWNER, { id: review.id, revision: review.revision })).review;
    expect(review.loads).toHaveLength(20);
    reader.read.mockClear();
    ranker.rank.mockClear();
    expect(await codeOf(() => service.moments(OWNER, { id: review.id, revision: review.revision }))).toBe('load_limit');
    expect(reader.read).not.toHaveBeenCalled();
    expect(ranker.rank).not.toHaveBeenCalled();
    const saved = service.save(OWNER, { id: review.id, revision: review.revision, patch: { cursor: 3 } }).review;
    expect(saved).toMatchObject({ cursor: 3, revision: review.revision + 1 });
  });

  it('creates 200 reviews for one owner, refuses the next, and counts each owner alone', async () => {
    let made = 0;
    service = new ReviewService({
      storeFor: stores.storeFor, candidateReader: reader, ranker,
      newId: () => String(made += 1).padStart(32, '0'), random: seeded(), clock: { now: () => now },
    });
    for (let n = 0; n < 200; n += 1) start();
    expect(await codeOf(async () => start())).toBe('review_limit');
    expect(stores.byOwner.get('member').size).toBe(200);
    expect(start(OTHER).status).toBe('draft');
  });
});
