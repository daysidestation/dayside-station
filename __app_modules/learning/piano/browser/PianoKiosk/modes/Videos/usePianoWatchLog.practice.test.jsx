import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import usePianoWatchLog from './usePianoWatchLog.js';
import { DaysideAPI } from '../../../../../../../frontend/src/lib/api.mjs';

vi.mock('../../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));

const el = () => ({ currentTime: 95, duration: 100, paused: false, readyState: 4, addEventListener() {}, removeEventListener() {} });

beforeEach(() => { DaysideAPI.mockReset(); });

describe('usePianoWatchLog practice + credit', () => {
  it('posts the practice report and hands the credit back; postNow resolves with it', async () => {
    DaysideAPI.mockResolvedValue({ userProgress: { credit: { outcome: 'drill-owed', drill: { reps: 2 } } } });
    const onCredit = vi.fn();
    const practiceReport = vi.fn(() => ({ sittingId: 's', humanNotes: 1, practiceNotes: 1, playedSec: 9 }));
    const { result } = renderHook(() => usePianoWatchLog({
      mediaEl: el(), contentId: 'plex:1', title: 'T', resumeSeconds: 0, userId: 'kid', engagedRef: { current: true }, practiceReport, onCredit,
    }));
    let credit;
    await act(async () => { credit = await result.current.postNow('close'); });
    expect(DaysideAPI.mock.calls[0][1].practice).toEqual({ sittingId: 's', humanNotes: 1, practiceNotes: 1, playedSec: 9 });
    expect(credit).toEqual({ outcome: 'drill-owed', drill: { reps: 2 } });
    expect(onCredit).toHaveBeenCalledWith({ outcome: 'drill-owed', drill: { reps: 2 } });
  });

  it('postNow resolves null on failure', async () => {
    DaysideAPI.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => usePianoWatchLog({ mediaEl: el(), contentId: 'plex:1', title: 'T', resumeSeconds: 0, userId: 'kid', engagedRef: { current: true } }));
    let credit = 'x';
    await act(async () => { credit = await result.current.postNow('close'); });
    expect(credit).toBeNull();
  });
});
