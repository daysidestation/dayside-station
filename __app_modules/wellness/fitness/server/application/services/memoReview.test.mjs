import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FitnessVoiceMemoService } from './FitnessVoiceMemoService.mjs';
import { VoiceMemoRetryWorker } from './VoiceMemoRetryWorker.mjs';
import { createFitnessRouter } from '../../api/fitness.mjs';
import { SessionService } from './SessionService.mjs';
import { FilesystemVoiceMemoArtifactStore } from '../../adapters/FilesystemVoiceMemoArtifactStore.mjs';
import { YamlSessionDatastore } from '../../adapters/persistence/YamlSessionDatastore.mjs';
import { FitnessActivityEnrichmentService } from '../FitnessActivityEnrichmentService.mjs';
import { YamlFitnessHistoryRepository } from '../../adapters/YamlFitnessHistoryRepository.mjs';
import { buildActivityDescription } from '../../domain/services/buildActivityDescription.mjs';

const sessionId = '20261221100000';
const hid = 'test';
const base = { sessionId, startTime: 1, timeline: { events: [{ type: 'video', timestamp: 1 }] } };
const logger = {};
let dir, store, sessions, memos, artifacts, provider;
const read = () => store.findById(sessionId, hid);
const review = (ref, action, nextRef, household = hid, id = sessionId) =>
  memos.review({ ref, action, nextRef, sessionId: id }, household);
const upload = n => memos.transcribe({ audioBuffer: Buffer.from([n]), mimeType: 'audio/webm',
  context: { signalQuality: 'quiet' }, sessionId: 'fs_' + sessionId }, hid);
async function append(n) {
  const { memo } = await upload(n);
  await sessions.appendVoiceMemo(sessionId, hid, memo);
  return memo.memoId;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(1800000000000);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));
  const configService = { getDataDir: () => dir, getDefaultHouseholdId: () => hid,
    getHouseholdPath: (rel, household) => path.join(dir, household, rel) };
  store = new YamlSessionDatastore({ configService, mediaRoot: dir });
  sessions = new SessionService({ sessionStore: store });
  artifacts = new FilesystemVoiceMemoArtifactStore({ configService, logger });
  provider = vi.fn(async () => ({ transcriptClean: 'fixture' }));
  memos = new FitnessVoiceMemoService({ sessions, artifacts, logger, transcription: { transcribeVoiceMemo: provider },
    config: { getNormalizedConfig: () => ({ voice_memos: { retain_suspect_audio: true } }) } });
  await store.save(base, hid);
});
afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
});

it('late write', async () => {
  const a = await append(1);
  const stale = await read();
  stale.metadata = { memoDecisions: {} };
  stale.timeline.events.push({ type: 'voice_memo_start', timestamp: 2, data: { memoId: a } });
  const b = await append(2);
  expect(await review(a, 'replace', b)).toEqual({ ok: true, activeRef: b });
  await store.save(stale, hid);
  const before = await read();
  expect(before.timeline.events.map(e => e.type)).toEqual(['video', 'voice_memo']);
  expect(before.summary.voiceMemos.map(m => m.memoId)).toEqual([b]);
  for (let i = 0; i < 2; i++) expect(await review(b, 'delete')).toEqual({ ok: true, activeRef: null });
  await sessions.appendVoiceMemo(sessionId, hid, { memoId: b, transcriptClean: 'fixture' });
  await store.save(before, hid);
  const disk = await read();
  const timelineMemos = disk.timeline.events.filter(e => e.type.startsWith('voice_memo'));
  const [history] = await store.findByDate('2026-12-21', hid);
  expect([timelineMemos, disk.summary.voiceMemos, history.voiceMemos]).toEqual([[], [], []]);
  expect(artifacts.readAudio(hid, a)).toBeNull();
});

