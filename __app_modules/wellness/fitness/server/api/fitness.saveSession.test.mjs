// POST /save_session, from the request to the YAML files and the ended event,
// over the real router, operations, service and store in a temporary directory.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createFitnessRouter } from './fitness.mjs';
import { FitnessSessionOperations } from '../application/services/FitnessSessionOperations.mjs';
import { SessionService } from '../application/services/SessionService.mjs';
import { PUBLIC_SESSION_FIELDS } from '../application/sessionRecords.mjs';
import { makeHarness, HH } from '../../../../../tests/_lib/fitness/sessionMergeFixtures.mjs';

const ID = '20261010021500';
const OTHER = '20261010021511';

const payload = (over = {}) => ({
  version: 3,
  sessionId: `fs_${ID}`,
  timezone: 'Asia/Tokyo',
  session: {
    id: ID, date: '2026-10-10', start: '2026-10-10 02:15:00.250', end: '2026-10-10 02:25:00.750', duration_seconds: 600,
  },
  participants: { 'test-rider': { display_name: 'Test Rider', is_primary: true } },
  timeline: { interval_seconds: 5, tick_count: 3, encoding: 'rle', series: { 'test-rider:hr': '[[120,3]]' }, events: [] },
  ...over,
});

let harnesses;

function setUp({ ended = vi.fn(), changed = vi.fn(), wrapStore = (store) => store, config = null, transportIncidents = null } = {}) {
  const h = makeHarness();
  harnesses.push(h);
  const reads = [];
  const read = h.store.findById.bind(h.store);
  h.store.findById = (id, hid) => { reads.push(id); return read(id, hid); };
  const update = h.store.update.bind(h.store);
  h.store.update = (id, ...rest) => { reads.push(id); return update(id, ...rest); };
  const service = new SessionService({ sessionStore: wrapStore(h.store), defaultHouseholdId: HH });
  const logger = { info() {}, warn: vi.fn(), error: vi.fn(), debug() {} };
  const operations = new FitnessSessionOperations({
    sessions: service, publications: { ended }, onSessionsChanged: changed, config, transportIncidents, logger,
  });
  const app = express();
  app.use(express.json());
  app.use('/', createFitnessRouter({ sessionService: service, fitnessSessionOperations: operations, logger }));
  const save = (sessionData) => request(app).post('/save_session').send({ sessionData });
  return { h, reads, ended, changed, logger, app, save };
}

beforeEach(() => { harnesses = []; });
afterEach(() => { for (const h of harnesses) h.cleanup(); });

describe('one session ID per save (SD08.4)', () => {
  it('refuses root and nested IDs that disagree, with no read, write or event', async () => {
    const t = setUp();
    const res = await t.save(payload({ sessionId: OTHER }));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('SESSION_ID_MISMATCH');
    expect(t.reads).toEqual([]);
    expect(t.h.onDisk(ID)).toBeNull();
    expect(t.h.onDisk(OTHER)).toBeNull();
    expect(t.ended).not.toHaveBeenCalled();
    expect(t.changed).not.toHaveBeenCalled();
  });

  it.each([
    ['prefixed root, bare nested', { sessionId: `fs_${ID}` }],
    ['nested only', { sessionId: undefined }],
    ['root only', { session: { ...payload().session, id: undefined } }],
  ])('uses the canonical ID for read, save, notice and event: %s', async (_, over) => {
    const t = setUp();
    const res = await t.save(payload(over));
    expect(res.status).toBe(200);
    expect(new Set(t.reads)).toEqual(new Set([ID]));
    expect(t.h.onDisk(ID).sessionId).toBe(ID);
    expect(t.changed).toHaveBeenCalledWith(expect.objectContaining({ operation: 'saved', sessionId: ID }));
    expect(t.ended).toHaveBeenCalledWith(expect.objectContaining({ sessionId: ID }));
    expect(res.body.sessionId).toBe(ID);
    expect(res.body.sessionData.sessionId).toBe(ID);
  });

  it.each([
    ['no ID', { sessionId: undefined, session: {} }],
    ['an unusable nested ID beside a good root', { session: { ...payload().session, id: 'not-an-id' } }],
    ['an unusable root ID beside a good nested one', { sessionId: 'not-an-id' }],
  ])('refuses %s', async (_, over) => {
    const t = setUp();
    const res = await t.save(payload(over));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_SESSION_ID');
    expect(t.reads).toEqual([]);
  });

  it('ends and deletes under the canonical ID too', async () => {
    const t = setUp();
    await t.save(payload());
    t.changed.mockClear();
    t.ended.mockClear();
    await request(t.app).post(`/sessions/fs_${ID}/end`).send({ endTime: Date.parse('2026-10-09T17:30:00Z') }).expect(200);
    await request(t.app).delete(`/sessions/fs_${ID}`).expect(200);
    expect(t.changed.mock.calls.map(([change]) => [change.operation, change.sessionId])).toEqual([['ended', ID], ['deleted', ID]]);
    expect(t.ended).toHaveBeenCalledWith(expect.objectContaining({ sessionId: ID }));
  });
});

