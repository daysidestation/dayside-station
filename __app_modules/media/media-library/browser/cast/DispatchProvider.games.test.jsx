// A game sent to a screen: whose it is is part of what is sent, and the server's own words come back.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const DaysideAPI = vi.fn();
const topics = new Map();
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...a) => DaysideAPI(...a) }));
vi.mock('../net/ws.js', () => ({ subscribeTopic: (topic, cb) => { topics.set(topic, cb); return () => topics.delete(topic); } }));

import { DispatchProvider } from './DispatchProvider.jsx';
import { useDispatch } from './useDispatch.js';

const wrapper = ({ children }) => <DispatchProvider>{children}</DispatchProvider>;
const SEND = { targetIds: ['den-tv'], show: { contentId: 'retroarch:gb/sample-game', player: 'child-a' }, mode: 'fork', title: 'Sample Game' };
const query = (call = -1) => new URLSearchParams(DaysideAPI.mock.calls.at(call)[0].split('?')[1]);
const refusal = (status, body) => Object.assign(new Error(`HTTP ${status}: x - {"error":"raw"}`), { status, body });
let hook;
const send = async (more = {}) => {
  let ids;
  await act(async () => { ids = await hook.result.current.dispatchToTarget({ ...SEND, ...more }); });
  return hook.result.current.dispatches.get(ids[0]);
};
const record = (id) => hook.result.current.dispatches.get(id);
beforeEach(() => { DaysideAPI.mockReset(); hook = renderHook(() => useDispatch(), { wrapper }); });

describe('a game sent to a screen', () => {
  it('is a play, and another player or a new game is another send', async () => {
    DaysideAPI.mockResolvedValue({ ok: true });
    expect((await send()).kind).toBe('play');
    await send();
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
    await send({ show: { ...SEND.show, player: 'child-b' } });
    await send({ show: { ...SEND.show, start: 'new' } });
    expect(DaysideAPI).toHaveBeenCalledTimes(3);
    expect(query().get('start')).toBe('new');
  });

  it('keeps the words of a refusal', async () => {
    DaysideAPI.mockRejectedValue(refusal(409, { ok: false, failedStep: 'load', code: 'OUTSIDE_SCHEDULE', error: 'Games are not allowed on this screen right now' }));
    expect(await send()).toMatchObject({ phase: 'failed', code: 'OUTSIDE_SCHEDULE', said: 'Games are not allowed on this screen right now' });
  });

  it('asks before replacing, and Replace sends the same game with a yes', async () => {
    DaysideAPI.mockRejectedValueOnce(refusal(409, { error: 'The screen is showing A film. Replace it?', code: 'SCREEN_BUSY' })).mockResolvedValue({ ok: true });
    const asked = await send();
    expect(asked).toMatchObject({ phase: 'failed', code: 'SCREEN_BUSY', said: 'The screen is showing A film. Replace it?' });
    expect(query().has('replaceOk')).toBe(false);
    await act(async () => { hook.result.current.replace(asked.attemptId); });
    expect(query().get('replaceOk')).toBe('1');
    expect(query().get('player')).toBe('child-a');
    expect(record(asked.attemptId)).toBeUndefined();
  });

  it('a Retry, or another screen, asks again: the yes was for that screen and that moment', async () => {
    DaysideAPI.mockRejectedValue(new Error('network'));
    const failed = await send({ replaceOk: true });
    expect(query().get('replaceOk')).toBe('1');
    await act(async () => { hook.result.current.sendElsewhere(failed.attemptId, 'office-tv'); });
    expect(query().has('replaceOk')).toBe(false);
    await act(async () => { hook.result.current.retry(failed.attemptId); });
    expect(query().has('replaceOk')).toBe(false);
  });

  it('says why the screen could not start it', async () => {
    DaysideAPI.mockResolvedValue({ ok: true });
    const sent = await send();
    act(() => topics.get('homeline:den-tv')({ dispatchId: sent.dispatchId, deviceId: 'den-tv', step: 'playback', status: 'failed',
      code: 'NO_COPY', error: 'This game is not on this server', detail: 'It may have been moved.' }));
    expect(record(sent.dispatchId)).toMatchObject({ phase: 'failed', code: 'NO_COPY', said: 'This game is not on this server. It may have been moved.' });
  });
});