it('worker race', async () => {
  const a = await append(1);
  const stale = await read();
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const get = sessions.getSession.bind(sessions);
  vi.spyOn(sessions, 'getSession').mockImplementationOnce(async (...args) => {
    entered.resolve();
    await resume.promise;
    return get(...args);
  });
  artifacts.update(hid, a, { state: 'retryable', nextAttemptAt: 0 });
  const worker = () => new VoiceMemoRetryWorker({ memos, artifacts, logger });
  const tick = worker().tick();
  await entered.promise;
  vi.spyOn(artifacts, 'purgeAudio').mockImplementationOnce(() => { throw Error('crash'); });
  await expect(review(a, 'delete')).rejects.toThrow('crash');
  await Promise.all([store.save(stale, hid), store.save({ ...stale, endTime: 2 }, hid)]);
  worker();
  resume.resolve();
  await tick;
  expect(await memos.retryArtifact(hid, a)).toMatchObject({ kind: 'not_found' });
  expect(await upload(1)).toMatchObject({ kind: 'not_found' });
  expect(provider).toHaveBeenCalledTimes(1);
  expect((await read()).summary.voiceMemos).toEqual([]);
  expect(artifacts.readAudio(hid, a)).toBeNull();
  expect(artifacts.get(hid, a).transcript).toBeNull();
});

it('ownership', async () => {
  const a = await append(1);
  const b = (await upload(2)).memo.memoId;
  const before = await read();
  expect(await review(a, 'delete', undefined, 'other')).toMatchObject({ status: 404 });
  expect(await review(a, 'delete', undefined, hid, '20261221100001')).toMatchObject({ status: 404 });
  expect(await review(a, 'invalid')).toMatchObject({ status: 400 });
  expect(await review(a, 'replace', a)).toMatchObject({ status: 409 });
  expect(await read()).toEqual(before);
  for (let i = 0; i < 2; i++) expect(await review(a, 'replace', b)).toEqual({ ok: true, activeRef: b });
  expect(await review(b, 'replace', a)).toMatchObject({ status: 409 });
  expect((await read()).summary.voiceMemos.map(m => m.memoId)).toEqual([b]);
});

it('legacy', async () => {
  const a = (await upload(1)).memo.memoId;
  const legacy = { timestamp: 4, transcript: 'fixture' };
  const stale = { ...base, timeline: { events: [{ type: 'voice_memo', timestamp: 3,
    data: { memoId: a, transcript: 'fixture', reviewReason: 'quiet' } }] },
    summary: { voiceMemos: [{ ...legacy, timestamp: 3 }, legacy] } };
  await store.save(stale, hid);
  expect(await review(a, 'keep')).toEqual({ ok: true, activeRef: a });
  await store.save(stale, hid);
  expect((await read()).timeline.events[0].data.reviewReason).toBeUndefined();
  expect(artifacts.readAudio(hid, a)).toBeNull();
  await review(a, 'delete');
  expect((await read()).summary.voiceMemos).toEqual([legacy]);
});

it('routes review with the resolved household, ignoring a forged body', async () => {
  const ref = await append(1);
  const router = createFitnessRouter({ voiceMemoOperations: memos, defaultHouseholdId: hid, logger });
  const request = householdId => new Promise((resolve, reject) => {
    const body = { sessionId: 'fs_' + sessionId, ref, action: 'delete', householdId: hid };
    router.handle({ method: 'POST', url: '/voice_memo/review', body, householdId }, {
      status(code) { this.statusCode = code; return this; },
      json(result) { resolve([this.statusCode || 200, result]); },
    }, reject);
  });
  expect(await request('other')).toEqual([404, { ok: false }]);
  expect(await request(hid)).toEqual([200, { ok: true, activeRef: null }]);
});

it.each(['delete', 'replace'])('blocks replay after %s beyond the duplicate window', async action => {
  const a = await append(1);
  vi.setSystemTime(Date.now() + 11 * 60_000);
  const b = action === 'replace' ? await append(2) : undefined;
  expect(await review(a, action, b)).toEqual({ ok: true, activeRef: b ?? null });
  provider.mockClear();
  const refs = artifacts.list(hid).map(record => record.ref);
  expect(await upload(1)).toEqual({ kind: 'not_found' });
  expect(provider).not.toHaveBeenCalled();
  expect(artifacts.list(hid).map(record => record.ref)).toEqual(refs);
});

