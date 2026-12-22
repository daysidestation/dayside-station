import React from 'react';
import { it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/react';

const noop = () => {};
const recorder = vi.hoisted(() => ({ retryTranscription: null }));
const logs = vi.hoisted(() => ({ playbackLog: null }));

vi.mock('@/lib/logging/singleton.js', () => {
  const make = () => ({ log: () => {}, debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, sampled: () => {}, child: () => make() });
  return { getDaysideLogger: () => make() };
});
vi.mock('../../../../../../__capabilities/playback/browser/contracts.mjs', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, playbackLog: (...args) => logs.playbackLog(...args) };
});
vi.mock('../../context/FitnessContext.jsx', () => ({ useFitnessContext: () => ctx, useFitness: () => ctx }));
vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
import { DaysideAPI } from '@/lib/api.mjs';
vi.mock('../panels/hooks/useVoiceMemoRecorder.js', async importOriginal => {
  const { default: useRecorder } = await importOriginal();
  return { default: opts => {
    if (recorder.real) return useRecorder(opts);
    recorder.capture = opts.onMemoCaptured;
    recorder.change = opts.onStateChange;
    return { isRecording: opts.sessionId && recorder.recording, error: recorder.error,
      retryTranscription: recorder.retry, hasAudioBlob: Boolean(recorder.retry),
      startRecording: noop, stopRecording: noop, cancelUpload: recorder.cancel, setError: noop };
  }};
});
vi.mock('../../shared/index.js', () => ({ MicLevelIndicator: () => null }));
import VoiceMemoOverlay from './VoiceMemoOverlay.jsx';
import { buildReviewOverlayState } from './voiceMemoReviewState.js';
import { VoiceMemoManager } from '../../hooks/fitness/VoiceMemoManager.js';
import { PersistenceManager } from '../../hooks/fitness/PersistenceManager.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FitnessVoiceMemoService } from '../../../server/application/services/FitnessVoiceMemoService.mjs';
import { SessionService } from '../../../server/application/services/SessionService.mjs';
import { FilesystemVoiceMemoArtifactStore } from '../../../server/adapters/FilesystemVoiceMemoArtifactStore.mjs';
import { YamlSessionDatastore } from '../../../server/adapters/persistence/YamlSessionDatastore.mjs';

