import React from 'react';
import { afterEach, it, expect, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

const unexpected = vi.hoisted(() => {
  const fail = vi.fn(() => { throw Error('unexpected I/O'); });
  for (const key of ['Audio', 'AudioContext', 'MediaRecorder', 'fetch', 'XMLHttpRequest']) vi.stubGlobal(key, fail);
  HTMLMediaElement.prototype.play = fail;
  return fail;
});
vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn(async () => ({})), DaysideMediaPath: s => s, DaysideImagePath: s => s }));
vi.mock('@/services/WebSocketService.js', () => ({
  wsService: { subscribe: () => () => {}, onStatusChange: () => () => {} },
}));
vi.mock('@/lib/logging/Logger.js', () => {
  const l = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), sampled: vi.fn(), child: () => l };
  return { default: () => l, getLogger: () => l };
});
import { FitnessProvider, useFitnessContext } from './FitnessContext.jsx';
import { useVoiceMemoPause } from '../player/useVoiceMemoPause.js';

const config = { users: { primary: [] }, plex: {}, sensors: {} };
afterEach(() => {
  cleanup();
  expect(unexpected).not.toHaveBeenCalled();
  const pending = vi.getTimerCount();
  vi.useRealTimers();
  expect(pending).toBe(0);
});

it.each(['manual', 'memo', 'new content', 'governance', 'manual resume'])('production review close respects %s pause ownership', async intent => {
  vi.useFakeTimers();
  const video = {
    paused: intent.startsWith('manual'),
    pause: vi.fn(() => { video.paused = true; }),
    play: vi.fn(async () => { video.paused = false; }),
  };
  let context;
  let contentId = 'fixture';
  let locked = false;
  function Probe() {
    context = useFitnessContext();
    useVoiceMemoPause({
      mediaElement: video, contentId, videoPlayerPaused: context.videoPlayerPaused,
      memoOpen: context.voiceMemoOverlayState.open, locked, lastPauseToggleRef: React.useRef(0), debounceMs: 150,
    });
    return null;
  }
  const complete = vi.fn();
  render(<FitnessProvider fitnessConfiguration={config}><Probe /></FitnessProvider>);
  const session = context.fitnessSessionInstance;
  const sink = vi.spyOn(session, 'logEvent');
  // A play press changes paused before the progress mirror catches up.
  if (intent === 'manual resume') {
    await act(async () => context.setVideoPlayerPaused(true));
    video.paused = false;
  }
  await act(async () => {
    context.registerVideoPlayer(video);
    if (intent !== 'manual resume') context.setVideoPlayerPaused(video.paused);
    context.openVoiceMemoCapture(null, { onComplete: complete });
  });
  const memo = { memoId: 'vm_abcdefghijklmnop', transcriptClean: 'fixture', reviewReason: 'quiet' };
  await act(async () => {
    context.setVideoPlayerPaused(video.paused); // progress mirrors the native pause during review
    context.addVoiceMemoToSession(memo);
    context.openVoiceMemoReview(memo, { autoAccept: false, fromRecording: true });
  });
  // Flush the manager's scheduled render through the production frame gate.
  act(() => vi.advanceTimersByTime(20));
  expect(sink).toHaveBeenCalledWith('voice_memo_start', expect.objectContaining({ memoId: memo.memoId }));
  expect(session._pendingEvents.some(e => e.type === 'voice_memo_start' && e.data.memoId === memo.memoId)).toBe(true);
  expect(context.voiceMemos[0].memoId).toBe(memo.memoId);
  if (intent === 'new content') contentId = 'second';
  if (intent === 'governance') locked = true;
  await act(async () => context.closeVoiceMemoOverlay());
  expect(complete).toHaveBeenCalledOnce();
  expect(video.play).toHaveBeenCalledTimes(['memo', 'manual resume'].includes(intent) ? 1 : 0);
  expect(video.pause).toHaveBeenCalledTimes(intent === 'manual' ? 0 : 1);
  if (intent === 'manual') expect(context.videoPlayerPaused).toBe(true);
});