it('keeps timeline-only legacy memos visible in history after an append', async () => {
  const { sessionFilePath } = store.getStoragePaths(sessionId, hid);
  const events = [{ type: 'voice_memo', timestamp: 3, data: { transcript: 'legacy-fixture' } }];
  fs.writeFileSync(sessionFilePath + '.yml', JSON.stringify({ ...base, timeline: { events } }));
  const history = async () => (await store.findByDate('2026-12-21', hid))[0].voiceMemos.map(m => m.transcript);
  expect(await history()).toEqual(['legacy-fixture']);
  await append(2);
  expect(await history()).toEqual(['legacy-fixture', 'fixture']);
  await store.save(await read(), hid);
  expect(await history()).toEqual(['legacy-fixture', 'fixture']);
});

it('keeps unmatched summaries and timeline entries without timestamps across repeated saves', async () => {
  const stale = { ...base,
    summary: { voiceMemos: [{ transcript: 'summary-fixture' }] },
    timeline: { events: [{ type: 'voice_memo', data: { transcript: 'event-fixture' } }] },
  };
  for (let i = 0; i < 4; i++) {
    await store.save(i % 2 ? await read() : stale, hid);
    const [history] = await store.findByDate('2026-12-21', hid);
    expect(history.voiceMemos.map(m => m.transcript)).toEqual(['summary-fixture', 'event-fixture']);
  }
});

it.each(['delete', 'replace'])('preserves %s and current session fields across a delayed provider update', async action => {
  await store.save({ ...base, strava: { activityId: 'fixture-id' } }, hid);
  const a = await append(1);
  const b = await append(2);
  await review(a, 'keep');
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const historyRepository = new YamlFitnessHistoryRepository({ root: path.join(dir, hid, 'fitness/log') });
  const activityGateway = {
    getActivity: async () => ({}),
    updateActivity: vi.fn(async () => { entered.resolve(); await release.promise; }),
  };
  const enrichment = new FitnessActivityEnrichmentService({ historyRepository, activityGateway, logger });
  const task = enrichment.reEnrichDescription(sessionId, { memoId: a, transcriptClean: 'fixture' });
  await entered.promise;
  await review(a, action, action === 'replace' ? b : undefined);
  await store.save({ ...await read(), endTime: 42 }, hid);
  release.resolve();
  await task;
  const saved = await read();
  expect(saved.endTime).toBe(42);
  expect(saved.metadata.memoDecisions[a]).toEqual(action === 'delete' ? { deleted: true } : { replacedBy: b });
  expect(saved.summary.voiceMemos.map(m => m.memoId)).toEqual([b]);
  expect(saved.timeline.events.filter(e => e.type === 'voice_memo').map(e => e.data.memoId)).toEqual([b]);
  expect(saved.strava.pushed.description.match(/fixture/g)).toHaveLength(1);
  expect(buildActivityDescription(saved)).toBeNull();
});

it.each(['quiet', 'present'])('defers %s historical enrichment until confirmed Keep and deduplicates replay', async signalQuality => {
  await store.save({ ...base, endTime: 2 }, hid);
  const reEnrichDescription = vi.fn(async () => {});
  memos.enrichment = { reEnrichDescription };
  const { memo } = await memos.transcribe({ sessionId, context: { signalQuality },
    audioBuffer: Buffer.from([1]), mimeType: 'audio/webm' }, hid);
  expect(reEnrichDescription).not.toHaveBeenCalled();
  expect(buildActivityDescription(await read())).toBeNull();
  await review(memo.memoId, 'keep');
  await review(memo.memoId, 'keep');
  expect(buildActivityDescription(await read()).description).toContain('fixture');
  expect(reEnrichDescription).toHaveBeenCalledTimes(1);
  expect(reEnrichDescription).toHaveBeenCalledWith(sessionId, expect.objectContaining({ memoId: memo.memoId, reviewReason: null }));
});

