import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { fileURLToPath } from 'url';
import { afterAll, describe, expect, it } from 'vitest';
import { signToken } from '#system/auth/jwt.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { bootstrapLifeplan } from './composition.mjs';

const SECRET = 'test-secret';
const JWT = { issuer: 'dayside-station', algorithm: 'HS256' };
const QUESTION = 'When did the garden do well?';
const MEMORY = 'The tomatoes in August.';
const LETTER = 'Dear me in a month.';
const PERIOD = { start: '2025-06-01', end: '2026-06-01', zone: 'America/Denver' };
// A well-formed review id that no review has.
const ABSENT = 'f'.repeat(32);
const PROFILES = new Map([['member', { username: 'member' }], ['other', { username: 'other' }]]);

const created = [];
afterAll(() => { for (const dir of created) fs.rmSync(dir, { recursive: true, force: true }); });

const tokenFor = (sub, sid) => signToken({ sub, hid: 'default', roles: [], ...(sid ? { sid } : {}) }, SECRET,
  { issuer: JWT.issuer, algorithm: JWT.algorithm, expiresIn: '1h' });

/** One wired Life router over a temporary data directory, with everything outside it faked. */
function build(over = {}) {
  const dataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'life-review-accept-'));
  created.push(dataPath);
  fs.mkdirSync(path.join(dataPath, 'member'), { recursive: true });
  fs.mkdirSync(path.join(dataPath, 'other'), { recursive: true });

  const world = {
    dataPath,
    now: new Date('2026-06-01T18:00:00Z'),
    days: {
      '2025-08-10': { sources: { calendar: [{ summary: 'Garden club' }] } },
      '2025-09-20': { sources: { journalist: { messages: [{ id: 'm1', content: 'A private journal entry about the beans.', timestamp: '2025-09-20T21:15:00-06:00' }] } } },
      '2025-11-02': { sources: { calendar: [{ summary: 'Seed swap' }] } },
    },
    notes: [{ id: 'n1', notebookId: 'nb1', title: 'What the garden taught me', createdAt: Date.parse('2026-01-15T03:00:00Z') }],
    sessions: new Set(['s-member', 's-other']),
    gatewayFails: false,
    gatewayCalls: [], recordReads: [], noteReads: 0, notified: 0, lines: [], urls: [],
  };

  const logger = {
    debug: (event, data) => world.lines.push({ event, data }),
    info: (event, data) => world.lines.push({ event, data }),
    warn: (event, data) => world.lines.push({ event, data }),
    error: (event, data) => world.lines.push({ event, data }),
    child: () => logger,
  };
  const aggregator = {
    getAvailableSources: () => ['calendar', 'journalist', 'lastfm'],
    aggregateRange: async (username, start, end) => {
      world.recordReads.push(username);
      return { days: Object.fromEntries(Object.entries(world.days).filter(([date]) => date >= start && date <= end)) };
    },
  };
  const notesAdapter = {
    listNotebooks: async () => [{ id: 'nb1', parentId: null, title: 'Resonance' }],
    listNotes: async () => { world.noteReads += 1; return world.notes; },
  };
  const gateway = {
    isConfigured: () => true,
    evaluate: async (state, questions, options) => {
      world.gatewayCalls.push({ state, questions, options });
      if (world.gatewayFails) throw new Error('model down');
      return { model: 'ranker-1', answers: Object.fromEntries(Object.keys(questions).map((key) => [key, { type: 'yesNo', probability: 0.6 }])) };
    },
  };
  // Any call on the notification service is counted. Review must make none.
  const notificationService = new Proxy({}, {
    get: (_target, name) => (name === 'then' ? undefined : (...args) => { world.notified += 1; return args.length ? undefined : null; }),
  });

  let made = 0;
  let seed = 9;
  const result = bootstrapLifeplan({
    dataPath, aggregator, notificationService, logger,
    userService: { getProfile: (name) => PROFILES.get(name) ?? null },
    listUserProfiles: () => PROFILES,
    reviewNotes: { repository: notesAdapter, owner: 'member', notebookTitle: 'Resonance' },
    reviewDecisionGateway: gateway,
    reviewIdFactory: () => String(made += 1).padStart(32, '0'),
    reviewRandom: () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; },
    clock: { now: () => world.now },
    ...over,
  });

  const app = express();
  app.use(express.json());
  app.use(tokenResolver({
    jwtSecret: SECRET, jwtConfig: JWT,
    sessionStore: { isActive: (sid) => world.sessions.has(sid), touch: () => {} },
  }));
  app.use((req, _res, next) => { world.urls.push(req.originalUrl); next(); });
  app.use('/api/v1/life', result.router);
  const http = request(app);

  const client = (token) => ({
    get: (route) => { const call = http.get(`/api/v1/life${route}`); return token ? call.set('Authorization', `Bearer ${token}`) : call; },
    post: (route, body = {}) => { const call = http.post(`/api/v1/life${route}`).send(body); return token ? call.set('Authorization', `Bearer ${token}`) : call; },
  });
  world.notifiedAtBoot = world.notified;
  return {
    world,
    member: client(tokenFor('member', 's-member')),
    other: client(tokenFor('other', 's-other')),
    anonymous: client(null),
    noSession: client(tokenFor('member', null)),
    fileOf: (owner, id) => path.join(dataPath, owner, 'life', 'reviews', `${id}.yml`),
  };
}