const sessionId = '20261221100000';
const ctx = {};
let manager, service, dir, store, view, complete, provider, events;
function Harness({ id }) {
  const [state, set] = React.useState({ open: true, mode: 'redo', onComplete: complete });
  return <VoiceMemoOverlay overlayState={state} sessionId={id} voiceMemos={manager.summary}
    onOpenReview={(memoOrId, { autoAccept }) => set(buildReviewOverlayState({ memoOrId, autoAccept, carry: state }))}
    onOpenRedo={(memoId, options) => set({ open: true, mode: 'redo', memoId, ...options })}
    onAddMemo={m => manager.addMemo(m)} onReplaceMemo={(a,b) => manager.replaceMemo(a,b)}
    onRemoveMemo={a => manager.removeMemo(a)}
    onClose={({ completed = true } = {}) => { set({ open: false }); if (completed) state.onComplete?.(); ctx.resumeMusicPlayer(); }} />;
}
beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-21T18:02:00Z'));
  vi.stubGlobal('fetch', vi.fn(() => { throw Error('unexpected fetch'); }));
  logs.playbackLog = vi.fn();
  complete = vi.fn();
  ctx.resumeMusicPlayer = vi.fn();
  Object.assign(recorder, { real: false, recording: false, error: null, retry: null, cancel: vi.fn() });
  events = [];
  manager = new VoiceMemoManager();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-ui-'));
  const configService = { getDataDir: () => dir, getDefaultHouseholdId: () => 'test',
    getHouseholdPath: rel => path.join(dir, 'test', rel) };
  store = new YamlSessionDatastore({ configService, mediaRoot: dir });
  await store.save({ sessionId, startTime: 1, timeline: { events: [] } }, 'test');
  provider = vi.fn(async () => ({ transcriptClean: 'fixture' }));
  service = new FitnessVoiceMemoService({ sessions: new SessionService({ sessionStore: store }),
    artifacts: new FilesystemVoiceMemoArtifactStore({ configService, logger: {} }),
    logger: {}, transcription: { transcribeVoiceMemo: provider } });
  ctx.submitReview = vi.fn(input => service.review(input, 'test'));
  view = render(<Harness id={sessionId} />);
});
afterEach(() => {
  cleanup();
  fs.rmSync(dir, { recursive: true, force: true });
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
});
async function take(ms, quiet = true) {
  const startedAt = Date.now();
  vi.advanceTimersByTime(ms);
  const { memo } = await service.transcribe({ sessionId, startedAt, endedAt: Date.now(),
    context: { signalQuality: quiet ? 'quiet' : 'present' }, audioBuffer: Buffer.from([events.length]), mimeType: 'audio/webm' }, 'test');
  for (const type of ['voice_memo_start', 'voice_memo']) events.push({ type, timestamp: startedAt, data: { memoId: memo.memoId } });
  await act(async () => { await recorder.capture(memo); });
  return memo.memoId;
}
async function click(title) {
  await act(async () => { fireEvent.click(view.getByTitle(title)); });
}
async function save(ids) {
  act(() => vi.advanceTimersByTime(10000));
  expect(complete).toHaveBeenCalledTimes(1);
  expect(ctx.resumeMusicPlayer).toHaveBeenCalledTimes(1);
  let payload;
  const persistence = new PersistenceManager({ persistApi: async (url, body) => {
    if (url.endsWith('/session_lock')) return { granted: true };
    payload = body.sessionData;
    await store.save(payload, 'test');
  } });
  persistence.markSaveSucceeded(sessionId);
  expect(persistence.persistSession({ sessionId, finalized: true, startTime: Date.now()-90000, endTime: Date.now(),
    voiceMemos: manager.summary, retiredMemoIds: [...manager.retiredIds], timeline: { events,
      timebase: { tickCount: 18, intervalMs: 5000 }, series: { 'user:test:hr': Array(18).fill(80) } } }, { force: true })).toBe(true);
  await persistence.whenLastSaveSettled();  await vi.advanceTimersByTimeAsync(10000);
  for (const source of [payload, await store.findById(sessionId, 'test')]) {
    expect(source.timeline.events.filter(e => e.type.startsWith('voice_memo')).map(e => e.data.memoId)).toEqual(ids);
    expect(source.summary.voiceMemos.map(m => m.memoId)).toEqual(ids);
  }
  const [history] = await store.findByDate('2026-12-21','test');
  expect(history.voiceMemos.map(m => m.memoId)).toEqual(ids);
  return history.voiceMemos;
}
it('redo and delete', async () => {
  const ref = await take(9455);
  await click('Redo');
  const nextRef = await take(6951);
  expect(manager.summary[0].memoId).toBe(nextRef);
  await click('Delete');
  expect(ctx.submitReview.mock.calls.map(([body]) => [body])).toEqual([[{ sessionId, ref, action: 'replace', nextRef }],
    [{ sessionId, ref: nextRef, action: 'delete' }]]);
  await save([]);
});
it('keep', async () => {
  await take(9455);
  await click('Redo');
  const b = await take(6951);
  await click('Keep');
  expect(manager.summary[0].reviewReason).toBeFalsy();
  expect(manager.summary[0].reviewPending).toBeFalsy();
  expect(await save([b])).toMatchObject([{ durationSeconds: 7 }]);
});
it.each([true, false])('stop after two seconds with cancel=%s', async cancel => {
  cleanup();
  recorder.real = true;
  const stop = vi.fn();
  const track = { stop: vi.fn() };
  const getUserMedia = vi.fn(async () => ({ getTracks: () => [track] }));
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('AudioContext', undefined);
  vi.stubGlobal('webkitAudioContext', undefined);
  vi.stubGlobal('FileReader', class {
    readAsDataURL() {
      this.result = 'data:audio/webm;base64,AQ==';
      this.onloadend();
    }
  });
  vi.stubGlobal('MediaRecorder', class {
    start() {}
    stop() {
      stop();
      queueMicrotask(() => {
        this.ondataavailable({ data: new Blob([Uint8Array.of(1)]) });
        this.onstop();
      });
    }
  });
  DaysideAPI.mockReset().mockResolvedValue({ ok: true, memo: { memoId: 'local' } });
  await act(async () => { view = render(<Harness id={sessionId} />); });
  expect(getUserMedia).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(2000));
  await act(async () => {
    fireEvent.click(view.getByLabelText(cancel ? 'Close voice memo overlay' : 'Stop recording'));
  });
  expect(stop).toHaveBeenCalledOnce();
  expect(track.stop).toHaveBeenCalled();
  expect(DaysideAPI).toHaveBeenCalledTimes(cancel ? 0 : 1);
  if (!cancel) expect(DaysideAPI.mock.calls[0][0]).toBe('api/v1/fitness/voice_memo');
});

