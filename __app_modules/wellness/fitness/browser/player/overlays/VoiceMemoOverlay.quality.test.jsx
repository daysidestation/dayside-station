import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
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
vi.mock('../../context/FitnessContext.jsx', () => ({
  __esModule: true,
  useFitnessContext: () => ({ pauseMusicPlayer: () => {}, resumeMusicPlayer: () => {} }),
  useFitness: () => ({ pauseMusicPlayer: () => {}, resumeMusicPlayer: () => {} }),
}));
vi.mock('../panels/hooks/useVoiceMemoRecorder.js', () => ({
  __esModule: true,
  default: (opts) => { recorder.capture = opts.onMemoCaptured; return ({
    isRecording: false, recordingDuration: 0, uploading: false, error: null, setError: () => {},
    startRecording: () => {}, stopRecording: () => {}, cancelUpload: () => {},
    retryTranscription: (...args) => recorder.retryTranscription(...args),
    hasAudioBlob: false, savedArtifact: null,
  }); },
}));
vi.mock('../../shared/index.js', () => ({ MicLevelIndicator: () => null }));

import VoiceMemoOverlay from './VoiceMemoOverlay.jsx';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FitnessVoiceMemoService } from '../../../server/application/services/FitnessVoiceMemoService.mjs';
import { VoiceMemoRetryWorker } from '../../../server/application/services/VoiceMemoRetryWorker.mjs';
import { FilesystemVoiceMemoArtifactStore } from '../../../server/adapters/FilesystemVoiceMemoArtifactStore.mjs';