describe('what a save publishes (SD08.1)', () => {
  it('a re-save of the same ended session publishes once, although the file holds whole seconds', async () => {
    const t = setUp();
    await t.save(payload());
    await t.save(payload());
    expect(t.ended).toHaveBeenCalledTimes(1);
  });

  it('a corrected roster publishes again, for the household it was saved in', async () => {
    const t = setUp();
    await t.save(payload());
    await t.save(payload({ participants: { ...payload().participants, 'rider-b': { display_name: 'Rider B' } } }));
    expect(t.ended.mock.calls.map(([fact]) => [fact.householdId, fact.learnerIds]))
      .toEqual([[HH, ['test-rider']], [HH, ['test-rider', 'rider-b']]]);
  });

  it('an autosave that lands after End does not reopen the session', async () => {
    const t = setUp();
    await t.save(payload());
    await request(t.app).post(`/sessions/${ID}/end`).send({ endTime: Date.parse('2026-10-09T17:25:00Z') }).expect(200);
    const late = await t.save(payload({ finalized: false }));
    expect(late.body.sessionData.finalized).toBe(true);
    expect(t.h.onDisk(ID).finalized).toBe(true);
  });

  it('a nested-only retry finds what the first save stored', async () => {
    const t = setUp();
    await t.save(payload());
    await t.save(payload({ sessionId: undefined }));
    expect(t.ended).toHaveBeenCalledTimes(1);
  });

  it('reads the start and end in the timezone of the session', async () => {
    const t = setUp();
    await t.save(payload());
    expect(t.ended).toHaveBeenCalledWith(expect.objectContaining({
      startMs: Date.parse('2026-10-09T17:15:00.250Z'), endMs: Date.parse('2026-10-09T17:25:00.750Z'),
    }));
  });

  it('a publisher that rejects after the commit leaves a saved session with a warning', async () => {
    const t = setUp({ ended: vi.fn(async () => { throw new Error('bus down at /srv/bus'); }) });
    const res = await t.save(payload());
    expect(res.status).toBe(200);
    expect(res.body.warnings).toEqual(['ended_event_not_delivered']);
    expect(JSON.stringify(res.body)).not.toContain('/srv');
    expect(t.h.onDisk(ID)).toBeTruthy();
    expect(t.logger.warn).toHaveBeenCalledWith('fitness.sessions.ended-publish-failed', expect.objectContaining({ sessionId: ID }));
  });

  it('an alert record that fails after the commit is a warning too', async () => {
    const t = setUp({ transportIncidents: { recordCommitted: async () => { throw new Error('disk'); } } });
    const res = await t.save(payload());
    expect(res.status).toBe(200);
    expect(res.body.warnings).toEqual(['transport_alert_not_recorded']);
  });
});

describe('the public save response (IF11.5)', () => {
  it('is identical under two storage roots and holds no path', async () => {
    const answers = [];
    for (let i = 0; i < 2; i += 1) {
      const t = setUp();
      t.h.seedFrames(ID, { 'one.jpg': 'one' });
      answers.push({ text: (await t.save(payload())).text, root: t.h.tmpDir });
    }
    expect(answers[0].text).toBe(answers[1].text);
    expect(answers[0].root).not.toBe(answers[1].root);
    expect(answers[0].text).not.toMatch(/fitness\/|screenshots|\.yml|\/tmp|\/var/);
  });

  it('answers a storage failure with 503 and a fixed code, not the exception', async () => {
    const t = setUp({ wrapStore: (store) => {
      store.update = async () => { throw Object.assign(new Error("ENOSPC: no space left, write '/srv/data/household/x.yml'"), { code: 'ENOSPC' }); };
      return store;
    } });
    const res = await t.save(payload());
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: 'Session storage is unavailable', code: 'SESSION_STORAGE_UNAVAILABLE' });
    expect(t.ended).not.toHaveBeenCalled();
    expect(t.logger.error).toHaveBeenCalledWith('fitness.sessions.save.error', expect.objectContaining({ code: 'ENOSPC' }));
  });

  it('keeps a missing body at 400, a malformed participant at 400 and a blocked writer at 403', async () => {
    const t = setUp();
    await t.save(undefined).expect(400);
    const bad = await t.save(payload({ participants: { 'test-rider': null } }));
    expect([bad.status, bad.body.code]).toEqual([400, 'INVALID_PARTICIPANT']);
    const blocked = setUp({ config: { mayWriteSession: () => false } });
    await blocked.save(payload()).expect(403);
    expect(blocked.reads).toEqual([]);
  });

  it('shows only the listed session fields, on save and on detail', async () => {
    const t = setUp();
    t.h.seed({ ...payload(), sessionId: ID, internal_note: 'server only', treasureBox: { totalRings: 0 } });
    const saved = await t.save(payload({ stray: 'client only' }));
    const detail = await request(t.app).get(`/sessions/${ID}`).expect(200);
    for (const session of [saved.body.sessionData, detail.body.session]) {
      expect(Object.keys(session).filter((key) => !PUBLIC_SESSION_FIELDS.includes(key))).toEqual([]);
      expect(session).not.toHaveProperty('internal_note');
      expect(session).not.toHaveProperty('stray');
    }
    // The store still keeps the field the API does not show.
    expect(t.h.onDisk(ID).internal_note).toBe('server only');
  });
});