it('commits owned decisions at 20 seconds before autosave and blocks later retries', async () => {
  const id = '20261221100001';
  vi.setSystemTime(Date.now() + 20000);
  const capture = async n => (await memos.transcribe({ sessionId: id, context: { signalQuality: 'quiet' },
    mimeType: 'audio/webm', audioBuffer: Buffer.from([n]) }, hid)).memo.memoId;
  const a = await capture(1);
  const b = await capture(2);
  const c = await capture(3);
  for (const [ref, action, nextRef] of [[a, 'delete'], [b, 'replace', c], [c, 'keep']]) {
    expect(await review(ref, action, nextRef, hid, id)).toEqual({ ok: true, activeRef: action === 'delete' ? null : nextRef ?? ref });
  }
  expect(await store.findById(id, hid)).toBeNull();
  const restarted = new YamlSessionDatastore({ configService: store.configService, mediaRoot: dir });
  memos.sessions = new SessionService({ sessionStore: restarted });
  expect(memos.sessions.memoDecision(id, hid, a)).toEqual({ deleted: true });
  vi.setSystemTime(Date.now() + 310000);
  const stale = { ...base, sessionId: id, timeline: { events: [a, b].map(memoId =>
    ({ type: 'voice_memo', data: { memoId, transcript: 'fixture' } })) } };
  await restarted.save(stale, hid);
  await restarted.save({ ...stale, endTime: 2 }, hid);
  await new VoiceMemoRetryWorker({ artifacts, memos, logger }).tick();
  const saved = await restarted.findById(id, hid);
  expect(saved.summary.voiceMemos.map(m => m.memoId)).toEqual([c]);
  expect(saved.summary.voiceMemos[0].reviewReason).toBeUndefined();
  expect(artifacts.get(hid, a).discarded).toBe(true);
  expect(artifacts.get(hid, b).discarded).toBe(true);
  expect(provider).toHaveBeenCalledTimes(3);
});

it('filters pending takes when stale autosaves omit review fields', async () => {
  const a = await append(1);
  const stale = await read();
  for (const evt of stale.timeline.events) {
    if (evt.type !== 'voice_memo') continue;
    delete evt.data.reviewReason;
    delete evt.data.reviewPending;
  }
  await store.save(stale, hid);
  expect(buildActivityDescription(await read())).toBeNull();
  await review(a, 'keep');
  expect(buildActivityDescription(await read()).description).toContain('fixture');
});

it('keeps clean provider recovery eligible without a listening reviewer', async () => {
  await store.save({ ...base, endTime: 2 }, hid);
  const reEnrichDescription = vi.fn(async () => {});
  memos.enrichment = { reEnrichDescription };
  provider.mockRejectedValueOnce(Object.assign(Error(), { status: 503 }));
  const failed = await memos.transcribe({ sessionId, audioBuffer: Buffer.from([1]), mimeType: 'audio/webm' }, hid);
  await memos.retryArtifact(hid, failed.artifact.ref);
  expect(reEnrichDescription).toHaveBeenCalledOnce();
  expect(buildActivityDescription(await read()).description).toContain('fixture');
});

it('skips the provider write when the confirmed memo is deleted during activity lookup', async () => {
  await store.save({ ...base, strava: { activityId: 'fixture-id' } }, hid);
  const ref = await append(1);
  await review(ref, 'keep');
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const historyRepository = new YamlFitnessHistoryRepository({ root: path.join(dir, hid, 'fitness/log') });
  const activityGateway = {
    getActivity: async () => { entered.resolve(); return release.promise; },
    updateActivity: vi.fn(),
  };
  const enrichment = new FitnessActivityEnrichmentService({ historyRepository, activityGateway, logger });
  const task = enrichment.reEnrichDescription(sessionId, { memoId: ref, transcriptClean: 'fixture' });
  await entered.promise;
  await review(ref, 'delete');
  release.resolve({});
  await task;
  expect(activityGateway.updateActivity).not.toHaveBeenCalled();
});

it('never publishes an interactive fallback that lacks an artifact for durable review', async () => {
  await store.save({ ...base, endTime: 2 }, hid);
  const reEnrichDescription = vi.fn(async () => {});
  const fallback = new FitnessVoiceMemoService({
    sessions, logger, transcription: { transcribeVoiceMemo: provider }, enrichment: { reEnrichDescription },
  });
  const result = await fallback.transcribe({ sessionId, audioBuffer: Buffer.from([1]) }, hid);
  expect(result.kind).toBe('transcribed');
  expect(reEnrichDescription).not.toHaveBeenCalled();
  expect(buildActivityDescription(await read())).toBeNull();
});