let dir, now, store, service, retain, provider;
const clock = { now: () => now };
const openStore = () => new FilesystemVoiceMemoArtifactStore({
  clock: clock.now, logger: {}, configService: {
    getDefaultHouseholdId: () => 'default',
    getDataDir: () => dir,
    getHouseholdPath: relative => path.join(dir, 'household', relative),
  },
});
beforeEach(() => {
  vi.useFakeTimers();
  logs.playbackLog = vi.fn();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-quality-'));
  now = 1800000000000;
  retain = false;
  provider = vi.fn();
  store = openStore();
  service = new FitnessVoiceMemoService({
    artifacts: store, clock, logger: {}, transcription: { transcribeVoiceMemo: provider },
    config: { getNormalizedConfig: () => ({ voice_memos: { retain_suspect_audio: retain } }) },
    sessions: { getSession: async () => ({ endTime: 1 }), appendVoiceMemo: async (_, __, memo) => memo },
  });
});
afterEach(() => {
  cleanup();
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
});
async function take(id, text, signalQuality, sessionId = 's1', clean = text) {
  provider.mockResolvedValue({ transcriptRaw: text, transcriptClean: clean });
  return service.transcribe({ sessionId, audioBuffer: Buffer.from([id]), mimeType: 'audio/webm',
    context: { signalQuality } }, 'default');
}
function capture(memo) {
  const props = {
    overlayState: { open: true, mode: 'redo', startedAt: Date.now() },
    voiceMemos: [], onClose: vi.fn(), onOpenReview: vi.fn(), onOpenList: noop,
    onOpenRedo: noop, onRemoveMemo: noop, onAddMemo: vi.fn(m => m), onReplaceMemo: noop,
    sessionId: 's1', playerRef: { current: null },
  };
  render(<VoiceMemoOverlay {...props} />);
  act(() => recorder.capture(memo));
  cleanup();
  return props;
}
describe('memo quality', () => {
  it.each(['Thank you for watching!', '[No Memo]'])('generic with cleanup %s', async clean => {
    const phrase = 'Thank you for watching!';
    const { memo, artifact } = await take(1, phrase, 'present', 's1', clean);
    expect(artifact.persistedToSession).toBe(true);
    const props = capture(memo);
    const [[saved, { autoAccept }]] = props.onOpenReview.mock.calls;
    expect(autoAccept).toBe(false);
    expect(saved.reviewReason).toBe('generic');
    const view = render(<VoiceMemoOverlay {...props} voiceMemos={[saved]}
      overlayState={{ open: true, mode: 'review', autoAccept: true, memoId: saved.memoId, startedAt: Date.now() }} />);
    expect(view.getByText('Check the transcript. The microphone may not have picked up your voice.')).toBeTruthy();
    expect(view.getByText(phrase)).toBeTruthy();
    act(() => vi.advanceTimersByTime(10000));
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.click(view.getByTitle('Keep'));
    expect(props.onClose).toHaveBeenCalled();
    expect(saved.transcriptClean).toBe(phrase);
  });
  it('distinct retry', async () => {
    const first = await take(1, 'A  B.');
    now += 18300;
    const second = await take(2, 'a b!');
    expect(second.memo.memoId).not.toBe(first.memo.memoId);
    expect(second.memo.reviewReason).toBe('repeated');
    expect((await take(2, 'a b!')).memo).toEqual(second.memo);
    expect((await take(3, 'a b!', undefined, 's2')).memo.reviewReason).toBeNull();
    expect(provider).toHaveBeenCalledTimes(3);
  });
  it('keeps repeated raw words when cleanup rejects the retry', async () => {
    await take(1, 'A B.');
    now += 18300;
    const { memo, artifact } = await take(2, 'a b!', 'present', 's1', '[No Memo]');
    expect(memo).toMatchObject({ reviewReason: 'repeated', transcriptClean: 'a b!' });
    expect(artifact.persistedToSession).toBe(true);
    expect(store.get('default', memo.memoId).transcript.clean).toBe('a b!');
  });
  it('quiet', async () => {
    const { memo } = await take(1, '[No Memo]', 'quiet');
    expect(memo.reviewReason).toBe('quiet');
    expect(capture(memo).onOpenReview).toHaveBeenCalledWith(memo, expect.objectContaining({ autoAccept: false }));
    expect(capture((await take(2, 'A')).memo).onOpenReview.mock.calls[0][1].autoAccept).toBe(true);
    expect(capture((await take(3, '[No Memo]')).memo).onOpenReview).not.toHaveBeenCalled();
  });
  it('expires on direct reads and startup even when no retry can run', async () => {
    retain = true;
    const a = (await take(1, 'A', 'quiet')).memo;
    const b = (await take(2, 'B', 'quiet')).memo;
    now += 60000;
    expect((await service.retryArtifact('default', a.memoId)).memo.reviewUntil).toBe(a.reviewUntil);
    now = a.reviewUntil;
    expect(store.readAudio('default', a.memoId)).toBeNull();
    expect(store.get('default', a.memoId).audioPurgedAt).toBe(now);
    new VoiceMemoRetryWorker({ artifacts: openStore(), clock, logger: {} });
    expect(store.get('default', b.memoId).audioPurgedAt).toBe(now);
  });
  it('retention', async () => {
    expect((await take(1, 'X', 'quiet')).artifact.audioAvailable).toBe(false);
    retain = true;
    expect((await take(2, 'Y')).artifact.audioAvailable).toBe(false);
    const { memo } = await take(3, 'Z', 'quiet');
    expect(memo.reviewUntil).toBe(now + 900000);
    const restarted = openStore();
    const worker = new VoiceMemoRetryWorker({ artifacts: restarted, memos: service, clock, logger: {} });
    now += 899999;
    await worker.tick();
    expect(restarted.readAudio('default', memo.memoId)).toBeTruthy();
    now++;
    await worker.tick();
    expect(restarted.get('default', memo.memoId).audioPurgedAt).toBe(now);
    expect(restarted.readAudio('default', memo.memoId)).toBeNull();
    provider.mockRejectedValueOnce(Object.assign(new Error('busy'), { status: 429 }));
    expect((await take(4, 'X', 'quiet')).artifact.audioAvailable).toBe(true);
  });
});
