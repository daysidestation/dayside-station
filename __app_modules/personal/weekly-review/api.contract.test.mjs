import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createWeeklyReviewRouter } from './server/api/weekly-review.mjs';
import { FilesystemWeeklyReviewStore } from './server/adapters/persistence/FilesystemWeeklyReviewStore.mjs';
import { WeeklyReviewNoPhotosAdapter } from './server/adapters/WeeklyReviewNoPhotosAdapter.mjs';
import { WeeklyReviewService } from './server/application/WeeklyReviewService.mjs';

const owner = '__app_modules/personal/weekly-review';
const base = '/api/v1/weekly-review';
const week = '2026-01-04', sessionId = 'sample-session-1';
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const audio = Buffer.from('sound').toString('base64');

// Real service and draft files in a temporary folder; nothing is transcribed or converted.
async function setup(onTestFinished) {
  const root = mkdtempSync(join(tmpdir(), 'weekly-review-contract-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const transcribe = vi.fn(async () => ({ transcriptRaw: 'We hiked.', transcriptClean: 'We hiked.' }));
  const service = new WeeklyReviewService({ dataPath: root, householdDir: root, mediaPath: root, householdId: 'home', timezone: 'UTC' }, {
    immichAdapter: new WeeklyReviewNoPhotosAdapter(), calendarData: { getEventsForDateRange: async () => [] },
    reviewStore: new FilesystemWeeklyReviewStore({ householdDir: root, mediaPath: root, logger }),
    transcriptionService: { transcribe }, runCommand: vi.fn(async () => { throw new Error('no converter'); }), logger,
  });
  vi.spyOn(service, 'getSchoolImage').mockImplementation(async ref => ref === 'course:known' ? { contentType: 'image/png', bytes: Buffer.from('picture') } : null);
  const spies = ['bootstrap', 'getContentExtent', 'getSchoolShowcase', 'saveRecording', 'appendEncodedChunk', 'listDrafts', 'finalizeDraft', 'discardDraft']
    .map(name => vi.spyOn(service, name)).concat(service.getSchoolImage);
  const fixture = await routerFixture({ owner, count: 14, owned: row => row.sourceOwner === owner,
    mount: app => app.use(base, createWeeklyReviewRouter({ weeklyReviewService: service, logger })) });
  return { ...fixture, spies, transcribe };
}

const reads = [['/bootstrap', { week }], ['/extent', { before: week }], ['/school/image', { ref: 'course:known' }], ['/school/showcase', { week }], ['/recording/drafts', { week }]];
const writes = [['post', '/recording', { audioBase64: audio, week }], ['post', '/recording/chunk', { sessionId, seq: 0, week, chunkBase64: audio }],
  ['post', '/recording/finalize', { sessionId, week }], ['delete', `/recording/drafts/${sessionId}?week=${week}`]];

it('refuses every route without a session or a grant, and touches nothing', async ({ onTestFinished }) => {
  const f = await setup(onTestFinished);
  const refused = async (name, status) => {
    for (const [path, query] of reads) for (const method of ['get', 'head']) await f.as(name)[method](base + path).query(query).expect(status);
    for (const [method, path, body] of writes) await f.as(name)[method](base + path).send(body).expect(status);
  };
  await refused(null, 401);
  await refused('member', 403);
  await refused('admin', 403);
  f.grant('weekly-review.read'); f.grant('weekly-review.write');
  f.state.current = false;
  await refused('member', 403);
  for (const spy of f.spies) expect(spy).not.toHaveBeenCalled();
});

it('shows the week with a read grant, which never allows recording', async ({ onTestFinished }) => {
  const f = await setup(onTestFinished), member = f.as('member');
  f.grant('weekly-review.read');
  for (const [path, query] of reads) {
    const response = await member.get(base + path).query(query).expect(200);
    if (path === '/school/image') expect(response.type).toBe('image/png');
    else f.valid('get', base + path, response);
    expect((await member.head(base + path).query(query).expect(200)).text).toBeFalsy();
  }
  f.valid('get', base + '/extent', await member.get(base + '/extent').expect(400));
  f.valid('get', base + '/school/image', await member.get(base + '/school/image').query({ ref: '../secret' }).expect(400));
  f.valid('get', base + '/school/image', await member.get(base + '/school/image').query({ ref: 'course:unknown' }).expect(404));
  f.valid('get', base + '/school/showcase', await member.get(base + '/school/showcase').query({ week: '2026-02-30' }).expect(400));
  for (const [method, path, body] of writes) await member[method](base + path).send(body).expect(403);
  expect(f.transcribe).not.toHaveBeenCalled();
});

it('records in pieces, finishes and discards with a write grant', async ({ onTestFinished }) => {
  const f = await setup(onTestFinished), member = f.as('member');
  f.grant('weekly-review.write'); f.grant('weekly-review.read');
  const chunk = (seq, id = sessionId) => member.post(base + '/recording/chunk').send({ sessionId: id, seq, week, chunkBase64: audio });
  expect(f.valid('post', base + '/recording/chunk', await chunk(0).expect(200)).nextSeq).toBe(1);
  expect(f.valid('post', base + '/recording/chunk', await chunk(0).expect(200)).duplicate).toBe(true);
  f.valid('post', base + '/recording/chunk', await chunk(5).expect(409));
  f.valid('post', base + '/recording/chunk', await member.post(base + '/recording/chunk').send({}).expect(400));
  expect(f.valid('get', base + '/recording/drafts', await member.get(base + '/recording/drafts').query({ week }).expect(200)).drafts).toHaveLength(1);
  const finalize = base + '/recording/finalize';
  expect(f.valid('post', finalize, await member.post(finalize).send({ sessionId, week, duration: 5 }).expect(200)).transcript.clean).toBe('We hiked.');
  f.valid('post', finalize, await member.post(finalize).send({ sessionId, week }).expect(404));
  f.valid('post', finalize, await member.post(finalize).send({}).expect(400));
  f.valid('post', base + '/recording', await member.post(base + '/recording').send({ audioBase64: audio, week, duration: 5 }).expect(200));
  f.valid('post', base + '/recording', await member.post(base + '/recording').send({}).expect(400));
  await chunk(0, 'sample-session-2').expect(200);
  const drafts = `${base}/recording/drafts/{sessionId}`;
  expect(f.valid('delete', drafts, await member.delete(`${base}/recording/drafts/sample-session-2?week=${week}`).expect(200)).existed).toBe(true);
  f.valid('delete', drafts, await member.delete(`${base}/recording/drafts/sample-session-2`).expect(400));
});