it('rejected replacement returns to A and an expired Keep can exit without completion', async () => {
  const a = await take(9455);
  await click('Redo');
  ctx.submitReview.mockRejectedValueOnce(Object.assign(Error('conflict'), { status: 409 }));
  await take(6951);
  expect(view.queryByText('Retry decision')).toBeNull();
  fireEvent.click(view.getByText('Return to original'));
  expect(manager.summary[0].memoId).toBe(a);
  ctx.submitReview.mockRejectedValueOnce(Object.assign(Error('expired'), { status: 404 }));
  await click('Keep');
  expect(view.getByLabelText('Close voice memo overlay').disabled).toBe(false);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(view.queryByLabelText('Close voice memo overlay')).toBeNull();
  expect(ctx.resumeMusicPlayer).toHaveBeenCalledOnce();
  expect(complete).not.toHaveBeenCalled();
  expect(ctx.submitReview).toHaveBeenCalledTimes(2);
  expect(manager.summary[0].memoId).toBe(a);
});

it('failed redo', async () => {
  const a = await take(9455);
  await click('Redo');
  recorder.error = { message: 'upload failed', retryable: true };
  view.rerender(<Harness id={sessionId} />);
  expect(view.getByText('upload failed')).toBeTruthy();
  recorder.error = null;
  fireEvent.click(view.getByLabelText('Close voice memo overlay'));
  expect(complete).not.toHaveBeenCalled();
  await click('Redo');
  ctx.submitReview.mockRejectedValueOnce(Error('503'));
  const b = await take(6951);
  expect(manager.summary[0].memoId).toBe(a);
  expect(complete).not.toHaveBeenCalled();
  const waiting = Promise.withResolvers();
  ctx.submitReview.mockReturnValueOnce(waiting.promise);
  const retry = view.getByText('Retry decision');
  fireEvent.click(retry);
  fireEvent.click(retry);
  expect(ctx.submitReview.mock.calls.map(([body]) => [body])).toEqual([[{ sessionId, ref: a, action: 'replace', nextRef: b }],
    [{ sessionId, ref: a, action: 'replace', nextRef: b }]]);
  view.rerender(<Harness id="20261221110000" />);
  await act(async () => waiting.resolve({ ok: true, activeRef: b }));
  expect(manager.summary[0].memoId).toBe(a);
  expect(complete).not.toHaveBeenCalled();
});
it('auto-accept retries lost acknowledgement', async () => {
  const ref = await take(9455, false);
  expect(manager.summary[0].reviewPending).toBe(true);
  ctx.submitReview.mockImplementationOnce(async input => { await service.review(input, 'test'); throw Error('lost'); });
  await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
  expect(complete).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(view.getByText('Retry decision')); });
  expect(ctx.submitReview.mock.calls.map(([body]) => [body])).toEqual(Array(2).fill([{ sessionId, ref, action: 'keep' }]));
  expect(manager.summary[0].reviewPending).toBeFalsy();
  await save([ref]);
});