async function draftWithMoments(as) {
  const made = (await as.post('/reviews', { question: QUESTION, period: PERIOD }).expect(201)).body.review;
  const saved = (await as.post('/reviews/save', { id: made.id, revision: made.revision, memory: [MEMORY], cursor: 2 }).expect(200)).body.review;
  return (await as.post('/reviews/moments', { id: made.id, revision: saved.revision }).expect(200)).body;
}
async function sealedReview(as) {
  const { review } = await draftWithMoments(as);
  const saved = (await as.post('/reviews/save', { id: review.id, revision: review.revision, cursor: 4, letter: { text: LETTER } }).expect(200)).body.review;
  return (await as.post('/reviews/seal', { id: review.id, revision: saved.revision }).expect(200)).body.review;
}
const REVIEW_POSTS = ['/load', '/save', '/moments', '/seal', '/followup'];

describe('Review acceptance', () => {
  it('starts with no plan and no connected sources, lists every source as not read, and goes on', async () => {
    const { world, member } = build();
    world.days = {};
    world.notes = [];
    const loaded = await draftWithMoments(member);
    expect(loaded.shown).toBe(0);
    expect(loaded.review.materials).toEqual([]);
    expect(loaded.review.coverage).toEqual([{ source: 'calendar' }, { source: 'journalist' }, { source: 'lastfm' }, { source: 'notes' }]);
    const next = await member.post('/reviews/save', { id: loaded.review.id, revision: loaded.review.revision, cursor: 3 }).expect(200);
    expect(next.body.review.cursor).toBe(3);
  });

  it('answers 401 with no account, with a token that has no session id, and after sign-out, review or no review', async () => {
    const { world, member, anonymous, noSession } = build();
    const { review } = await draftWithMoments(member);
    for (const as of [anonymous, noSession]) {
      await as.get('/reviews').expect(401, { error: 'login_required' });
      await as.get('/reviews/due').expect(401, { error: 'login_required' });
      await as.post('/reviews/load', { id: review.id }).expect(401, { error: 'login_required' });
      await as.post('/reviews/load', { id: ABSENT }).expect(401, { error: 'login_required' });
    }
    world.sessions.delete('s-member');
    await member.get('/reviews').expect(401, { error: 'login_required' });
    await member.post('/reviews/load', { id: review.id }).expect(401, { error: 'login_required' });
    await member.post('/reviews/load', { id: ABSENT }).expect(401, { error: 'login_required' });
  });

  it('gives another person\'s review the same 404 as an id that does not exist, on every route', async () => {
    const { member, other } = build();
    const { review } = await draftWithMoments(member);
    for (const route of REVIEW_POSTS) {
      const theirs = await other.post(`/reviews${route}`, { id: review.id, revision: review.revision, cursor: 3, worthIt: 'yes', saw: '', affectedDay: '' });
      const absent = await other.post(`/reviews${route}`, { id: ABSENT, revision: review.revision, cursor: 3, worthIt: 'yes', saw: '', affectedDay: '' });
      expect([theirs.status, theirs.body]).toEqual([404, { error: 'not_found' }]);
      expect([absent.status, absent.body]).toEqual([404, { error: 'not_found' }]);
    }
    await other.post('/reviews/load', { id: '../../member/life/reviews/' + review.id }).expect(404, { error: 'not_found' });
    const after = (await member.post('/reviews/load', { id: review.id }).expect(200)).body.review;
    expect(after.revision).toBe(review.revision);
  });

  it('reads nothing of another member when their username or person id is in the query or body', async () => {
    const { world, member, other } = build();
    await draftWithMoments(member);
    const named = { username: 'member', personId: 'member', userId: 'member', ownerKey: 'member' };
    const list = await other.get('/reviews?username=member&personId=member').expect(200);
    expect(list.body).toEqual({ reviews: [] });
    expect((await other.get('/reviews/due?username=member').expect(200)).body).toEqual({ due: false });
    const made = await other.post('/reviews?username=member', { question: 'What did the winter teach?', period: PERIOD, ...named }).expect(201);
    expect(fs.existsSync(path.join(world.dataPath, 'other', 'life', 'reviews', `${made.body.review.id}.yml`))).toBe(true);
    expect(fs.readdirSync(path.join(world.dataPath, 'member', 'life', 'reviews'))).toHaveLength(1);
    expect(JSON.stringify([list.body, made.body])).not.toContain('garden');
  });

  it('answers 404 to a signed-in account that has no profile', async () => {
    const { world, anonymous } = build();
    world.sessions.add('s-stranger');
    const response = await anonymous.get('/reviews').set('Authorization', `Bearer ${tokenFor('stranger', 's-stranger')}`);
    expect([response.status, response.body]).toEqual([404, { error: 'not_found' }]);
    expect(fs.existsSync(path.join(world.dataPath, 'stranger'))).toBe(false);
  });

  it('refuses step 2 before a memory answer, reading no record and asking no model', async () => {
    const { world, member } = build();
    const made = (await member.post('/reviews', { question: QUESTION, period: PERIOD }).expect(201)).body.review;
    await member.post('/reviews/moments', { id: made.id, revision: made.revision }).expect(409, { error: 'baseline_required' });
    expect(world.recordReads).toEqual([]);
    expect(world.noteReads).toBe(0);
    expect(world.gatewayCalls).toEqual([]);
  });

  it('refuses a changed memory answer once a moment has been shown', async () => {
    const { member } = build();
    const { review } = await draftWithMoments(member);
    await member.post('/reviews/save', { id: review.id, revision: review.revision, memory: ['A better answer.'] }).expect(409, { error: 'frozen' });
    const after = (await member.post('/reviews/load', { id: review.id }).expect(200)).body.review;
    expect(after.responses.filter((r) => r.basis === 'memory').map((r) => r.text)).toEqual([MEMORY]);
  });

  it('resumes at the saved step on another device, and refuses the second of two saves from one revision', async () => {
    const { member } = build();
    const { review } = await draftWithMoments(member);
    await member.post('/reviews/save', { id: review.id, revision: review.revision, cursor: 3, decisions: [{ kind: 'keep', text: 'Keep the Saturday meetings.' }] }).expect(200);
    const resumed = (await member.post('/reviews/load', { id: review.id }).expect(200)).body.review;
    expect(resumed.cursor).toBe(3);
    expect(resumed.decisions.map((d) => d.text)).toEqual(['Keep the Saturday meetings.']);
    // Both devices loaded `resumed.revision`. The first save wins.
    await member.post('/reviews/save', { id: review.id, revision: resumed.revision, cursor: 4 }).expect(200);
    await member.post('/reviews/save', { id: review.id, revision: resumed.revision, letter: { text: 'From the second device.' } })
      .expect(409, { error: 'stale_revision' });
    const after = (await member.post('/reviews/load', { id: review.id }).expect(200)).body.review;
    expect(after.cursor).toBe(4);
    expect(after).not.toHaveProperty('letter');
  });

  it('keeps a key it does not know through a save', async () => {
    const { member, fileOf } = build();
    const { review } = await draftWithMoments(member);
    fs.appendFileSync(fileOf('member', review.id), 'x_future:\n  kept: [1, 2]\n');
    await member.post('/reviews/save', { id: review.id, revision: review.revision, cursor: 3 }).expect(200);
    expect(fs.readFileSync(fileOf('member', review.id), 'utf8')).toMatch(/x_future:\n\s+kept:/);
  });

  it('seals with zero kept moments and zero decisions, then accepts only the follow-up, once', async () => {
    const { world, member } = build();
    const sealed = await sealedReview(member);
    expect(sealed.status).toBe('sealed');
    expect(sealed.kept).toEqual({ model: 0, spread: 0 });
    expect(sealed.decisions).toEqual([]);
    const body = { id: sealed.id, revision: sealed.revision };
    await member.post('/reviews/save', { ...body, cursor: 2 }).expect(409, { error: 'sealed' });
    await member.post('/reviews/save', { ...body, letter: { text: 'Changed.' } }).expect(409, { error: 'sealed' });
    await member.post('/reviews/moments', body).expect(409, { error: 'sealed' });
    await member.post('/reviews/seal', body).expect(409, { error: 'sealed' });
    const answers = { saw: 'The club, not the crop.', affectedDay: 'I went on a Saturday.', worthIt: 'yes', specific: true, repeat: false };
    world.now = new Date('2026-07-01T18:00:00Z');
    await member.post('/reviews/followup', { ...body, ...answers, specific: 'yes' }).expect(400);
    const done = (await member.post('/reviews/followup', { ...body, ...answers }).expect(200)).body.review;
    expect(done.followUp).toMatchObject({ ...answers, completedAt: '2026-07-01T18:00:00.000Z' });
    await member.post('/reviews/followup', { id: sealed.id, revision: done.revision, ...answers }).expect(409, { error: 'followup_done' });
    await member.post('/reviews/save', { id: sealed.id, revision: done.revision, cursor: 1 }).expect(409, { error: 'sealed' });
  });

  it('refuses a follow-up before its due date, and still accepts it once on the day', async () => {
    const { world, member } = build();
    const sealed = await sealedReview(member);
    const answers = { saw: 'The club, not the crop.', affectedDay: 'I went on a Saturday.', worthIt: 'yes' };
    await member.post('/reviews/followup', { id: sealed.id, revision: sealed.revision, ...answers }).expect(409, { error: 'not_due' });
    // 05:00 UTC on 1 July is still 30 June in the declared zone.
    world.now = new Date('2026-07-01T05:00:00Z');
    await member.post('/reviews/followup', { id: sealed.id, revision: sealed.revision, ...answers }).expect(409, { error: 'not_due' });
    const waiting = (await member.post('/reviews/load', { id: sealed.id }).expect(200)).body.review;
    expect(waiting).toMatchObject({ revision: sealed.revision, followUpState: 'waiting', followUp: { dueOn: '2026-07-01' } });
    expect(waiting.followUp).not.toHaveProperty('completedAt');
    world.now = new Date('2026-07-01T06:00:00Z');
    const done = (await member.post('/reviews/followup', { id: sealed.id, revision: sealed.revision, ...answers }).expect(200)).body.review;
    expect(done).toMatchObject({ followUpState: 'complete', noReturn: false, followUp: answers });
  });

  it('answers 400 to a revision that is missing or not a whole number, and 404 to an id that is not 32 hex characters', async () => {
    const { member, fileOf } = build();
    const { review } = await draftWithMoments(member);
    for (const revision of [undefined, null, '3', 2.5]) {
      for (const route of ['/save', '/moments', '/seal', '/followup']) {
        await member.post(`/reviews${route}`, { id: review.id, revision, cursor: 3, worthIt: 'yes', saw: 'x', affectedDay: 'y' })
          .expect(400, { error: 'invalid' });
      }
    }
    for (const id of ['zq7id001', review.id.toUpperCase().replace('1', 'A'), `${review.id}0`, review.id.slice(1), `${review.id}.yml`, 7, null]) {
      await member.post('/reviews/load', { id }).expect(404, { error: 'not_found' });
      await member.post('/reviews/save', { id, revision: review.revision, cursor: 3 }).expect(404, { error: 'not_found' });
    }
    // A file with a safe name that is not an id is not reachable as a review.
    const source = fs.readFileSync(fileOf('member', review.id), 'utf8');
    const renamed = source.replace(`id: ${review.id}`, 'id: zq7id001').replace(`id: '${review.id}'`, 'id: zq7id001');
    expect(renamed).not.toBe(source);
    fs.writeFileSync(fileOf('member', 'zq7id001'), renamed);
    expect((await member.get('/reviews').expect(200)).body.reviews.map((row) => row.id)).toEqual([review.id]);
    await member.post('/reviews/load', { id: 'zq7id001' }).expect(404, { error: 'not_found' });
    expect((await member.post('/reviews/load', { id: review.id }).expect(200)).body.review.revision).toBe(review.revision);
  });

  it('lists the other reviews when one file cannot be parsed, and logs a count only', async () => {
    const { world, member, fileOf } = build();
    const { review } = await draftWithMoments(member);
    const broken = 'e'.repeat(32);
    fs.writeFileSync(fileOf('member', broken), 'id: [unclosed\n  question: "half a file\n');
    expect((await member.get('/reviews').expect(200)).body.reviews.map((row) => row.id)).toEqual([review.id]);
    expect((await member.get('/reviews/due').expect(200)).body).toEqual({ due: false });
    await member.post('/reviews/load', { id: broken }).expect(500, { error: 'save_failed' });
    const skipped = world.lines.filter((line) => line.event === 'life.review.files-skipped');
    expect(skipped).toHaveLength(2);
    for (const line of skipped) expect(line.data).toEqual({ count: 1 });
    expect(JSON.stringify(world.lines)).not.toContain(broken);
  });

  it('refuses the 21st moment load of a review and the 201st review of an account', async () => {
    const { world, member, other, fileOf } = build();
    let { review } = await draftWithMoments(member);
    for (let n = 1; n < 20; n += 1) review = (await member.post('/reviews/moments', { id: review.id, revision: review.revision }).expect(200)).body.review;
    expect(review.loads).toHaveLength(20);
    const reads = world.recordReads.length;
    await member.post('/reviews/moments', { id: review.id, revision: review.revision }).expect(409, { error: 'load_limit' });
    expect(world.recordReads).toHaveLength(reads);

    const source = fs.readFileSync(fileOf('member', review.id), 'utf8');
    for (let n = 2; n <= 200; n += 1) {
      const id = `d${String(n).padStart(31, '0')}`;
      fs.writeFileSync(fileOf('member', id), source.replace(`id: ${review.id}`, `id: ${id}`).replace(`id: '${review.id}'`, `id: ${id}`));
    }
    expect((await member.get('/reviews').expect(200)).body.reviews).toHaveLength(200);
    await member.post('/reviews', { question: QUESTION, period: PERIOD }).expect(409, { error: 'review_limit' });
    expect(fs.readdirSync(path.dirname(fileOf('member', review.id)))).toHaveLength(200);
    await other.post('/reviews', { question: QUESTION, period: PERIOD }).expect(201);
  });

  it('leaves the letter and responses as written when the life plan is edited after sealing', async () => {
    const { world, member } = build();
    const sealed = await sealedReview(member);
    fs.writeFileSync(path.join(world.dataPath, 'member', 'lifeplan.yml'), 'values:\n  - id: garden\n    name: Garden\n    rank: 1\ngoals: []\nbeliefs: []\n');
    const after = (await member.post('/reviews/load', { id: sealed.id }).expect(200)).body.review;
    expect(after.letter).toEqual(sealed.letter);
    expect(after.responses).toEqual(sealed.responses);
    expect(after.revision).toBe(sealed.revision);
  });

  it('shows the label and marks the moment when a referenced note is trashed after sealing', async () => {
    const { world, member } = build();
    const sealed = await sealedReview(member);
    const noteIndex = sealed.materials.findIndex((m) => m.ref.context === 'notes');
    expect(noteIndex).toBeGreaterThanOrEqual(0);
    expect((await member.post('/reviews/load', { id: sealed.id }).expect(200)).body.unavailable).toEqual([]);
    world.notes = [];
    const opened = (await member.post('/reviews/load', { id: sealed.id }).expect(200)).body;
    expect(opened.unavailable).toEqual([noteIndex]);
    expect(opened.review.materials[noteIndex].label).toBe('What the garden taught me');
    expect(opened.review.responses).toEqual(sealed.responses);
  });

  it('reads rotated dates as not available and still shows the label of a moment kept earlier', async () => {
    const { world, member } = build();
    const { review } = await draftWithMoments(member);
    const clubIndex = review.materials.findIndex((m) => m.label === 'Garden club');
    const kept = (await member.post('/reviews/save', {
      id: review.id, revision: review.revision, materials: [{ ref: review.materials[clubIndex].ref, kept: 'yes' }],
    }).expect(200)).body.review;
    world.days = {};
    const opened = (await member.post('/reviews/load', { id: review.id }).expect(200)).body;
    expect(opened.unavailable).toContain(clubIndex);
    expect(opened.review.materials[clubIndex]).toMatchObject({ label: 'Garden club', kept: 'yes' });
    const again = (await member.post('/reviews/moments', { id: review.id, revision: kept.revision }).expect(200)).body;
    expect(again.review.coverage).toContainEqual({ source: 'calendar' });
    expect(again.review.materials[clubIndex]).toMatchObject({ label: 'Garden club', kept: 'yes' });
  });

  it('offers no notes to an account that is not the Notes owner, and says why', async () => {
    const { world, other } = build();
    const loaded = await draftWithMoments(other);
    expect(loaded.notes).toEqual({ offered: false, reason: 'not_owner' });
    expect(loaded.review.materials.some((m) => m.ref.context === 'notes')).toBe(false);
    expect(loaded.review.coverage.map((row) => row.source)).not.toContain('notes');
    expect(world.noteReads).toBe(0);
    expect((await other.post('/reviews/load', { id: loaded.review.id }).expect(200)).body.notes).toEqual({ offered: false, reason: 'not_owner' });
  });

  it('uses the spread draw for every slice when ranking fails, and records the load as a fallback', async () => {
    const failing = build();
    failing.world.gatewayFails = true;
    const unconfigured = build({ reviewDecisionGateway: null });
    for (const { member } of [failing, unconfigured]) {
      const loaded = await draftWithMoments(member);
      expect(loaded.ranking).toBe('fallback');
      expect(loaded.review.materials.length).toBeGreaterThan(0);
      expect(loaded.review.materials.every((m) => m.pickedBy === 'spread')).toBe(true);
      expect(loaded.review.loads).toEqual([{ at: '2026-06-01T18:00:00.000Z', ranking: 'fallback' }]);
    }
  });

  it('sends the model the question and, per candidate, caption, date and source, and never a journal message', async () => {
    const { world, member } = build();
    const loaded = await draftWithMoments(member);
    expect(world.gatewayCalls).toHaveLength(1);
    const [{ state, questions, options }] = world.gatewayCalls;
    expect(options).toEqual({ timeout: 5000 });
    const { question, ...candidates } = state;
    expect(question).toBe(QUESTION);
    expect(Object.keys(candidates).sort()).toEqual(Object.keys(questions).sort());
    for (const value of Object.values(candidates)) expect(Object.keys(value).sort()).toEqual(['caption', 'date', 'source']);
    expect(Object.values(candidates).map((value) => value.source).sort()).toEqual(['calendar', 'calendar', 'notes']);
    const sent = JSON.stringify(world.gatewayCalls);
    for (const text of ['journal', 'beans', 'm1', 'n1', loaded.review.id, 'member', 'lifelog']) expect(sent).not.toContain(text);

    const journal = loaded.review.materials.find((m) => m.ref.source === 'journalist');
    expect(journal).toMatchObject({ pickedBy: 'spread', label: 'journalist, 21:15' });
    expect(loaded.review.materials).toHaveLength(4);
    for (const material of loaded.review.materials) expect(['model', 'spread']).toContain(material.pickedBy);
    expect(loaded.review.loads).toEqual([{ at: '2026-06-01T18:00:00.000Z', ranking: 'model', model: 'ranker-1' }]);

    const before = loaded.review.materials.map((m) => m.pickedBy);
    const again = (await member.post('/reviews/moments', { id: loaded.review.id, revision: loaded.review.revision }).expect(200)).body;
    expect(again.review.materials.map((m) => m.pickedBy)).toEqual(before);
  });

  it('stores and reports a period that spans a clock change in its declared zone', async () => {
    const { world, member } = build();
    // 03:30 UTC on 2 June is still 1 June in the declared zone.
    world.now = new Date('2026-06-02T03:30:00Z');
    const sealed = await sealedReview(member);
    expect(sealed.period).toEqual(PERIOD);
    expect(sealed.followUp.dueOn).toBe('2026-07-01');
    // The note was created at 03:00 UTC on 15 January, which is 14 January there.
    const note = sealed.materials.find((m) => m.ref.context === 'notes');
    expect(note.ref).toEqual({ context: 'notes', date: '2026-01-14', key: 'n1' });
    expect(sealed.coverage).toContainEqual({ source: 'notes', from: '2026-01-14', to: '2026-01-14' });
  });

  it('reports a due follow-up from a review route to its owner only, with no notification sent', async () => {
    const { world, member, other } = build();
    const sealed = await sealedReview(member);
    expect((await member.get('/reviews/due').expect(200)).body).toEqual({ due: false });
    world.now = new Date('2026-07-01T12:00:00Z');
    expect((await member.get('/reviews/due').expect(200)).body).toEqual({ due: true });
    expect((await other.get('/reviews/due').expect(200)).body).toEqual({ due: false });
    expect((await member.get('/reviews').expect(200)).body.reviews[0]).toMatchObject({ id: sealed.id, followUpState: 'due', noReturn: false });
    expect(world.notified).toBe(world.notifiedAtBoot);
  });

  it('marks a follow-up unanswered 30 days past its date as a no return and keeps the review readable', async () => {
    const { world, member } = build();
    const sealed = await sealedReview(member);
    world.now = new Date('2026-08-01T12:00:00Z');
    expect((await member.get('/reviews').expect(200)).body.reviews[0]).toMatchObject({ followUpState: 'due', noReturn: true });
    const opened = (await member.post('/reviews/load', { id: sealed.id }).expect(200)).body.review;
    expect(opened).toMatchObject({ status: 'sealed', noReturn: true, letter: { text: LETTER } });
    const late = (await member.post('/reviews/followup', { id: sealed.id, revision: opened.revision, saw: 'x', affectedDay: 'y', worthIt: 'unsure' }).expect(200)).body.review;
    expect(late).toMatchObject({ followUpState: 'complete', noReturn: true, followUp: { saw: 'x' } });
  });

  it('writes no review id or review text to a URL or to any log line', async () => {
    const { world, member } = build();
    const sealed = await sealedReview(member);
    world.now = new Date('2026-07-01T18:00:00Z');
    await member.post('/reviews/followup', { id: sealed.id, revision: sealed.revision, saw: 'The club, not the crop.', affectedDay: 'Yes.', worthIt: 'yes' }).expect(200);
    await member.post('/reviews/load', { id: ABSENT }).expect(404);
    await member.get('/user?username=member');
    await new Promise((resolve) => setImmediate(resolve));

    const private_ = [sealed.id, ABSENT, 'garden', 'tomatoes', 'Garden club', 'Seed swap', 'What the garden taught me', 'journalist, 21:15', LETTER, 'The club, not the crop.'];
    const urls = world.urls.join('\n');
    const logged = JSON.stringify(world.lines);
    for (const text of private_) {
      expect(urls).not.toContain(text);
      expect(logged).not.toContain(text);
    }
    const reviewUrls = world.urls.filter((url) => url.includes('/reviews'));
    expect(reviewUrls.length).toBeGreaterThan(5);
    expect(reviewUrls.every((url) => /^\/api\/v1\/life\/reviews(\/(due|load|save|moments|seal|followup))?$/.test(url))).toBe(true);
    const reviewLines = world.lines.filter((line) => String(line.event).startsWith('life.review.'));
    expect(reviewLines.map((line) => line.event).sort()).toEqual(['life.review.moments-loaded', 'life.review.ranked']);
  });

  it('is imported by the Life composition and by nothing else', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const root = path.resolve(here, '../../../..');
    const reviewModule = /YamlReviewStore\.mjs|review\/ReviewService\.mjs|review\/ReviewCandidateReader\.mjs|life\/reviews\.mjs|notes\/ResonanceNotesSource\.mjs/;
    const isSource = (name) => /\.(mjs|js|jsx)$/.test(name) && !/\.test\.(mjs|js|jsx)$/.test(name);
    const importers = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile() && isSource(entry.name) && reviewModule.test(fs.readFileSync(full, 'utf8'))) importers.push(path.relative(root, full));
      }
    };
    for (const tree of ['__app_modules', '__backend/src', '__capabilities', 'frontend/src']) {
      if (fs.existsSync(path.join(root, tree))) walk(path.join(root, tree));
    }
    expect(importers).toEqual(['__app_modules/personal/life/server/composition.mjs']);
  }, 60000);
});