it('local review without an artifact ref', async () => {
  await act(async () => recorder.capture({ transcriptClean: 'fixture', reviewReason: 'quiet' }));
  expect(view.getByText(/Server confirmation unavailable/)).toBeTruthy();
  const [local] = manager.summary;
  await click('Delete');
  expect(manager.summary).toEqual([]);
  expect(ctx.submitReview).not.toHaveBeenCalled();
  expect(manager.removeMemo(local.memoId)).toBeNull();
  expect(manager.addMemo(local)).toBeNull();
  manager.reset();
  expect(manager.addMemo(local)).toEqual(local);
});

it('transcription retry keeps the original until replace is confirmed', async () => {
  const ref = await take(9455);
  await click('Redo');
  recorder.error = { message: 'upload failed', retryable: true };
  recorder.retry = vi.fn(async () => {
    recorder.change('processing');
    if (recorder.retry.mock.calls.length === 1) throw Error('503');
    const { memo } = await service.transcribe({ sessionId, startedAt: Date.now() - 6951,
      endedAt: Date.now(), audioBuffer: Buffer.from([42]), mimeType: 'audio/webm' }, 'test');
    recorder.change('ready');
    return memo;
  });
  view.rerender(<Harness id={sessionId} />);
  await act(async () => { fireEvent.click(view.getByText('Retry')); });
  expect(ctx.submitReview).not.toHaveBeenCalled();
  expect(manager.summary[0].memoId).toBe(ref);
  await act(async () => { fireEvent.click(view.getByText('Retry')); });
  const nextRef = manager.summary[0].memoId;
  expect(nextRef).not.toBe(ref);
  expect(ctx.submitReview).toHaveBeenCalledWith({ sessionId, ref, action: 'replace', nextRef }, expect.objectContaining({ signal: expect.anything() }));
  expect(complete).not.toHaveBeenCalled();
});

it.each(['Close', 'Escape', 'backdrop', 'canceled redo'])('dismissal by %s preserves the original', async via => {
  const ref = await take(9455);
  const close = () => fireEvent.click(view.getByLabelText('Close voice memo overlay'));
  if (via === 'canceled redo') {
    await click('Redo');
    close();
  }
  await act(async () => {
    if (via === 'Escape') fireEvent.keyDown(window, { key: 'Escape' });
    else if (via === 'backdrop') {
      const backdrop = document.querySelector('.voice-memo-overlay');
      fireEvent.pointerDown(backdrop);
      fireEvent.click(backdrop);
    } else close();
  });
  expect(view.queryByLabelText('Close voice memo overlay')).toBeNull();
  expect(ctx.submitReview).not.toHaveBeenCalled();
  expect(manager.summary[0].memoId).toBe(ref);
  expect(complete).not.toHaveBeenCalled();
});

it('exits unconfirmed after a hung review and a repeated outage, ignoring late success', async () => {
  const ref = await take(9455);
  const hung = Promise.withResolvers();
  ctx.submitReview.mockReturnValueOnce(hung.promise).mockRejectedValueOnce(Object.assign(Error(), { status: 503 }));
  await click('Delete');
  await act(async () => vi.advanceTimersByTimeAsync(8000));
  expect(ctx.submitReview.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => { fireEvent.click(view.getByText('Retry decision')); });
  expect(ctx.submitReview.mock.calls[1][0]).toBe(ctx.submitReview.mock.calls[0][0]);
  fireEvent.click(view.getByLabelText('Close voice memo overlay'));
  await act(async () => hung.resolve({ ok: true, activeRef: null }));
  expect(view.queryByLabelText('Close voice memo overlay')).toBeNull();
  expect(manager.summary[0].memoId).toBe(ref);
  expect(complete).not.toHaveBeenCalled();
});
